import base64
import hashlib
import hmac
import json
import os
import re
import socket
import struct
import time
from datetime import datetime, timezone
from urllib.parse import quote, urlparse

import psycopg2
from psycopg2.extras import Json, RealDictCursor
import requests
from dotenv import load_dotenv
from flask import Flask, Response, jsonify, render_template, request, send_from_directory
from flask_cors import CORS

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ASSETS_DIR = os.path.join(BASE_DIR, "assets")
STATIC_DIR = os.path.join(BASE_DIR, "static")
MEDIA_DIR = os.path.join(STATIC_DIR, "uploads")

load_dotenv()


def _load_connection_strings_txt(file_path: str) -> None:
    """Load KEY=VALUE defaults from connection_strings.txt without overriding env vars."""
    if not os.path.isfile(file_path):
        return
    try:
        with open(file_path, "r", encoding="utf-8") as fh:
            for raw_line in fh:
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, val = line.split("=", 1)
                key = key.strip()
                val = val.strip()
                if key:
                    os.environ.setdefault(key, val)
    except Exception:
        pass


_load_connection_strings_txt(os.path.join(BASE_DIR, "connection_strings.txt"))

app = Flask(__name__, template_folder="templates", static_folder="static")
app.json.ensure_ascii = False
CORS(app)

PORT = int(os.environ.get("PORT", 5001))
BOARD_ID = os.environ.get("BOARD_ID", "ST-BOARD-CH01").strip() or "ST-BOARD-CH01"
MAIN_APP_URL = os.environ.get("MAIN_APP_URL", "http://localhost:8080").strip().rstrip("/") or "http://localhost:8080"

DATABASE_URL = os.environ.get(
    "DATABASE_URL",
    "postgresql://neondb_owner:npg_8slSDude1Ekc@ep-bold-dawn-bdjim1jr-pooler.c-8.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require",
)
DB_NAME = os.environ.get("DB_NAME", "neondb")

OPENAI_API_KEY = os.environ.get(
    "OPENAI_API_KEY",
    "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",
)

R2_ENDPOINT = os.environ.get(
    "R2_ENDPOINT",
    "https://ab0b3ea4b77519bba8b594e5840e7f0d.r2.cloudflarestorage.com",
).rstrip("/")
R2_BUCKET = os.environ.get("R2_BUCKET", "rzmt")
R2_PUBLIC_URL = os.environ.get(
    "R2_PUBLIC_URL",
    "https://pub-233db700d13247c39c8a619da3fd20c4.r2.dev",
).rstrip("/")
R2_ACCESS_KEY_ID = os.environ.get("R2_ACCESS_KEY_ID", "d461a3845baa27a7cc375cfd0461f0d3")
R2_SECRET_ACCESS_KEY = os.environ.get(
    "R2_SECRET_ACCESS_KEY",
    "e4ef03c59b5b98e063e5465dfa457836d3c3695ebd74328c5ae7926219b092f5",
)

CLOUDINARY_URL = os.environ.get("CLOUDINARY_URL", "").strip()
CLOUDINARY_CLOUD_NAME = os.environ.get("CLOUDINARY_CLOUD_NAME", "").strip()
CLOUDINARY_API_KEY = os.environ.get("CLOUDINARY_API_KEY", "").strip()
CLOUDINARY_API_SECRET = os.environ.get("CLOUDINARY_API_SECRET", "").strip()
if CLOUDINARY_URL and (not CLOUDINARY_CLOUD_NAME or not CLOUDINARY_API_KEY or not CLOUDINARY_API_SECRET):
    _cld_match = re.match(r"^cloudinary://([^:]+):([^@]+)@(.+?)/?$", CLOUDINARY_URL)
    if _cld_match:
        CLOUDINARY_API_KEY = CLOUDINARY_API_KEY or _cld_match.group(1)
        CLOUDINARY_API_SECRET = CLOUDINARY_API_SECRET or _cld_match.group(2)
        CLOUDINARY_CLOUD_NAME = CLOUDINARY_CLOUD_NAME or _cld_match.group(3)

_active_database_url = DATABASE_URL
_schema_initialized = False
_dns_cache = {"host": None, "ip": None, "ts": 0.0}


def _resolve_ipv4_udp(qname: str, dns_server: str) -> str | None:
    """Resolve A record directly via UDP port 53 when OS DNS refuses CNAME chains."""
    try:
        tid = b"\x7a\x52"
        flags = b"\x01\x00"
        counts = b"\x00\x01\x00\x00\x00\x00\x00\x00"
        q = b"".join(bytes([len(p)]) + p.encode("ascii") for p in qname.split(".") if p) + b"\x00\x00\x01\x00\x01"
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.settimeout(2.0)
        try:
            sock.sendto(tid + flags + counts + q, (dns_server, 53))
            data, _ = sock.recvfrom(1024)
        finally:
            sock.close()
        idx = 12
        while idx < len(data) and data[idx] != 0:
            idx += 1 + data[idx]
        idx += 5
        ancount = struct.unpack("!H", data[6:8])[0]
        for _ in range(ancount):
            if idx >= len(data):
                break
            if (data[idx] & 0xC0) == 0xC0:
                idx += 2
            else:
                while idx < len(data) and data[idx] != 0:
                    idx += 1 + data[idx]
                idx += 1
            if idx + 10 > len(data):
                break
            rtype, _rclass, _ttl, rdlen = struct.unpack("!HHIH", data[idx : idx + 10])
            idx += 10
            if rtype == 1 and rdlen == 4 and idx + 4 <= len(data):
                return socket.inet_ntoa(data[idx : idx + 4])
            idx += rdlen
    except Exception:
        return None
    return None


def _get_pg_hostaddr(force_refresh: bool = False) -> str | None:
    try:
        host = urlparse(_active_database_url).hostname or ""
    except Exception:
        return None
    if not host or host in ("localhost", "127.0.0.1", "::1"):
        return None
    try:
        socket.inet_aton(host)
        return None
    except OSError:
        pass
    now = time.time()
    if (
        not force_refresh
        and _dns_cache["host"] == host
        and _dns_cache["ip"]
        and (now - _dns_cache["ts"]) < 300
    ):
        return _dns_cache["ip"]
    for server in ("8.8.8.8", "1.1.1.1"):
        ip = _resolve_ipv4_udp(host, server)
        if ip:
            _dns_cache["host"] = host
            _dns_cache["ip"] = ip
            _dns_cache["ts"] = now
            return ip
    return None


def get_masked_db_uri() -> str:
    try:
        return re.sub(r":[^@]+@", ":••••••••@", _active_database_url)
    except Exception:
        return "postgresql://***@ep-bold-dawn-bdjim1jr-pooler.c-8.us-east-2.aws.neon.tech/neondb"


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS agencies (
    key TEXT PRIMARY KEY,
    name TEXT,
    code TEXT,
    signed_in BOOLEAN DEFAULT FALSE,
    wallet DOUBLE PRECISION DEFAULT 500000,
    agency_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    last_updated TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS brands (
    id TEXT PRIMARY KEY,
    name TEXT,
    email TEXT,
    contact TEXT,
    phone TEXT,
    gst TEXT,
    data JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS partners (
    id TEXT PRIMARY KEY,
    name TEXT,
    category TEXT,
    location TEXT,
    rate TEXT,
    data JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    name TEXT,
    brand TEXT,
    location TEXT,
    type TEXT,
    rate TEXT,
    status TEXT,
    data JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS campaigns (
    id TEXT PRIMARY KEY,
    job_code TEXT,
    name TEXT,
    brand TEXT,
    location TEXT,
    status TEXT,
    paid BOOLEAN DEFAULT FALSE,
    progress INTEGER DEFAULT 0,
    budget TEXT,
    data JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    name TEXT,
    code TEXT,
    amount TEXT,
    status TEXT,
    order_date TEXT,
    order_type TEXT,
    data JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS pipelines (
    campaign_id TEXT PRIMARY KEY,
    brand TEXT,
    job_code TEXT,
    status TEXT,
    progress INTEGER DEFAULT 0,
    stage_step INTEGER DEFAULT 0,
    data JSONB NOT NULL DEFAULT '{}'::jsonb,
    last_updated TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS stakeholder_profiles (
    role TEXT PRIMARY KEY,
    business_name TEXT,
    nizam_id TEXT,
    wallet_balance DOUBLE PRECISION DEFAULT 0,
    profile JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS stakeholder_jobs (
    role TEXT PRIMARY KEY,
    jobs JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS stakeholder_proofs (
    id BIGSERIAL PRIMARY KEY,
    role TEXT,
    slot INTEGER,
    job_code TEXT,
    image_url TEXT,
    provider TEXT,
    is_r2 BOOLEAN DEFAULT FALSE,
    note TEXT,
    data JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS board_signals (
    key TEXT PRIMARY KEY,
    role TEXT,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS workflow_events (
    id BIGSERIAL PRIMARY KEY,
    event_type TEXT,
    role TEXT,
    campaign_id TEXT,
    job_code TEXT,
    brand TEXT,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS app_state (
    key TEXT PRIMARY KEY,
    value JSONB,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
"""


def get_pg_conn():
    global _schema_initialized
    hostaddr = _get_pg_hostaddr()
    kwargs = {"connect_timeout": 10}
    if hostaddr:
        kwargs["hostaddr"] = hostaddr
    try:
        conn = psycopg2.connect(_active_database_url, **kwargs)
    except psycopg2.OperationalError:
        fresh_ip = _get_pg_hostaddr(force_refresh=True)
        if fresh_ip and fresh_ip != hostaddr:
            conn = psycopg2.connect(_active_database_url, hostaddr=fresh_ip, connect_timeout=10)
        elif hostaddr:
            conn = psycopg2.connect(_active_database_url, connect_timeout=10)
        else:
            raise
    if not _schema_initialized:
        with conn:
            with conn.cursor() as cur:
                cur.execute(SCHEMA_SQL)
        _schema_initialized = True
    return conn


def _serialize_value(val):
    if isinstance(val, datetime):
        return val.isoformat()
    if isinstance(val, list):
        return [_serialize_value(v) for v in val]
    if isinstance(val, dict):
        return {k: _serialize_value(v) for k, v in val.items() if k != "_id"}
    return val


def _clean_doc(doc, include_id=False):
    if not doc:
        return None
    cleaned = {}
    if include_id and "id" in doc:
        cleaned["id"] = str(doc["id"])
    for k, v in doc.items():
        if k == "_id":
            continue
        cleaned[k] = _serialize_value(v)
    return cleaned


def build_role_prompt(role: str, slot: int, brand_name: str = "RAMRAJ COTTON", artwork_desc: str = "") -> str:
    brand_ctx = f" Brand: {brand_name}." if brand_name else ""
    art_ctx = f" {artwork_desc.strip()}" if artwork_desc and artwork_desc.strip() else ""
    if role == "printer":
        if slot == 1:
            return (
                "Create a photorealistic commercial printing agency scene matching the provided reference image. "
                "A professional printing operator is inspecting a freshly printed large-format sheet emerging from an industrial digital printer. "
                "The printed sheet must contain the exact same images uploaded by the user as reference images. "
                "Preserve their original designs, colors, content, and appearance without modification. "
                "Arrange all uploaded images neatly on the printed sheet, as a real print-production layout. "
                "Show the operator holding and checking the printed sheet. Modern printing factory, realistic machinery, "
                "cinematic lighting, ultra-realistic 4K photography, wide 16:9 composition. "
                f"Do not generate random replacement images or additional designs.{brand_ctx}{art_ctx}"
            )
        return (
            "Create a photorealistic commercial printing agency handover scene matching the provided reference image. "
            "A professional printing operator and installer are inspecting and collecting the freshly printed large-format sheet. "
            "Preserve the original designs, colors, content, and appearance of the user's uploaded reference images without modification. "
            "Modern printing factory, cinematic lighting, ultra-realistic 4K photography, wide 16:9 composition. "
            f"Do not generate random replacement images or additional designs.{brand_ctx}{art_ctx}"
        )
    if role == "installer":
        if slot == 1:
            return (
                "Create a photorealistic 4K commercial staging scene where an installation crew in safety helmets and reflective jackets "
                "is collecting the fabricated materials and printed billboard artwork from the workshop. "
                "Use the EXACT image or brand artwork uploaded by the user without modifications to logo, text, colors, or design. "
                "Natural daylight, cinematic commercial photography, wide 16:9 composition. "
                f"Do not generate or replace the uploaded advertisement with random content.{brand_ctx}{art_ctx}"
            )
        return (
            "Create a photorealistic 4K scene of an advertising agency team installing a large outdoor billboard at a busy city location. "
            "Use the EXACT image or brand artwork uploaded by the user as the billboard advertisement. "
            "Preserve the original logo, text, colors, and design without modifications. "
            "Show workers wearing safety helmets and reflective jackets, using a crane to install the billboard. "
            "Ensure the uploaded advertisement is clearly visible, correctly fitted, and realistic. "
            "Natural daylight, modern city background, cinematic commercial photography, wide 16:9 composition. "
            f"Do not generate or replace the uploaded advertisement with random content.{brand_ctx}{art_ctx}"
        )
    if role == "fabricator":
        if slot == 1:
            return (
                "Create a photorealistic industrial fabrication workshop where a professional fabrication team has completed manufacturing "
                "all materials required for a billboard installation. Show finished steel frames, metal support structures, mounting brackets, "
                "iron poles, clamps, bolts, welding components, and installation hardware neatly arranged and ready for transportation to the "
                "installation site. Workers inspecting the completed materials. Use the user's uploaded billboard design as a reference for the project. "
                f"Realistic industrial environment, professional workers, cinematic lighting, ultra-realistic 4K photography, wide 16:9 composition.{brand_ctx}{art_ctx}"
            )
        return (
            "Create a photorealistic industrial fabrication workshop loading scene where logistics workers are collecting finished steel frames, "
            "metal support structures, mounting brackets, iron poles, clamps, bolts, and installation hardware neatly arranged for transportation "
            "to the installation site. Use the user's uploaded billboard design as a reference for the project. "
            f"Realistic industrial environment, professional workers, cinematic lighting, ultra-realistic 4K photography, wide 16:9 composition.{brand_ctx}{art_ctx}"
        )
    if role == "logistics":
        if slot == 1:
            return (
                "Using the exact design from the provided reference image of the brand’s uploaded poster/product, "
                "generate a realistic professional photograph of a logistics worker handing over the packaged product to an installer "
                "at a job site or commercial location. The product packaging clearly shows the brand design matching the reference image. "
                "Soft natural daylight, clean commercial background. Focus on the secure handover so the brand design remains recognizable. "
                f"Photorealistic, professional mood.{brand_ctx}{art_ctx}"
            )
        return (
            "Using the exact design from the provided reference image of the brand’s uploaded poster/product, "
            "generate a realistic photograph of a logistics worker delivering the finished packaged product directly to the installation location. "
            "The product packaging clearly shows the brand design matching the reference image. Clean commercial background, soft natural daylight, "
            f"photorealistic professional atmosphere.{brand_ctx}{art_ctx}"
        )
    if role == "proof-runner":
        if slot == 1:
            return (
                "Generate a clean, ultra-realistic 4K mobile app interface mockup of the TAARAA OS ProofRunner smartphone screen "
                "scanning an iSticker QR code. Show ONLY the smartphone mobile interface view centered on a minimal dark studio background — "
                "strictly NO humans, NO hands, NO people anywhere in the image. The mobile app screen displays a live QR scanner camera viewfinder "
                "focused on a crisp iSticker QR code plate with glowing green corner brackets, an active laser scan line, GPS geofence lock status, "
                "and a compact reference banner displaying the EXACT uploaded brand artwork without modification. Preserve original logo, text, "
                f"colors, and design. Clean modern mobile UI, 16:9 wide composition. Do not include any person or hand.{brand_ctx}{art_ctx}"
            )
        return (
            "Generate a clean, ultra-realistic 4K mobile app camera interface view of the TAARAA OS ProofRunner smartphone screen "
            "capturing a live proof photo of a completed outdoor highway billboard. Show ONLY the smartphone mobile camera interface view — "
            "strictly NO humans, NO hands, NO people anywhere in the image. Inside the mobile camera viewfinder, display a completed large "
            "outdoor billboard mounted in natural daylight featuring the EXACT brand image or advertisement uploaded by the user. Preserve the "
            "original logo, branding, text, colors, and design without modifications. Overlay clean mobile camera capture UI controls (top status "
            "bar, GPS coordinates, asset ID badge, framing grid, and bottom capture shutter button) inside the phone screen. Modern mobile app UI "
            f"mockup, 4K sharpness, wide 16:9 composition. Do not include any person or hand, and do not generate random replacement artwork.{brand_ctx}{art_ctx}"
        )
    return (
        "Using the exact design from the provided reference image of the brand’s uploaded poster, "
        f"generate a photorealistic commercial advertising production scene for {brand_name}. Ultra-realistic 4K photography.{art_ctx}"
    )


# =========================================================
# Standalone Board Page Routes
# =========================================================

@app.route("/")
@app.route("/board")
def page_board():
    return render_template(
        "board.html",
        page_title="Board Control Hub | TAARAA OS",
        main_app_url=MAIN_APP_URL,
        board_id=BOARD_ID,
    )


@app.route("/signin")
def page_signin():
    return render_template(
        "signin.html",
        page_title="Board Sign In | TAARAA OS",
        main_app_url=MAIN_APP_URL,
        board_id=BOARD_ID,
    )


@app.route("/favicon.ico")
def serve_favicon():
    return send_from_directory(STATIC_DIR, "favicon.ico")


@app.errorhandler(404)
def page_not_found(_e):
    return (
        f'<!DOCTYPE html><html><head><title>Not Found</title><link rel="stylesheet" href="/static/css/styles.css" /></head>'
        f'<body style="display:flex;align-items:center;justify-content:center;min-height:100vh;background:#f8fafc">'
        f'<div style="background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;text-align:center;max-width:420px">'
        f'<h2 style="margin:0 0 8px">Page Not Found</h2>'
        f'<p style="color:#64748b;margin:0 0 16px">This is the standalone TAARAA OS Board Control Hub site.</p>'
        f'<a href="/" class="btn-primary" style="text-decoration:none">Open Board Control Hub</a>'
        f'</div></body></html>',
        404,
    )


# =========================================================
# Shared Neon PostgreSQL JSON API Routes
# =========================================================

@app.route("/api/db", methods=["GET"])
@app.route("/api/db/health", methods=["GET"])
def api_db_health():
    start = time.time()
    conn = None
    try:
        conn = get_pg_conn()
        with conn.cursor() as cur:
            cur.execute("SELECT 1")
            cur.execute(
                "SELECT table_name FROM information_schema.tables "
                "WHERE table_schema = 'public' ORDER BY table_name"
            )
            tables = [r[0] for r in cur.fetchall()]
        latency_ms = int((time.time() - start) * 1000)
        return jsonify({
            "connected": True,
            "provider": "Neon PostgreSQL",
            "database": DB_NAME,
            "tables": tables,
            "latencyMs": latency_ms,
            "maskedUri": get_masked_db_uri(),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        })
    except Exception as err:
        latency_ms = int((time.time() - start) * 1000)
        return jsonify({
            "connected": False,
            "provider": "Neon PostgreSQL",
            "database": DB_NAME,
            "tables": [],
            "latencyMs": latency_ms,
            "error": str(err),
            "maskedUri": get_masked_db_uri(),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        })
    finally:
        if conn:
            conn.close()


@app.route("/api/db/pipeline", methods=["GET", "POST"])
def api_db_pipeline():
    conn = None
    try:
        conn = get_pg_conn()
        if request.method == "GET":
            campaign_id = request.args.get("campaignId", "CMP-004")
            with conn.cursor() as cur:
                cur.execute("SELECT data FROM pipelines WHERE campaign_id = %s", (campaign_id,))
                row = cur.fetchone()
            return jsonify({"success": True, "pipeline": row[0] if row else None})

        body = request.get_json(silent=True) or {}
        campaign_id = body.get("campaignId") or "CMP-004"
        doc_to_save = {k: v for k, v in body.items() if k != "_id"}
        doc_to_save["campaignId"] = campaign_id
        last_updated = doc_to_save.get("lastUpdated") or datetime.now(timezone.utc).isoformat()
        doc_to_save["lastUpdated"] = last_updated
        with conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO pipelines (campaign_id, brand, job_code, status, progress, stage_step, data, last_updated, updated_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, NOW())
                    ON CONFLICT (campaign_id) DO UPDATE SET
                        brand = EXCLUDED.brand,
                        job_code = EXCLUDED.job_code,
                        status = EXCLUDED.status,
                        progress = EXCLUDED.progress,
                        stage_step = EXCLUDED.stage_step,
                        data = EXCLUDED.data,
                        last_updated = EXCLUDED.last_updated,
                        updated_at = NOW()
                    """,
                    (
                        campaign_id,
                        doc_to_save.get("brand"),
                        doc_to_save.get("jobCode"),
                        doc_to_save.get("status"),
                        int(doc_to_save.get("progress") or 0),
                        int(doc_to_save.get("stageStep") or 0),
                        Json(doc_to_save),
                        last_updated,
                    ),
                )
        return jsonify({"success": True, "id": campaign_id})
    except Exception as err:
        return jsonify({"success": False, "error": str(err)}), 500
    finally:
        if conn:
            conn.close()


@app.route("/api/db/proof", methods=["POST"])
def api_db_proof():
    conn = None
    try:
        conn = get_pg_conn()
        body = request.get_json(silent=True) or {}
        doc = {k: v for k, v in body.items() if k != "_id"}
        with conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO stakeholder_proofs (role, slot, job_code, image_url, provider, is_r2, note, data, created_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, NOW())
                    RETURNING id
                    """,
                    (
                        doc.get("role"),
                        int(doc.get("slot")) if doc.get("slot") is not None else None,
                        doc.get("jobCode"),
                        doc.get("imageUrl"),
                        doc.get("provider"),
                        bool(doc.get("isR2", False)),
                        doc.get("note"),
                        Json(doc),
                    ),
                )
                new_id = cur.fetchone()[0]
        return jsonify({"success": True, "id": str(new_id)})
    except Exception as err:
        return jsonify({"success": False, "error": str(err)}), 500
    finally:
        if conn:
            conn.close()


@app.route("/api/db/proofs", methods=["GET"])
def api_db_proofs():
    conn = None
    try:
        limit = int(request.args.get("limit", 20))
        conn = get_pg_conn()
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, data, created_at FROM stakeholder_proofs ORDER BY created_at DESC LIMIT %s",
                (limit,),
            )
            rows = cur.fetchall()
        proofs = []
        for pid, data, created_at in rows:
            item = dict(data) if isinstance(data, dict) else {}
            item["id"] = str(pid)
            if created_at:
                item["createdAt"] = created_at.isoformat()
            proofs.append(item)
        return jsonify({"success": True, "proofs": proofs})
    except Exception as err:
        return jsonify({"success": False, "proofs": [], "error": str(err)}), 500
    finally:
        if conn:
            conn.close()


@app.route("/api/db/campaigns", methods=["GET", "POST"])
def api_db_campaigns():
    conn = None
    try:
        conn = get_pg_conn()
        if request.method == "GET":
            with conn.cursor() as cur:
                cur.execute("SELECT data FROM campaigns ORDER BY id ASC")
                rows = cur.fetchall()
            return jsonify({"success": True, "campaigns": [r[0] for r in rows if r and r[0]]})

        body = request.get_json(silent=True)
        campaigns = body if isinstance(body, list) else ([body] if body else [])
        with conn:
            with conn.cursor() as cur:
                for c in campaigns:
                    if isinstance(c, dict) and c.get("id"):
                        clean_c = {k: v for k, v in c.items() if k != "_id"}
                        cur.execute(
                            """
                            INSERT INTO campaigns (id, job_code, name, brand, location, status, paid, progress, budget, data, updated_at)
                            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOW())
                            ON CONFLICT (id) DO UPDATE SET
                                job_code = EXCLUDED.job_code,
                                name = EXCLUDED.name,
                                brand = EXCLUDED.brand,
                                location = EXCLUDED.location,
                                status = EXCLUDED.status,
                                paid = EXCLUDED.paid,
                                progress = EXCLUDED.progress,
                                budget = EXCLUDED.budget,
                                data = EXCLUDED.data,
                                updated_at = NOW()
                            """,
                            (
                                clean_c["id"],
                                clean_c.get("jobCode"),
                                clean_c.get("name"),
                                clean_c.get("brand"),
                                clean_c.get("location"),
                                clean_c.get("status"),
                                bool(clean_c.get("paid", False)),
                                int(clean_c.get("progress") or 0),
                                str(clean_c.get("budget") or ""),
                                Json(clean_c),
                            ),
                        )
        return jsonify({"success": True, "count": len(campaigns)})
    except Exception as err:
        return jsonify({"success": False, "error": str(err)}), 500
    finally:
        if conn:
            conn.close()


@app.route("/api/db/workflow-event", methods=["POST"])
@app.route("/api/db/event", methods=["POST"])
def api_db_workflow_event():
    conn = None
    try:
        conn = get_pg_conn()
        body = request.get_json(silent=True) or {}
        doc = {k: v for k, v in body.items() if k != "_id"}
        with conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO workflow_events (event_type, role, campaign_id, job_code, brand, details, created_at)
                    VALUES (%s, %s, %s, %s, %s, %s, NOW())
                    RETURNING id
                    """,
                    (
                        doc.get("eventType") or doc.get("type"),
                        doc.get("role"),
                        doc.get("campaignId"),
                        doc.get("jobCode"),
                        doc.get("brand"),
                        Json(doc.get("details") if isinstance(doc.get("details"), dict) else doc),
                    ),
                )
                new_id = cur.fetchone()[0]
        return jsonify({"success": True, "id": str(new_id)})
    except Exception as err:
        return jsonify({"success": False, "error": str(err)}), 500
    finally:
        if conn:
            conn.close()


@app.route("/api/db/workflow-events", methods=["GET"])
@app.route("/api/db/events", methods=["GET"])
def api_db_workflow_events():
    conn = None
    try:
        limit = int(request.args.get("limit", 50))
        conn = get_pg_conn()
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                "SELECT id, event_type, role, campaign_id, job_code, brand, details, created_at "
                "FROM workflow_events ORDER BY created_at DESC LIMIT %s",
                (limit,),
            )
            rows = cur.fetchall()
        events = []
        for r in rows:
            events.append({
                "id": str(r["id"]),
                "eventType": r["event_type"],
                "role": r["role"],
                "campaignId": r["campaign_id"],
                "jobCode": r["job_code"],
                "brand": r["brand"],
                "details": r["details"],
                "createdAt": r["created_at"].isoformat() if r["created_at"] else None,
            })
        return jsonify({"success": True, "events": events})
    except Exception as err:
        return jsonify({"success": False, "events": [], "error": str(err)}), 500
    finally:
        if conn:
            conn.close()


@app.route("/api/db/board-signals", methods=["GET", "POST"])
def api_db_board_signals():
    conn = None
    try:
        conn = get_pg_conn()
        if request.method == "GET":
            with conn.cursor() as cur:
                cur.execute("SELECT key, payload FROM board_signals")
                rows = cur.fetchall()
            all_signals = {}
            by_role = {}
            for key, payload in rows:
                if key == "all" and isinstance(payload, dict):
                    all_signals = payload
                elif key and key.startswith("role:"):
                    rk = key.replace("role:", "", 1)
                    by_role[rk] = payload
            return jsonify({"success": True, "signals": all_signals, "byRole": by_role})

        body = request.get_json(silent=True) or {}
        role = body.get("role")
        payload = body.get("payload")
        all_signals = body.get("allSignals")

        with conn:
            with conn.cursor() as cur:
                if role and role != "all" and isinstance(payload, dict):
                    cur.execute(
                        """
                        INSERT INTO board_signals (key, role, payload, updated_at)
                        VALUES (%s, %s, %s, NOW())
                        ON CONFLICT (key) DO UPDATE SET role = EXCLUDED.role, payload = EXCLUDED.payload, updated_at = NOW()
                        """,
                        (f"role:{role}", role, Json(payload)),
                    )
                if isinstance(all_signals, dict):
                    cur.execute(
                        """
                        INSERT INTO board_signals (key, role, payload, updated_at)
                        VALUES ('all', 'all', %s, NOW())
                        ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
                        """,
                        (Json(all_signals),),
                    )
                    if role == "all" and isinstance(all_signals.get("byRole"), dict):
                        for rk in ("printer", "fabricator", "logistics", "installer", "proof-runner"):
                            r_payload = all_signals["byRole"].get(rk)
                            if isinstance(r_payload, dict):
                                cur.execute(
                                    """
                                    INSERT INTO board_signals (key, role, payload, updated_at)
                                    VALUES (%s, %s, %s, NOW())
                                    ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
                                    """,
                                    (f"role:{rk}", rk, Json(r_payload)),
                                )
                cur.execute(
                    """
                    INSERT INTO workflow_events (event_type, role, details, created_at)
                    VALUES ('BOARD_SIGNAL_PUSHED', %s, %s, NOW())
                    """,
                    (role or "all", Json({"role": role or "all"})),
                )
        return jsonify({"success": True})
    except Exception as err:
        return jsonify({"success": False, "error": str(err)}), 500
    finally:
        if conn:
            conn.close()


@app.route("/api/db/kv/<key>", methods=["GET"])
def api_db_kv_get(key):
    conn = None
    try:
        conn = get_pg_conn()
        with conn.cursor() as cur:
            cur.execute("SELECT value FROM app_state WHERE key = %s", (key,))
            row = cur.fetchone()
        return jsonify({"success": True, "key": key, "value": row[0] if row else None})
    except Exception as err:
        return jsonify({"success": False, "error": str(err)}), 500
    finally:
        if conn:
            conn.close()


@app.route("/api/db/kv", methods=["POST"])
def api_db_kv_set():
    conn = None
    try:
        conn = get_pg_conn()
        body = request.get_json(silent=True) or {}
        with conn:
            with conn.cursor() as cur:
                if isinstance(body.get("items"), dict):
                    for k, v in body["items"].items():
                        cur.execute(
                            """
                            INSERT INTO app_state (key, value, updated_at)
                            VALUES (%s, %s, NOW())
                            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
                            """,
                            (str(k), Json(v)),
                        )
                    return jsonify({"success": True, "count": len(body["items"])})
                key = (body.get("key") or "").strip()
                if not key:
                    return jsonify({"success": False, "error": "key required"}), 400
                cur.execute(
                    """
                    INSERT INTO app_state (key, value, updated_at)
                    VALUES (%s, %s, NOW())
                    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
                    """,
                    (key, Json(body.get("value"))),
                )
        return jsonify({"success": True, "key": key})
    except Exception as err:
        return jsonify({"success": False, "error": str(err)}), 500
    finally:
        if conn:
            conn.close()


@app.route("/api/db/state", methods=["GET"])
def api_db_state():
    conn = None
    try:
        conn = get_pg_conn()
        campaign_id = request.args.get("campaignId", "CMP-004")
        with conn.cursor() as cur:
            cur.execute("SELECT agency_data, signed_in, wallet, last_updated, updated_at FROM agencies WHERE key = 'primary'")
            agency_row = cur.fetchone()

            cur.execute("SELECT data FROM brands ORDER BY id ASC")
            brands = [r[0] for r in cur.fetchall() if r and r[0]]

            cur.execute("SELECT data FROM partners ORDER BY id ASC")
            partners = [r[0] for r in cur.fetchall() if r and r[0]]

            cur.execute("SELECT data FROM assets ORDER BY id ASC")
            assets = [r[0] for r in cur.fetchall() if r and r[0]]

            cur.execute("SELECT data FROM campaigns ORDER BY id ASC")
            campaigns = [r[0] for r in cur.fetchall() if r and r[0]]

            cur.execute("SELECT data FROM orders ORDER BY id ASC")
            orders = [r[0] for r in cur.fetchall() if r and r[0]]

            cur.execute("SELECT data FROM pipelines WHERE campaign_id = %s", (campaign_id,))
            prow = cur.fetchone()
            pipeline_doc = prow[0] if prow else None

            cur.execute("SELECT role, profile FROM stakeholder_profiles")
            st_profiles = {r: p for r, p in cur.fetchall() if r and p}

            cur.execute("SELECT role, jobs FROM stakeholder_jobs")
            st_jobs = {r: j for r, j in cur.fetchall() if r and j}

            cur.execute("SELECT key, payload FROM board_signals")
            board_all = {}
            board_by_role = {}
            for k, p in cur.fetchall():
                if k == "all" and isinstance(p, dict):
                    board_all = p
                elif k and k.startswith("role:") and p is not None:
                    board_by_role[k.replace("role:", "", 1)] = p

            cur.execute("SELECT key, value FROM app_state")
            app_state = {k: v for k, v in cur.fetchall() if k}

        has_workspace = bool(agency_row or brands or campaigns or partners or assets or orders)
        workspace = {}
        if has_workspace:
            a_data, a_signed, a_wallet, a_last, a_upd = agency_row if agency_row else ({}, False, 500000, None, None)
            workspace = {
                "agency": a_data or {},
                "signedIn": bool(a_signed),
                "wallet": a_wallet if a_wallet is not None else 500000,
                "brands": brands,
                "partners": partners,
                "assets": assets,
                "campaigns": campaigns,
                "orders": orders,
                "cart": app_state.get("cart") if isinstance(app_state.get("cart"), dict) else {},
                "lastUpdated": a_last or (a_upd.isoformat() if a_upd else None),
            }

        return jsonify({
            "success": True,
            "hasWorkspace": has_workspace,
            "workspace": workspace,
            "pipeline": pipeline_doc,
            "stakeholderProfiles": st_profiles,
            "stakeholderJobs": st_jobs,
            "boardSignals": {
                "all": board_all,
                "byRole": board_by_role,
            },
            "appState": app_state,
        })
    except Exception as err:
        return jsonify({"success": False, "error": str(err)}), 500
    finally:
        if conn:
            conn.close()


@app.route("/api/db/overview", methods=["GET"])
def api_db_overview():
    conn = None
    try:
        conn = get_pg_conn()
        with conn.cursor() as cur:
            cur.execute(
                "SELECT table_name FROM information_schema.tables "
                "WHERE table_schema = 'public' ORDER BY table_name"
            )
            table_names = [r[0] for r in cur.fetchall()]
            counts = {}
            for name in table_names:
                cur.execute(f'SELECT COUNT(*) FROM "{name}"')
                counts[name] = cur.fetchone()[0]
        return jsonify({
            "success": True,
            "provider": "Neon PostgreSQL",
            "database": DB_NAME,
            "tables": counts,
        })
    except Exception as err:
        return jsonify({"success": False, "error": str(err)}), 500
    finally:
        if conn:
            conn.close()


# =========================================================
# OpenAI, Image Proxy & Cloudflare R2 Backend Endpoints
# =========================================================

@app.route("/api/config/public", methods=["GET"])
def api_config_public():
    return jsonify({
        "r2PublicUrl": R2_PUBLIC_URL,
        "database": DB_NAME,
        "mainAppUrl": MAIN_APP_URL,
        "boardId": BOARD_ID,
        "standalone": True,
    })


IMAGE_MODELS = ["gpt-image-1.5", "gpt-image-1-mini"]


def _load_reference_image_bytes(ref_str: str):
    """Resolve a brand reference image (data URL, /assets/*, or http(s) URL) to (filename, bytes, mime)."""
    if not ref_str or not isinstance(ref_str, str):
        return None
    ref = ref_str.strip()
    if not ref or ref.startswith("data:image/svg+xml") or ref.lower().endswith(".svg"):
        return None

    if ref.startswith("data:image/"):
        match = re.match(r"^data:(image/(?:png|jpeg|jpg|webp));base64,(.+)$", ref, re.IGNORECASE | re.DOTALL)
        if not match:
            return None
        mime = match.group(1).lower()
        if mime == "image/jpg":
            mime = "image/jpeg"
        ext = "jpg" if mime == "image/jpeg" else mime.split("/")[1]
        try:
            raw = base64.b64decode(match.group(2))
            return (f"reference.{ext}", raw, mime)
        except Exception:
            return None

    if ref.startswith("/assets/") or ref.startswith("/media/"):
        is_media = ref.startswith("/media/")
        rel = ref[len("/media/" if is_media else "/assets/"):].lstrip("/\\")
        base_root = os.path.realpath(MEDIA_DIR if is_media else ASSETS_DIR)
        full_path = os.path.realpath(os.path.join(base_root, rel))
        if full_path.startswith(base_root + os.sep) and os.path.isfile(full_path):
            ext = os.path.splitext(full_path)[1].lower()
            mime_map = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
            mime = mime_map.get(ext)
            if mime:
                try:
                    with open(full_path, "rb") as f:
                        return (os.path.basename(full_path), f.read(), mime)
                except Exception:
                    return None
        ref = f"{MAIN_APP_URL}{ref}"

    parsed = urlparse(ref)
    if parsed.scheme in ("http", "https"):
        try:
            resp = requests.get(ref, timeout=10)
            if not resp.ok:
                return None
            ct = (resp.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if not ct.startswith("image/") or "svg" in ct:
                return None
            if ct == "image/jpg":
                ct = "image/jpeg"
            ext = "jpg" if ct == "image/jpeg" else ct.split("/")[1]
            return (f"reference.{ext}", resp.content, ct)
        except Exception:
            return None

    return None


def _parse_openai_error(resp):
    try:
        err = (resp.json() or {}).get("error") or {}
        code = err.get("code") or err.get("type") or f"http_{resp.status_code}"
        msg = err.get("message") or f"OpenAI HTTP {resp.status_code}"
        return code, msg
    except Exception:
        return f"http_{resp.status_code}", f"OpenAI HTTP {resp.status_code}"


@app.route("/api/openai/status", methods=["GET"])
def api_openai_status():
    key = OPENAI_API_KEY or ""
    masked = f"{key[:10]}...{key[-6:]}" if len(key) > 16 else ("configured" if key else "")
    payload = {
        "configured": bool(key),
        "maskedKey": masked,
        "models": IMAGE_MODELS,
    }
    if request.args.get("probe") == "1" and key:
        try:
            resp = requests.get(
                "https://api.openai.com/v1/models",
                headers={"Authorization": f"Bearer {key}"},
                timeout=12,
            )
            payload["probeStatus"] = resp.status_code
            payload["modelsAvailable"] = resp.ok
            if resp.ok:
                available = {m.get("id") for m in resp.json().get("data", []) if m.get("id")}
                payload["enabledImageModels"] = [m for m in IMAGE_MODELS if m in available]
            else:
                code, msg = _parse_openai_error(resp)
                payload["errorCode"] = code
                payload["error"] = msg
        except Exception as err:
            payload["modelsAvailable"] = False
            payload["error"] = str(err)
    return jsonify(payload)


@app.route("/api/openai/generate-image", methods=["POST"])
def api_openai_generate_image():
    body = request.get_json(silent=True) or {}
    role = body.get("role", "printer")
    slot = int(body.get("slot", 1) or 1)
    brand_name = body.get("brandName", "RAMRAJ COTTON")
    prompt = (body.get("prompt") or "").strip() or build_role_prompt(role, slot, brand_name)
    reference_image = body.get("referenceImage") or ""
    quality = body.get("quality", "high")
    size = body.get("size", "1536x1024")

    if not OPENAI_API_KEY:
        return jsonify({
            "success": False,
            "error": "OPENAI_API_KEY not configured",
            "errorCode": "missing_api_key",
            "provider": "openai",
            "prompt": prompt,
        })

    ref_img = _load_reference_image_bytes(reference_image)
    last_error_code = None
    last_error_msg = None
    last_status = 500

    if ref_img is not None:
        filename, raw_bytes, mime_type = ref_img
        for model in IMAGE_MODELS:
            try:
                resp = requests.post(
                    "https://api.openai.com/v1/images/edits",
                    headers={"Authorization": f"Bearer {OPENAI_API_KEY}"},
                    data={
                        "model": model,
                        "prompt": prompt[:3900],
                        "size": size,
                        "quality": quality,
                    },
                    files={"image[]": (filename, raw_bytes, mime_type)},
                    timeout=90,
                )
                if resp.ok:
                    data = resp.json()
                    item = (data.get("data") or [{}])[0]
                    if item.get("b64_json"):
                        r2_url = None
                        try:
                            raw_png = base64.b64decode(item["b64_json"])
                            ok_r2, uploaded_url, _ = upload_bytes_to_r2(
                                raw_png,
                                f"taaraa_os/openai/{role}_slot{slot}_{int(time.time() * 1000)}.png",
                                "image/png",
                            )
                            if ok_r2:
                                r2_url = uploaded_url
                        except Exception:
                            pass
                        return jsonify({
                            "success": True,
                            "imageUrl": f"data:image/png;base64,{item['b64_json']}",
                            "r2Url": r2_url,
                            "prompt": prompt,
                            "provider": f"openai-{model}-edit",
                            "model": model,
                            "usedReferenceImage": True,
                        })
                    if item.get("url"):
                        return jsonify({
                            "success": True,
                            "imageUrl": item["url"],
                            "prompt": prompt,
                            "provider": f"openai-{model}-edit",
                            "model": model,
                            "usedReferenceImage": True,
                        })
                last_status = resp.status_code
                last_error_code, last_error_msg = _parse_openai_error(resp)
                if resp.status_code in (401, 429) or last_error_code in (
                    "credit_balance_exhausted",
                    "insufficient_quota",
                    "invalid_api_key",
                ):
                    return jsonify({
                        "success": False,
                        "error": last_error_msg,
                        "errorCode": last_error_code,
                        "httpStatus": last_status,
                        "provider": "openai",
                        "prompt": prompt,
                    })
            except Exception as err:
                last_error_code = "request_exception"
                last_error_msg = str(err)

    for model in IMAGE_MODELS:
        try:
            resp = requests.post(
                "https://api.openai.com/v1/images/generations",
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {OPENAI_API_KEY}",
                },
                json={
                    "model": model,
                    "prompt": prompt[:3900],
                    "n": 1,
                    "size": size,
                    "quality": quality,
                },
                timeout=90,
            )
            if resp.ok:
                data = resp.json()
                item = (data.get("data") or [{}])[0]
                if item.get("b64_json"):
                    r2_url = None
                    try:
                        raw_png = base64.b64decode(item["b64_json"])
                        ok_r2, uploaded_url, _ = upload_bytes_to_r2(
                            raw_png,
                            f"taaraa_os/openai/{role}_slot{slot}_{int(time.time() * 1000)}.png",
                            "image/png",
                        )
                        if ok_r2:
                            r2_url = uploaded_url
                    except Exception:
                        pass
                    return jsonify({
                        "success": True,
                        "imageUrl": f"data:image/png;base64,{item['b64_json']}",
                        "r2Url": r2_url,
                        "prompt": prompt,
                        "provider": f"openai-{model}",
                        "model": model,
                        "usedReferenceImage": False,
                    })
                if item.get("url"):
                    return jsonify({
                        "success": True,
                        "imageUrl": item["url"],
                        "prompt": prompt,
                        "provider": f"openai-{model}",
                        "model": model,
                        "usedReferenceImage": False,
                    })
            last_status = resp.status_code
            last_error_code, last_error_msg = _parse_openai_error(resp)
            if resp.status_code in (401, 429) or last_error_code in (
                "credit_balance_exhausted",
                "insufficient_quota",
                "invalid_api_key",
            ):
                return jsonify({
                    "success": False,
                    "error": last_error_msg,
                    "errorCode": last_error_code,
                    "httpStatus": last_status,
                    "provider": "openai",
                    "prompt": prompt,
                })
        except Exception as err:
            last_error_code = "request_exception"
            last_error_msg = str(err)

    return jsonify({
        "success": False,
        "error": last_error_msg or "OpenAI image generation failed",
        "errorCode": last_error_code or "generation_failed",
        "httpStatus": last_status,
        "provider": "openai",
        "prompt": prompt,
    })


@app.route("/api/openai/vision", methods=["POST"])
def api_openai_vision():
    body = request.get_json(silent=True) or {}
    image_url = (body.get("imageUrl") or "").strip()
    if not image_url:
        return jsonify({"success": False, "description": ""})

    if image_url.startswith("data:image/svg+xml") or image_url.endswith(".svg"):
        desc = (
            "RAMRAJ COTTON festive commercial advertisement: prominent golden 'RAMRAJ COTTON' brand typography "
            "logo at the top, traditional South Indian festive menswear featuring pristine white silk dhoti with "
            "an ornate golden zari border (veshti) paired with a matching crisp silk kurta shirt, festive auspicious "
            "maroon and gold background accents, elegant commercial advertising photography."
        )
        return jsonify({"success": True, "description": desc})

    try:
        resp = requests.post(
            "https://api.openai.com/v1/chat/completions",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {OPENAI_API_KEY}",
            },
            json={
                "model": "gpt-4o-mini",
                "messages": [
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "text",
                                "text": (
                                    "You are an expert art director analyzing this brand advertisement artwork for commercial "
                                    "OOH billboard and print production. Describe brand identity, products featured, color palette, "
                                    "and visual composition in 2-3 vivid sentences so an AI generator can preserve the exact design."
                                ),
                            },
                            {"type": "image_url", "image_url": {"url": image_url}},
                        ],
                    }
                ],
                "max_tokens": 280,
            },
            timeout=12,
        )
        if resp.ok:
            data = resp.json()
            desc = (
                ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
            ).strip()
            if desc:
                return jsonify({"success": True, "description": desc})
        return jsonify({"success": False, "description": ""})
    except Exception:
        return jsonify({"success": False, "description": ""})


@app.route("/api/proxy-image", methods=["GET"])
def api_proxy_image():
    target = (request.args.get("url") or "").strip()
    if not target:
        return jsonify({"error": "Missing url parameter"}), 400
    parsed = urlparse(target)
    if parsed.scheme != "https" or parsed.hostname != "image.pollinations.ai":
        return jsonify({"error": "Disallowed proxy host"}), 403
    try:
        resp = requests.get(target, timeout=8)
        if not resp.ok:
            return jsonify({"error": f"Upstream HTTP {resp.status_code}"}), 502
        content_type = resp.headers.get("Content-Type", "image/jpeg")
        return Response(
            resp.content,
            status=200,
            content_type=content_type,
            headers={"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"},
        )
    except Exception as err:
        return jsonify({"error": str(err)}), 504


def _sign_r2_request(method: str, canonical_uri: str, payload: bytes = b"", content_type: str = "", cache_control: str = ""):
    """Build AWS Signature Version 4 headers for Cloudflare R2 S3-compatible requests."""
    now = datetime.now(timezone.utc)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = now.strftime("%Y%m%d")
    region = "auto"
    service = "s3"
    host = urlparse(R2_ENDPOINT).netloc
    payload_hash = hashlib.sha256(payload).hexdigest()

    headers = {
        "host": host,
        "x-amz-content-sha256": payload_hash,
        "x-amz-date": amz_date,
    }
    if content_type:
        headers["content-type"] = content_type
    if cache_control:
        headers["cache-control"] = cache_control

    signed_headers = ";".join(sorted(headers.keys()))
    canonical_headers = "".join(f"{k}:{headers[k]}\n" for k in sorted(headers.keys()))
    canonical_request = f"{method}\n{canonical_uri}\n\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    credential_scope = f"{date_stamp}/{region}/{service}/aws4_request"
    string_to_sign = (
        f"AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n"
        + hashlib.sha256(canonical_request.encode("utf-8")).hexdigest()
    )

    def _hmac(key_bytes: bytes, msg: str) -> bytes:
        return hmac.new(key_bytes, msg.encode("utf-8"), hashlib.sha256).digest()

    k_date = _hmac(("AWS4" + R2_SECRET_ACCESS_KEY).encode("utf-8"), date_stamp)
    k_region = _hmac(k_date, region)
    k_service = _hmac(k_region, service)
    k_signing = _hmac(k_service, "aws4_request")
    signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    out_headers = {
        "x-amz-content-sha256": payload_hash,
        "x-amz-date": amz_date,
        "Authorization": (
            f"AWS4-HMAC-SHA256 Credential={R2_ACCESS_KEY_ID}/{credential_scope}, "
            f"SignedHeaders={signed_headers}, Signature={signature}"
        ),
    }
    if content_type:
        out_headers["Content-Type"] = content_type
    if cache_control:
        out_headers["Cache-Control"] = cache_control
    return out_headers


def _decode_media_input(file_data: str):
    """Convert base64 data URI, utf8 SVG URI, or HTTP image URL into (bytes, content_type, ext)."""
    if not file_data or not isinstance(file_data, str):
        return None, None, None
    s = file_data.strip()
    ext_map = {
        "image/jpeg": "jpg",
        "image/jpg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "image/gif": "gif",
        "image/svg+xml": "svg",
        "application/pdf": "pdf",
    }

    if s.startswith("data:"):
        b64_match = re.match(r"^data:([^;,]+);base64,(.+)$", s, re.IGNORECASE | re.DOTALL)
        if b64_match:
            mime = b64_match.group(1).lower()
            raw = base64.b64decode(b64_match.group(2))
            return raw, mime, ext_map.get(mime, "bin")
        utf8_match = re.match(r"^data:image/svg\+xml(?:;charset=[^,;]+)?;utf8,(.+)$", s, re.IGNORECASE | re.DOTALL)
        if utf8_match:
            from urllib.parse import unquote
            svg_text = unquote(utf8_match.group(1))
            return svg_text.encode("utf-8"), "image/svg+xml", "svg"
        return None, None, None

    parsed = urlparse(s)
    if parsed.scheme in ("http", "https"):
        resp = requests.get(s, timeout=15)
        if resp.ok:
            ct = (resp.headers.get("Content-Type") or "application/octet-stream").split(";")[0].strip().lower()
            return resp.content, ct, ext_map.get(ct, "jpg")

    return None, None, None


def upload_bytes_to_r2(raw_bytes: bytes, object_key: str, content_type: str = "image/jpeg"):
    clean_key = object_key.lstrip("/")
    canonical_uri = f"/{R2_BUCKET}/{quote(clean_key, safe='/')}"
    headers = _sign_r2_request(
        "PUT",
        canonical_uri,
        payload=raw_bytes,
        content_type=content_type,
        cache_control="public, max-age=31536000",
    )
    resp = requests.put(
        R2_ENDPOINT + canonical_uri,
        data=raw_bytes,
        headers=headers,
        timeout=30,
    )
    if resp.ok:
        return True, f"{R2_PUBLIC_URL}/{clean_key}", None
    return False, None, f"R2 HTTP {resp.status_code}: {resp.text[:200]}"


def _save_local_media(raw_bytes: bytes, object_key: str) -> str:
    clean_key = re.sub(r"[^a-zA-Z0-9/._-]", "_", object_key.lstrip("/"))
    media_root = os.path.realpath(MEDIA_DIR)
    os.makedirs(media_root, exist_ok=True)
    target = os.path.realpath(os.path.join(media_root, clean_key))
    if not target.startswith(media_root + os.sep):
        raise ValueError("Invalid media path")
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "wb") as f:
        f.write(raw_bytes)
    return f"/media/{clean_key}"


@app.route("/media/<path:filename>")
def serve_media(filename):
    return send_from_directory(MEDIA_DIR, filename)


@app.route("/api/r2/status", methods=["GET"])
def api_r2_status():
    try:
        canonical_uri = f"/{R2_BUCKET}"
        headers = _sign_r2_request("HEAD", canonical_uri)
        resp = requests.head(R2_ENDPOINT + canonical_uri, headers=headers, timeout=12)
        return jsonify({
            "success": True,
            "connected": resp.ok,
            "bucket": R2_BUCKET,
            "publicUrl": R2_PUBLIC_URL,
            "status": resp.status_code,
        })
    except Exception as err:
        return jsonify({
            "success": False,
            "connected": False,
            "bucket": R2_BUCKET,
            "publicUrl": R2_PUBLIC_URL,
            "error": str(err),
        })


def upload_bytes_to_cloudinary(raw_bytes: bytes, folder: str, public_id: str, mime_type: str = "image/jpeg"):
    if not (CLOUDINARY_CLOUD_NAME and CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET):
        return False, None, None, "Cloudinary not configured"
    timestamp = str(int(time.time()))
    clean_folder = folder.strip("/")
    clean_pid = re.sub(r"[^a-zA-Z0-9._-]", "_", public_id)
    params = {}
    if clean_folder:
        params["folder"] = clean_folder
    if clean_pid:
        params["public_id"] = clean_pid
    params["timestamp"] = timestamp
    sign_str = "&".join(f"{k}={params[k]}" for k in sorted(params.keys())) + CLOUDINARY_API_SECRET
    signature = hashlib.sha1(sign_str.encode("utf-8")).hexdigest()
    ext = "png" if "png" in mime_type else ("webp" if "webp" in mime_type else ("pdf" if "pdf" in mime_type else "jpg"))
    resp = requests.post(
        f"https://api.cloudinary.com/v1_1/{CLOUDINARY_CLOUD_NAME}/auto/upload",
        data={
            **params,
            "api_key": CLOUDINARY_API_KEY,
            "signature": signature,
        },
        files={"file": (f"{clean_pid}.{ext}", raw_bytes, mime_type)},
        timeout=30,
    )
    if resp.ok:
        data = resp.json()
        return True, data.get("secure_url") or data.get("url"), data.get("public_id"), None
    return False, None, None, f"Cloudinary HTTP {resp.status_code}: {resp.text[:200]}"


@app.route("/api/r2/upload", methods=["POST"])
@app.route("/api/cloudinary/upload", methods=["POST"])
def api_r2_upload():
    body = request.get_json(silent=True) or {}
    file_data = body.get("fileDataOrUrl") or ""
    folder = re.sub(r"[^a-zA-Z0-9/_-]", "_", (body.get("folder") or "taaraa_os/uploads").strip()).strip("/")
    raw_name = (body.get("fileName") or body.get("publicId") or "media").strip()
    safe_base = re.sub(r"[^a-zA-Z0-9._-]", "_", os.path.splitext(raw_name)[0])[:64] or "media"

    if not file_data:
        return jsonify({"success": False, "isR2": False, "isCloudinary": False, "error": "Missing fileDataOrUrl"}), 400

    if isinstance(file_data, str) and ("res.cloudinary.com/" in file_data):
        return jsonify({
            "success": True,
            "url": file_data,
            "provider": "cloudinary",
            "isCloudinary": True,
            "isR2": False,
        })

    if isinstance(file_data, str) and file_data.startswith(R2_PUBLIC_URL + "/"):
        return jsonify({
            "success": True,
            "url": file_data,
            "objectKey": file_data[len(R2_PUBLIC_URL) + 1:],
            "provider": "r2",
            "isR2": True,
            "isCloudinary": False,
        })

    try:
        raw_bytes, mime_type, ext = _decode_media_input(file_data)
        if not raw_bytes:
            return jsonify({"success": False, "url": file_data, "isR2": False, "isCloudinary": False, "error": "Unsupported media format"}), 400

        unique_pid = f"{safe_base}_{int(time.time() * 1000)}"
        if CLOUDINARY_CLOUD_NAME and CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET:
            ok_cld, cld_url, cld_pid, _cld_err = upload_bytes_to_cloudinary(raw_bytes, folder, unique_pid, mime_type)
            if ok_cld and cld_url:
                return jsonify({
                    "success": True,
                    "url": cld_url,
                    "publicId": cld_pid,
                    "provider": "cloudinary",
                    "isCloudinary": True,
                    "isR2": False,
                })

        object_key = f"{folder}/{unique_pid}.{ext}"
        ok, public_url, err_msg = upload_bytes_to_r2(raw_bytes, object_key, mime_type)
        if ok:
            return jsonify({
                "success": True,
                "url": public_url,
                "objectKey": object_key,
                "provider": "r2",
                "isR2": True,
                "isCloudinary": False,
            })
        local_url = _save_local_media(raw_bytes, object_key)
        absolute_local_url = request.url_root.rstrip("/") + local_url
        return jsonify({
            "success": True,
            "url": absolute_local_url,
            "objectKey": object_key,
            "provider": "local",
            "isR2": False,
            "isCloudinary": False,
            "fallbackLocal": True,
            "r2Error": err_msg,
        })
    except Exception as err:
        return jsonify({
            "success": False,
            "url": file_data,
            "isR2": False,
            "isCloudinary": False,
            "error": str(err),
        }), 500


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=PORT, debug=True, use_reloader=False)
