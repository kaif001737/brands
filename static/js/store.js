/* TAARAA OS Standalone Board Store: Shared Workflow Sync, Neon PostgreSQL & Cloudflare R2 Client */
(function (global) {
  const DEMO_STORAGE_KEY = 'taaraa-demo-v2';
  const PIPELINE_STORAGE_KEY = 'taaraa_brand_pipeline_state_v1';
  const VISION_CACHE_KEY = 'taaraa_brand_vision_cache_v1';
  const BRAND_CREATIVES_KEY = 'taaraa_brand_creatives_map';
  const BOARD_WORKFLOW_KEY = 'taaraa_board_workflow_v1';
  const BOARD_PROCESS_SEQUENCE = [
    { step: 1, role: 'fabricator', label: 'Fabricator', processLabel: 'Process 1', partnerHint: 'Metro Signworks • Frame & Hardware' },
    { step: 2, role: 'printer', label: 'Printer', processLabel: 'Process 2', partnerHint: 'Chennai Print Hub • Flex & Vinyl Print' },
    { step: 3, role: 'logistics', label: 'Logistics', processLabel: 'Process 3', partnerHint: 'FastMove Logistics • Transit & Delivery' },
    { step: 4, role: 'installer', label: 'Installer', processLabel: 'Process 4', partnerHint: 'Skyline Installers • Mounting & Rigging' },
    { step: 5, role: 'proof-runner', label: 'Proof Runner', processLabel: 'Process 5', partnerHint: 'ProofRunner™ • Field QR & Site Audit' },
  ];
  const STATUS_RANK = { completed: 3, dispatched: 2, pending: 1 };

  function normalizeKey(v) {
    return String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function money(v) {
    const n = Number(String(v === undefined || v === null ? 0 : v).replace(/[^0-9.]/g, '') || 0);
    return '₹' + n.toLocaleString('en-IN');
  }

  function uid(prefix) {
    return prefix + '-' + Math.floor(10000 + Math.random() * 90000);
  }

  function campaignJobCode(campaign) {
    if (!campaign) return '';
    return campaign.jobCode || 'JOB-' + campaign.id;
  }

  function safeSetStorage(key, val) {
    try {
      localStorage.setItem(key, typeof val === 'string' ? val : JSON.stringify(val));
      return true;
    } catch (e) {
      console.warn('[Storage] Could not persist', key, e);
      return false;
    }
  }

  const rawBrandSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600" viewBox="0 0 1200 600">
  <defs>
    <linearGradient id="brandGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1e3a8a"/>
      <stop offset="50%" stop-color="#2563eb"/>
      <stop offset="100%" stop-color="#1d4ed8"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="600" fill="url(#brandGrad)"/>
  <rect x="25" y="25" width="1150" height="550" fill="none" stroke="#60a5fa" stroke-width="3" stroke-dasharray="14 10"/>
  <circle cx="600" cy="160" r="40" fill="#fbbf24"/>
  <text x="600" y="172" font-family="system-ui,sans-serif" font-size="32" font-weight="900" fill="#1e3a8a" text-anchor="middle">&#9733;</text>
  <text x="600" y="260" font-family="system-ui,-apple-system,sans-serif" font-size="52" font-weight="900" fill="#ffffff" text-anchor="middle" letter-spacing="2">RAMRAJ COTTON</text>
  <text x="600" y="320" font-family="system-ui,-apple-system,sans-serif" font-size="26" font-weight="700" fill="#fef08a" text-anchor="middle">FESTIVE SILK COLLECTION 2026</text>
  <text x="600" y="370" font-family="system-ui,-apple-system,sans-serif" font-size="20" font-weight="500" fill="#e0e7ff" text-anchor="middle">Pure Silk Dhotis &amp; Wedding Kurtas | Panagal Park, Chennai</text>
  <rect x="430" y="420" width="340" height="54" rx="27" fill="#ffffff"/>
  <text x="600" y="455" font-family="system-ui,-apple-system,sans-serif" font-size="20" font-weight="800" fill="#1e40af" text-anchor="middle">NOW LIVE IN ALL STORES</text>
</svg>`;
  const DEFAULT_BRAND_SVG = 'data:image/svg+xml;utf8,' + encodeURIComponent(rawBrandSvg);

  const INITIAL_DEMO = {
    agency: {
      name: 'Kraft Media Solutions',
      business: 'OOH Media Agency',
      address: 'Andheri West, Mumbai, Maharashtra',
      contact: 'Aarav Mehta',
      mobile: '9876543210',
      email: 'hello@kraftmedia.in',
      gst: '27AAECK1234F1Z5',
      code: 'AGY-4827-1936',
    },
    signedIn: false,
    brands: [
      { id: 'BR-101', name: 'RAMRAJ', email: 'marketing@ramraj.in', contact: 'Karthik Raman', phone: '9876501243', gst: '33AABCR1234L1Z2' },
      { id: 'BR-102', name: 'Bata', email: 'brand@bata.in', contact: 'Neha Shah', phone: '9811122000', gst: '27AAACB9876H1Z1' },
      { id: 'BR-103', name: 'NIKE', email: 'media@nike.in', contact: 'Riya Kapoor', phone: '9822212345', gst: '27AAACN4567H1Z4' },
      { id: 'BR-104', name: 'NIVEA', email: 'team@nivea.in', contact: 'Priya Nair', phone: '9888800000', gst: '27AAACN1245L1Z8' },
    ],
    partners: [],
    assets: [
      { id: 'CH17-02-001', name: 'Anna Salai Premium Billboard', brand: 'Kraft Media Solutions', location: 'Anna Salai, Chennai', area: '12 × 24 ft', type: 'Static Billboard' },
      { id: 'CH12-04-015', name: 'Guindy Junction Billboard', brand: 'City Media', location: 'Guindy, Chennai', area: '10 × 20 ft', type: 'Static Billboard' },
      { id: 'CH08-06-023', name: 'Velachery Main Road', brand: 'Urban Ads', location: 'Velachery, Chennai', area: '20 × 40 ft', type: 'Unipole' },
    ],
    campaigns: [
      { id: 'CMP-001', jobCode: 'JOB-CMP-001', name: 'GRT Summer Collection 2026', brand: 'GRT', location: 'Chennai', channel: 'Digital OOH', start: '2026-10-01', end: '2026-10-30', budget: '120000', assetIds: ['CH17-02-001'], participants: ['FAB-001'], status: 'Pending' },
      { id: 'CMP-002', jobCode: 'JOB-CMP-002', name: 'Bata Back to School 2026', brand: 'Bata', location: 'Chennai', channel: 'Billboard', start: '2026-09-01', end: '2026-10-15', budget: '95000', assetIds: ['CH12-04-015'], participants: ['PRN-001'], status: 'Approved', paid: true },
      { id: 'CMP-003', jobCode: 'JOB-CMP-003', name: 'NIKE Move Chennai 2026', brand: 'NIKE', location: 'Chennai', channel: 'Unipole', start: '2026-09-10', end: '2026-10-24', budget: '180000', assetIds: ['CH08-06-023'], participants: ['INS-001'], status: 'Live', paid: true, progress: 33, proofDay: 15 },
      { id: 'CMP-004', jobCode: 'JOB-CMP-004', name: 'RAMRAJ Festive Collection 2026', brand: 'RAMRAJ', location: 'Chennai', channel: 'Billboard', start: '2026-08-01', end: '2026-09-14', budget: '75000', assetIds: ['CH17-02-001'], participants: ['FAB-001', 'PRN-001', 'LOG-001', 'INS-001'], status: 'Completed', paid: true, progress: 100, proofDay: 45 },
    ],
    cart: {},
    orders: [],
    wallet: 500000,
  };

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function getDemo() {
    try {
      const stored = localStorage.getItem(DEMO_STORAGE_KEY);
      if (stored) {
        const saved = JSON.parse(stored);
        return {
          ...clone(INITIAL_DEMO),
          ...saved,
          agency: { ...INITIAL_DEMO.agency, ...(saved.agency || {}) },
          brands: saved.brands || clone(INITIAL_DEMO.brands),
          partners: saved.partners || [],
          assets: saved.assets || clone(INITIAL_DEMO.assets),
          campaigns: (saved.campaigns || clone(INITIAL_DEMO.campaigns)).map((c) => ({
            ...c,
            jobCode: c.jobCode || 'JOB-' + c.id,
          })),
          cart: saved.cart || {},
          orders: saved.orders || [],
        };
      }
    } catch {}
    return clone(INITIAL_DEMO);
  }

  function saveDemo(next) {
    const enriched = { ...next, lastUpdated: new Date().toISOString() };
    safeSetStorage(DEMO_STORAGE_KEY, enriched);
    window.dispatchEvent(new CustomEvent('taaraa_demo_update', { detail: enriched }));
    return enriched;
  }

  function updateDemo(patch) {
    return saveDemo({ ...getDemo(), ...patch });
  }

  function changeCampaign(id, patch) {
    const cur = getDemo();
    return saveDemo({
      ...cur,
      campaigns: cur.campaigns.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  }

  const INITIAL_PIPELINE_STATE = {
    campaignId: 'CMP-004',
    campaignName: 'RAMRAJ Festive Dhoti & Kurta Campaign',
    jobCode: 'JOB-CMP-004',
    brand: 'RAMRAJ',
    location: 'T. Nagar, Chennai (Panagal Park)',
    status: 'Live',
    stageStep: 4,
    progress: 75,
    totalDays: 45,
    verifiedDays: 28,
    stages: {
      live: { reached: true, time: '01 Oct 2026, 10:00 AM', note: 'Payment received and campaign live.' },
      fabricator: { reached: true, time: '01 Oct 2026, 05:00 PM', note: 'Fabrication ready.' },
      printing: { reached: true, time: '02 Oct 2026, 03:30 PM', note: 'Printing completed.' },
      logistics: { reached: true, time: '03 Oct 2026, 11:15 AM', note: 'Delivered safely on site.' },
      installing: { reached: true, time: '04 Oct 2026, 02:45 PM', note: 'Installed on site.' },
      campaign: { reached: true, currentDay: 28, note: 'Field verification active.' },
      completed: { reached: false },
    },
    dailyProofs: {},
    creative: {
      fileName: 'RAMRAJ_Festive_Silk_40x20.jpg',
      imageUrl: DEFAULT_BRAND_SVG,
      uploadedAt: '01 Oct 2026, 09:30 AM',
      publishedByBoard: false,
      publishedAt: null,
      boardId: 'ST-BOARD-CH01',
      aspectRatio: '2:1 (40 × 20 ft)',
      fileSize: '4.8 MB',
    },
  };

  function getPipelineState() {
    try {
      const stored = localStorage.getItem(PIPELINE_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        return {
          ...INITIAL_PIPELINE_STATE,
          ...parsed,
          stages: { ...INITIAL_PIPELINE_STATE.stages, ...(parsed.stages || {}) },
          creative: {
            ...INITIAL_PIPELINE_STATE.creative,
            ...(parsed.creative || {}),
            imageUrl: parsed?.creative?.imageUrl || DEFAULT_BRAND_SVG,
          },
        };
      }
    } catch {}
    return clone(INITIAL_PIPELINE_STATE);
  }

  let syncTimer = null;
  let pendingPipelinePayload = null;

  function sendPipelineNow(pipeline) {
    if (!pipeline) return;
    pendingPipelinePayload = null;
    try {
      const bodyStr = JSON.stringify(pipeline);
      fetch('/api/db/pipeline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bodyStr,
        keepalive: bodyStr.length < 60000,
      })
        .then((res) => { if (res.ok) lastKnownStatus.connected = true; })
        .catch(() => {});
    } catch {}
  }

  function syncPipelineToDb(pipeline, delayMs) {
    if (syncTimer) clearTimeout(syncTimer);
    pendingPipelinePayload = pipeline;
    const wait = delayMs === 0 ? 0 : (delayMs || 80);
    if (wait === 0) {
      sendPipelineNow(pipeline);
      return;
    }
    syncTimer = setTimeout(() => sendPipelineNow(pendingPipelinePayload), wait);
  }

  function savePipelineState(state) {
    const enriched = { ...state, lastUpdated: new Date().toISOString() };
    safeSetStorage(PIPELINE_STORAGE_KEY, enriched);
    window.dispatchEvent(new CustomEvent('taaraa_pipeline_sync_event', { detail: enriched }));
    syncPipelineToDb(enriched, 0);
  }

  function publishCreativeFromBoard(boardId) {
    const current = getPipelineState();
    const bid = boardId || 'ST-BOARD-CH01';
    const timeStr = 'Today, ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const next = {
      ...current,
      stageStep: Math.max(current.stageStep || 0, 1),
      creative: {
        ...current.creative,
        publishedByBoard: true,
        publishedAt: timeStr,
        boardId: bid,
      },
      stages: {
        ...current.stages,
        live: {
          reached: true,
          time: timeStr,
          note: `Creative published by Board (${bid}). Pushed to print & display network.`,
        },
      },
    };
    savePipelineState(next);
  }

  function updateStakeholderLiveSlot(role, slot, imageUrl, note) {
    const current = getPipelineState();
    const timeStr = 'Today, ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const next = { ...current, stages: { ...(current.stages || {}) } };
    if (role === 'printer') {
      next.stages.printing = { ...(next.stages.printing || {}), reached: true, time: timeStr };
      if (slot === 1) next.stages.printing.proofPhoto = imageUrl;
      else next.stages.printing.installerPhoto = imageUrl;
      if (note) next.stages.printing.note = note;
    } else if (role === 'fabricator') {
      next.stages.fabricator = { ...(next.stages.fabricator || {}), reached: true, time: timeStr };
      if (slot === 1) next.stages.fabricator.proofPhoto = imageUrl;
      else next.stages.fabricator.handoverPhoto = imageUrl;
      if (note) next.stages.fabricator.note = note;
    } else if (role === 'logistics') {
      next.stages.logistics = { ...(next.stages.logistics || {}), reached: true, time: timeStr };
      if (slot === 1) next.stages.logistics.proofPhoto = imageUrl;
      else {
        next.stages.logistics.deliveryPhoto = imageUrl;
        next.stages.logistics.handoverPhoto = imageUrl;
      }
      if (note) next.stages.logistics.note = note;
    } else if (role === 'installer') {
      next.stages.installing = { ...(next.stages.installing || {}), reached: true, time: timeStr };
      if (slot === 1) next.stages.installing.proofPhoto = imageUrl;
      else next.stages.installing.handoverPhoto = imageUrl;
      if (note) next.stages.installing.note = note;
    } else if (role === 'proof-runner') {
      next.stages.campaign = { ...(next.stages.campaign || {}), reached: true };
      if (slot === 1) next.stages.campaign.proofPhoto = imageUrl;
      else next.stages.campaign.eveningPhoto = imageUrl;
      if (note) next.stages.campaign.note = note;
    }
    savePipelineState(next);
  }

  function getBrandCreativeForCampaign(opts) {
    const o = opts || {};
    const cid = o.campaignId || '';
    const nb = normalizeKey(o.brandName);
    const nc = normalizeKey(o.campaignName);
    try {
      const demo = getDemo();
      const camps = demo.campaigns || [];
      if (cid) {
        const byId = camps.find((c) => c.id === cid && c.creativeUrl && !String(c.creativeUrl).includes('data:image/svg+xml'));
        if (byId?.creativeUrl) {
          return { imageUrl: byId.creativeUrl, fileName: byId.creative || 'Ad Creative', uploadedAt: '' };
        }
      }
      const rawMap = localStorage.getItem(BRAND_CREATIVES_KEY);
      const map = rawMap ? JSON.parse(rawMap) : {};
      if (cid && map[`id:${cid}`]?.imageUrl && !String(map[`id:${cid}`].imageUrl).includes('data:image/svg+xml')) {
        return map[`id:${cid}`];
      }
      if (nb || nc) {
        const byName = camps.find(
          (c) =>
            c.creativeUrl &&
            !String(c.creativeUrl).includes('data:image/svg+xml') &&
            ((nb && normalizeKey(c.brand) === nb) || (nc && normalizeKey(c.name) === nc))
        );
        if (byName?.creativeUrl) {
          return { imageUrl: byName.creativeUrl, fileName: byName.creative || 'Ad Creative', uploadedAt: '' };
        }
      }
      if (nb && map[`brand:${nb}`]?.imageUrl && !String(map[`brand:${nb}`].imageUrl).includes('data:image/svg+xml')) {
        return map[`brand:${nb}`];
      }
      if (nc && map[`campaign:${nc}`]?.imageUrl && !String(map[`campaign:${nc}`].imageUrl).includes('data:image/svg+xml')) {
        return map[`campaign:${nc}`];
      }
      const pipe = getPipelineState();
      if (pipe?.creative?.imageUrl && !String(pipe.creative.imageUrl).includes('data:image/svg+xml')) {
        const pipeBrand = normalizeKey(pipe.brand);
        if ((!cid && !nb && !nc) || (nb && pipeBrand && (pipeBrand === nb || pipeBrand.includes(nb) || nb.includes(pipeBrand)))) {
          return {
            imageUrl: pipe.creative.imageUrl,
            fileName: pipe.creative.fileName || 'Ad Creative',
            uploadedAt: pipe.creative.uploadedAt || '',
          };
        }
      }
    } catch {}
    return null;
  }

  function getUploadedBrandCreative(ctx) {
    if (ctx && typeof ctx === 'object') {
      const matched = getBrandCreativeForCampaign(ctx);
      if (matched?.imageUrl) return matched.imageUrl;
    }
    try {
      const demo = getDemo();
      const active = (demo.campaigns || []).find((c) => c.creativeUrl && !c.creativeUrl.includes('data:image/svg+xml'));
      if (active?.creativeUrl) return active.creativeUrl;
      const pipe = getPipelineState();
      if (pipe?.creative?.imageUrl && !pipe.creative.imageUrl.includes('data:image/svg+xml')) return pipe.creative.imageUrl;
      const brandRaw = localStorage.getItem('taaraa_brand_creative_url');
      if (brandRaw && !brandRaw.includes('data:image/svg+xml')) return brandRaw;
    } catch {}
    return null;
  }

  // =========================================================
  // Neon PostgreSQL API Client
  // =========================================================
  let lastKnownStatus = {
    connected: false,
    database: 'neondb',
    tables: [],
    latencyMs: 0,
    lastSyncTime: null,
  };

  async function checkDbHealth() {
    try {
      const res = await fetch('/api/db/health');
      if (res.ok) {
        const data = await res.json();
        lastKnownStatus = { ...lastKnownStatus, ...data };
        window.dispatchEvent(new CustomEvent('taaraa:db-status', { detail: lastKnownStatus }));
        return lastKnownStatus;
      }
    } catch (err) {
      lastKnownStatus = { ...lastKnownStatus, connected: false, error: err?.message || 'Network error' };
    }
    return lastKnownStatus;
  }

  function getLastDbStatus() {
    return lastKnownStatus;
  }

  async function recordProofInDb(proof) {
    try {
      const res = await fetch('/api/db/proof', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(proof),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function recordWorkflowEventInDb(event) {
    try {
      const res = await fetch('/api/db/workflow-event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...event, timestamp: new Date().toISOString() }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function syncBoardSignalsToDb(data) {
    try {
      const res = await fetch('/api/db/board-signals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data || {}),
      });
      if (res.ok) lastKnownStatus.connected = true;
      return res.ok;
    } catch {
      return false;
    }
  }

  async function saveAppStateKV(key, value) {
    if (!key) return false;
    try {
      const res = await fetch('/api/db/kv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  // =========================================================
  // Sequential Board Workflow State & Cross-Device Merge
  // =========================================================
  function getBoardWorkflowState() {
    try {
      const raw = localStorage.getItem(BOARD_WORKFLOW_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return {};
  }

  function saveBoardWorkflowState(wfMap) {
    const clean = wfMap && typeof wfMap === 'object' ? wfMap : {};
    safeSetStorage(BOARD_WORKFLOW_KEY, clean);
    saveAppStateKV('boardWorkflow', clean);
    window.dispatchEvent(new CustomEvent('taaraa_board_workflow_update', { detail: clean }));
    return clean;
  }

  function buildEmptyBoardSteps() {
    const steps = {};
    BOARD_PROCESS_SEQUENCE.forEach((m) => {
      steps[m.role] = {
        step: m.step,
        role: m.role,
        label: m.label,
        processLabel: m.processLabel,
        status: 'pending',
        space1Image: null,
        space2Image: null,
        signalId: null,
        uploadedAt: null,
        completedAt: null,
        completedBy: null,
      };
    });
    return steps;
  }

  function mergeBoardWorkflowMaps(localMap, remoteMap) {
    const lMap = localMap && typeof localMap === 'object' ? localMap : {};
    const rMap = remoteMap && typeof remoteMap === 'object' ? remoteMap : {};
    const allIds = Array.from(new Set([...Object.keys(lMap), ...Object.keys(rMap)]));
    const merged = {};
    allIds.forEach((cid) => {
      const lEntry = lMap[cid];
      const rEntry = rMap[cid];
      if (!lEntry) {
        merged[cid] = clone(rEntry);
        return;
      }
      if (!rEntry) {
        merged[cid] = clone(lEntry);
        return;
      }
      const steps = {};
      BOARD_PROCESS_SEQUENCE.forEach((m) => {
        const ls = lEntry.steps?.[m.role] || { step: m.step, role: m.role, label: m.label, processLabel: m.processLabel, status: 'pending' };
        const rs = rEntry.steps?.[m.role] || { step: m.step, role: m.role, label: m.label, processLabel: m.processLabel, status: 'pending' };
        const lr = STATUS_RANK[ls.status] || 0;
        const rr = STATUS_RANK[rs.status] || 0;
        if (rr > lr) {
          steps[m.role] = { ...ls, ...rs };
        } else if (lr > rr) {
          steps[m.role] = { ...rs, ...ls };
        } else {
          const rHasImgs = Boolean(rs.space1Image && rs.space2Image);
          const lHasImgs = Boolean(ls.space1Image && ls.space2Image);
          if (rHasImgs && !lHasImgs) steps[m.role] = { ...ls, ...rs };
          else if (lHasImgs && !rHasImgs) steps[m.role] = { ...rs, ...ls };
          else steps[m.role] = { ...ls, ...rs };
        }
      });
      const rTime = rEntry.updatedAt ? new Date(rEntry.updatedAt).getTime() : 0;
      const lTime = lEntry.updatedAt ? new Date(lEntry.updatedAt).getTime() : 0;
      merged[cid] = {
        ...(rTime >= lTime ? lEntry : rEntry),
        ...(rTime >= lTime ? rEntry : lEntry),
        steps,
        updatedAt: rTime >= lTime ? (rEntry.updatedAt || lEntry.updatedAt) : lEntry.updatedAt,
      };
    });
    return merged;
  }

  function ensureBoardWorkflowForCampaign(campaign, agencyOverride) {
    const camp = campaign || { id: 'CMP-004', jobCode: 'JOB-CMP-004', name: 'RAMRAJ Festive Collection 2026', brand: 'RAMRAJ', location: 'Chennai' };
    const wfMap = getBoardWorkflowState();
    const demo = getDemo();
    const resolvedAgencyName = camp.agencyName || agencyOverride?.name || demo.agency?.name || 'Kraft Media Solutions';
    const resolvedAgencyCode = camp.agencyCode || agencyOverride?.code || demo.agency?.code || 'AGY-4827-1936';
    const existing = wfMap[camp.id];
    const baseSteps = buildEmptyBoardSteps();
    const mergedSteps = {};
    let changed = !existing;
    BOARD_PROCESS_SEQUENCE.forEach((m) => {
      const prev = existing?.steps?.[m.role];
      if (!prev) changed = true;
      mergedSteps[m.role] = { ...baseSteps[m.role], ...(prev || {}) };
    });
    const entry = {
      campaignId: camp.id,
      jobCode: campaignJobCode(camp) || camp.jobCode || 'JOB-' + camp.id,
      campaignName: camp.name || existing?.campaignName || camp.id,
      brandName: camp.brand || existing?.brandName || '',
      location: camp.location || existing?.location || 'Chennai',
      agencyName: resolvedAgencyName,
      agencyCode: resolvedAgencyCode,
      createdAt: existing?.createdAt || camp.createdAt || new Date().toISOString(),
      updatedAt: existing?.updatedAt || new Date().toISOString(),
      steps: mergedSteps,
    };
    if (
      existing &&
      (existing.agencyName !== entry.agencyName ||
        existing.campaignName !== entry.campaignName ||
        existing.brandName !== entry.brandName)
    ) {
      changed = true;
    }
    if (changed) {
      wfMap[camp.id] = entry;
      saveBoardWorkflowState(wfMap);
    }
    return entry;
  }

  async function dispatchBoardProcessImages(campaign, role, opts) {
    const options = opts || {};
    const stepMeta = BOARD_PROCESS_SEQUENCE.find((m) => m.role === role) || BOARD_PROCESS_SEQUENCE[0];
    const entry = ensureBoardWorkflowForCampaign(campaign, {
      name: options.agencyName,
      code: options.agencyCode,
    });
    const wfMap = getBoardWorkflowState();
    const nowStr = options.pushedAt || ('Today, ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    const sigId = options.signalId || `SIG-${role.slice(0, 3).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`;

    entry.steps[role] = {
      ...(entry.steps[role] || {}),
      step: stepMeta.step,
      role,
      label: stepMeta.label,
      processLabel: stepMeta.processLabel,
      status: 'dispatched',
      space1Image: options.space1Image || null,
      space2Image: options.space2Image || null,
      signalId: sigId,
      uploadedAt: nowStr,
    };
    entry.updatedAt = new Date().toISOString();
    wfMap[entry.campaignId] = entry;
    saveBoardWorkflowState(wfMap);

    const payload = {
      signalId: sigId,
      boardId: options.boardId || 'ST-BOARD-CH01',
      role,
      campaignId: entry.campaignId,
      campaignName: entry.campaignName,
      brandName: entry.brandName,
      agencyName: entry.agencyName,
      agencyCode: entry.agencyCode,
      jobCode: entry.jobCode,
      processStep: stepMeta.step,
      processLabel: stepMeta.processLabel,
      space1Image: options.space1Image || null,
      space2Image: options.space2Image || null,
      image: options.space1Image || null,
      imageLabel: `${stepMeta.processLabel} (${stepMeta.label}) • ${entry.campaignName}`,
      pushedAt: nowStr,
      status: 'dispatched',
    };

    let allSignals = {};
    try {
      const rawAll = localStorage.getItem('taaraa_board_signals');
      if (rawAll) allSignals = JSON.parse(rawAll) || {};
    } catch {}
    const nextAll = {
      ...allSignals,
      boardId: payload.boardId,
      lastUpdated: new Date().toISOString(),
      byRole: {
        ...(allSignals.byRole || {}),
        [role]: payload,
      },
    };
    safeSetStorage(`taaraa_board_signal_${role}`, payload);
    safeSetStorage('taaraa_board_signals', nextAll);
    window.dispatchEvent(new CustomEvent('taaraa_board_signal', { detail: { role, payload, allSignals: nextAll } }));

    if (options.space1Image) updateStakeholderLiveSlot(role, 1, options.space1Image, `Board ${stepMeta.processLabel} Space 1 ready`);
    if (options.space2Image) updateStakeholderLiveSlot(role, 2, options.space2Image, `Board ${stepMeta.processLabel} Space 2 ready`);
    await syncBoardSignalsToDb({ role, payload, allSignals: nextAll });
    return { entry, payload };
  }

  function markBoardProcessCompleted(campaignId, role, details) {
    let targetId = campaignId || 'CMP-004';
    const demo = getDemo();
    const matchedCamp = (demo.campaigns || []).find((c) => c.id === targetId) || { id: targetId, jobCode: 'JOB-' + targetId, name: targetId, brand: '', location: 'Chennai' };
    const entry = ensureBoardWorkflowForCampaign(matchedCamp, demo.agency);
    const wfMap = getBoardWorkflowState();
    const stepMeta = BOARD_PROCESS_SEQUENCE.find((m) => m.role === role) || BOARD_PROCESS_SEQUENCE[0];
    const prevStep = entry.steps[role] || {};
    entry.steps[role] = {
      ...prevStep,
      step: stepMeta.step,
      role,
      label: stepMeta.label,
      processLabel: stepMeta.processLabel,
      status: 'completed',
      space1Image: details?.space1Image || prevStep.space1Image || null,
      space2Image: details?.space2Image || prevStep.space2Image || null,
      completedAt: details?.completedAt || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      completedBy: details?.completedBy || prevStep.completedBy || '',
    };
    entry.updatedAt = new Date().toISOString();
    wfMap[targetId] = entry;
    saveBoardWorkflowState(wfMap);
    return entry;
  }

  function getBoardSignalForJob(role, campaignId) {
    const wfMap = getBoardWorkflowState();
    if (campaignId && wfMap[campaignId]?.steps?.[role]) {
      const entry = wfMap[campaignId];
      const st = entry.steps[role];
      if (st.space1Image || st.space2Image) {
        return {
          ...st,
          campaignId: entry.campaignId,
          campaignName: entry.campaignName,
          brandName: entry.brandName,
          agencyName: entry.agencyName,
          agencyCode: entry.agencyCode,
          jobCode: entry.jobCode,
          boardId: 'ST-BOARD-CH01',
          pushedAt: st.uploadedAt || 'Today',
        };
      }
    }
    try {
      const sRaw = localStorage.getItem(`taaraa_board_signal_${role}`);
      if (sRaw) {
        const sig = JSON.parse(sRaw);
        if (sig && (!campaignId || sig.campaignId === campaignId) && (sig.space1Image || sig.image)) return sig;
      }
    } catch {}
    return null;
  }

  async function fetchFullStateFromDb(campaignId) {
    try {
      const res = await fetch('/api/db/state?campaignId=' + encodeURIComponent(campaignId || 'CMP-004'));
      if (res.ok) {
        const data = await res.json();
        if (data && data.success) {
          lastKnownStatus.connected = true;
          return data;
        }
      }
    } catch {}
    lastKnownStatus.connected = false;
    return null;
  }

  async function syncFromDbNow(_opts) {
    const localPipe = getPipelineState();
    const data = await fetchFullStateFromDb(localPipe.campaignId || 'CMP-004');
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (!data) {
      lastKnownStatus.connected = false;
      window.dispatchEvent(new CustomEvent('taaraa_sync_status', { detail: { connected: false, lastSyncTime: lastKnownStatus.lastSyncTime } }));
      return false;
    }

    lastKnownStatus.connected = true;
    lastKnownStatus.lastSyncTime = nowTime;
    window.dispatchEvent(new CustomEvent('taaraa_sync_status', { detail: { connected: true, lastSyncTime: nowTime } }));

    let anyChanged = false;

    // 1. Read workspace from Main Site (Board site never pushes INITIAL_DEMO back to DB)
    if (data.hasWorkspace && data.workspace) {
      const base = clone(INITIAL_DEMO);
      const w = data.workspace;
      const prevDemoStr = localStorage.getItem(DEMO_STORAGE_KEY) || '';
      const mergedDemo = {
        ...base,
        agency: { ...base.agency, ...(w.agency || {}) },
        signedIn: Boolean(w.signedIn),
        wallet: w.wallet !== undefined ? w.wallet : base.wallet,
        brands: Array.isArray(w.brands) ? w.brands : base.brands,
        partners: Array.isArray(w.partners) ? w.partners : base.partners,
        assets: Array.isArray(w.assets) ? w.assets : base.assets,
        campaigns: Array.isArray(w.campaigns) ? w.campaigns : base.campaigns,
        cart: w.cart && typeof w.cart === 'object' ? w.cart : {},
        orders: Array.isArray(w.orders) ? w.orders : [],
        lastUpdated: w.lastUpdated || new Date().toISOString(),
      };
      const nextDemoStr = JSON.stringify(mergedDemo);
      if (nextDemoStr !== prevDemoStr) {
        safeSetStorage(DEMO_STORAGE_KEY, mergedDemo);
        window.dispatchEvent(new CustomEvent('taaraa_demo_update', { detail: mergedDemo }));
        anyChanged = true;
      }
    }

    // 2. Hydrate pipeline
    if (data.pipeline && data.pipeline.lastUpdated) {
      const cur = getPipelineState();
      const prevPipeStr = localStorage.getItem(PIPELINE_STORAGE_KEY) || '';
      if (!prevPipeStr || !cur.lastUpdated || new Date(data.pipeline.lastUpdated) > new Date(cur.lastUpdated)) {
        const mergedPipe = { ...cur, ...data.pipeline };
        const nextPipeStr = JSON.stringify(mergedPipe);
        if (nextPipeStr !== prevPipeStr) {
          safeSetStorage(PIPELINE_STORAGE_KEY, mergedPipe);
          window.dispatchEvent(new CustomEvent('taaraa_pipeline_sync_event', { detail: mergedPipe }));
          anyChanged = true;
        }
      }
    }

    // 3. Hydrate boardSignals
    if (data.boardSignals) {
      if (data.boardSignals.all && Object.keys(data.boardSignals.all).length) {
        const prevAllStr = localStorage.getItem('taaraa_board_signals') || '';
        const nextAllStr = JSON.stringify(data.boardSignals.all);
        if (nextAllStr !== prevAllStr) {
          safeSetStorage('taaraa_board_signals', data.boardSignals.all);
          anyChanged = true;
        }
      }
      if (data.boardSignals.byRole) {
        Object.keys(data.boardSignals.byRole).forEach((role) => {
          const val = data.boardSignals.byRole[role];
          if (val) {
            const k = `taaraa_board_signal_${role}`;
            const prevStr = localStorage.getItem(k) || '';
            const nextStr = JSON.stringify(val);
            if (nextStr !== prevStr) {
              safeSetStorage(k, val);
              window.dispatchEvent(new CustomEvent('taaraa_board_signal', { detail: { role, payload: val } }));
              anyChanged = true;
            }
          }
        });
      }
    }

    // 4. Hydrate appState KV keys + merge boardWorkflow
    if (data.appState) {
      const kv = data.appState;
      if (typeof kv.brandCreativeUrl === 'string' && kv.brandCreativeUrl) {
        if ((localStorage.getItem('taaraa_brand_creative_url') || '') !== kv.brandCreativeUrl) {
          safeSetStorage('taaraa_brand_creative_url', kv.brandCreativeUrl);
          anyChanged = true;
        }
      }
      if (kv.visionCache && typeof kv.visionCache === 'object') {
        const nextV = JSON.stringify(kv.visionCache);
        if ((localStorage.getItem(VISION_CACHE_KEY) || '') !== nextV) {
          safeSetStorage(VISION_CACHE_KEY, kv.visionCache);
          anyChanged = true;
        }
      }
      if (kv.boardAuth && typeof kv.boardAuth === 'object') {
        const nextA = JSON.stringify(kv.boardAuth);
        if ((localStorage.getItem('taaraa-board-auth') || '') !== nextA) {
          safeSetStorage('taaraa-board-auth', kv.boardAuth);
          anyChanged = true;
        }
      }
      if (kv.brandCreativesMap && typeof kv.brandCreativesMap === 'object') {
        const nextC = JSON.stringify(kv.brandCreativesMap);
        if ((localStorage.getItem(BRAND_CREATIVES_KEY) || '') !== nextC) {
          safeSetStorage(BRAND_CREATIVES_KEY, kv.brandCreativesMap);
          anyChanged = true;
        }
      }
      if (kv.boardWorkflow && typeof kv.boardWorkflow === 'object') {
        const localWf = getBoardWorkflowState();
        const mergedWf = mergeBoardWorkflowMaps(localWf, kv.boardWorkflow);
        const prevWfStr = JSON.stringify(localWf);
        const nextWfStr = JSON.stringify(mergedWf);
        if (nextWfStr !== prevWfStr) {
          safeSetStorage(BOARD_WORKFLOW_KEY, mergedWf);
          window.dispatchEvent(new CustomEvent('taaraa_board_workflow_update', { detail: mergedWf }));
          anyChanged = true;
        }
      }
    }

    if (anyChanged) {
      window.dispatchEvent(new CustomEvent('taaraa_db_hydrated', { detail: data }));
    }
    return true;
  }

  // =========================================================
  // Cloudflare R2 Object Storage & OpenAI Vision Client
  // =========================================================
  async function uploadToR2(fileDataOrUrl, options) {
    const opts = options || {};
    try {
      const res = await fetch('/api/r2/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileDataOrUrl,
          folder: opts.folder || 'taaraa_os/uploads',
          fileName: opts.fileName || opts.publicId || '',
        }),
      });
      return await res.json();
    } catch (err) {
      return { success: false, url: fileDataOrUrl, isR2: false, error: err?.message || 'Upload error' };
    }
  }

  async function analyzeBrandCreativeWithVision(imageUrl) {
    if (!imageUrl) return '';
    try {
      const stored = localStorage.getItem(VISION_CACHE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.url === imageUrl && parsed.description) return parsed.description;
      }
    } catch {}
    try {
      const res = await fetch('/api/openai/vision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.description) {
          const vObj = { url: imageUrl, description: data.description };
          safeSetStorage(VISION_CACHE_KEY, vObj);
          saveAppStateKV('visionCache', vObj);
          return data.description;
        }
      }
    } catch {}
    return '';
  }

  if (typeof window !== 'undefined') {
    setTimeout(() => { syncFromDbNow({ silent: true }); }, 40);
    setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        syncFromDbNow({ silent: true });
      }
    }, 5000);
  }

  global.TaaraaStore = {
    escapeHtml,
    money,
    uid,
    campaignJobCode,
    safeSetStorage,
    getDemo,
    saveDemo,
    updateDemo,
    changeCampaign,
    DEFAULT_BRAND_SVG,
    INITIAL_PIPELINE_STATE,
    getPipelineState,
    savePipelineState,
    publishCreativeFromBoard,
    updateStakeholderLiveSlot,
    getBrandCreativeForCampaign,
    getUploadedBrandCreative,
    checkDbHealth,
    getLastDbStatus,
    syncPipelineToDb,
    recordProofInDb,
    recordWorkflowEventInDb,
    syncBoardSignalsToDb,
    BOARD_PROCESS_SEQUENCE,
    getBoardWorkflowState,
    saveBoardWorkflowState,
    mergeBoardWorkflowMaps,
    ensureBoardWorkflowForCampaign,
    dispatchBoardProcessImages,
    markBoardProcessCompleted,
    getBoardSignalForJob,
    syncFromDbNow,
    saveAppStateKV,
    fetchFullStateFromDb,
    uploadToR2,
    analyzeBrandCreativeWithVision,
  };
})(window);
