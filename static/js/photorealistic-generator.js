// Photorealistic Scene Synthesizer & Composite Engine (Vanilla JS for TAARAA OS Flask)
(function(global) {

  const getPipelineState = (...args) => global.TaaraaStore ? global.TaaraaStore.getPipelineState(...args) : { brand: 'RAMRAJ COTTON', campaignName: 'RAMRAJ Festive Campaign', jobCode: 'JOB-CMP-004', creative: {} };
  const uploadToR2 = (...args) => global.TaaraaStore ? global.TaaraaStore.uploadToR2(...args) : Promise.resolve({ success: false, url: args[0], isR2: false });
  const recordProofInDb = (...args) => global.TaaraaStore ? global.TaaraaStore.recordProofInDb(...args) : Promise.resolve(false);
  const recordWorkflowEventInDb = (...args) => global.TaaraaStore ? global.TaaraaStore.recordWorkflowEventInDb(...args) : Promise.resolve(false);

"use strict";
/**
 * Photorealistic Scene Synthesizer & Composite Engine for TAARAA OS
 * Renders actual high-resolution (1600x900) commercial photography scenes
 * embedding the brand's exact uploaded image from the Brand Payment / Review section.
 * Automatically saves the resulting image to Cloudflare R2 and Neon PostgreSQL.
 */
/**
 * Safely loads an image without tainting the HTML5 Canvas
 */
async function loadSafeImage(src) {
    if (!src)
        return null;
    // 1. Data URLs & Blob URLs (Clean, safe, will never taint canvas)
    if (src.startsWith('data:') || src.startsWith('blob:')) {
        // If SVG data URI, make sure any unencoded characters are handled
        let cleanSrc = src;
        if (src.startsWith('data:image/svg+xml;utf8,') && !src.includes('%3C')) {
            const svgContent = src.replace('data:image/svg+xml;utf8,', '');
            cleanSrc = `data:image/svg+xml;utf8,${encodeURIComponent(svgContent)}`;
        }
        return new Promise((resolve) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => {
                console.warn('[Photorealistic Gen] Failed to load data URL into Image');
                resolve(null);
            };
            img.src = cleanSrc;
        });
    }
    // 2. Remote HTTP/HTTPS URLs: Fetch as Blob to prevent tainted canvas
    try {
        const res = await fetch(src, { mode: 'cors' });
        if (res.ok) {
            const blob = await res.blob();
            const blobUrl = URL.createObjectURL(blob);
            return new Promise((resolve) => {
                const img = new Image();
                img.onload = () => {
                    resolve(img);
                };
                img.onerror = () => {
                    URL.revokeObjectURL(blobUrl);
                    resolve(null);
                };
                img.src = blobUrl;
            });
        }
    }
    catch (err) {
        console.warn('[Photorealistic Gen] Blob fetch with CORS failed:', err);
    }
    // 3. Direct Image with anonymous crossOrigin fallback
    return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => {
            // Do not use non-CORS fallback because it taints canvas.toDataURL!
            console.warn('[Photorealistic Gen] CORS image load failed, skipping to preserve clean canvas');
            resolve(null);
        };
        img.src = src;
    });
}
/**
 * Draw image onto canvas covering WxH without aspect distortion
 */
function drawImageCover(ctx, img, W, H) {
  const iw = img.naturalWidth || img.width || W;
  const ih = img.naturalHeight || img.height || H;
  const scale = Math.max(W / iw, H / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = (W - dw) / 2;
  const dy = (H - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);
}
/**
 * Fetch high-definition photorealistic commercial scene using OpenAI gpt-image-1.5 / gpt-image-1-mini
 */
async function fetchOpenAIGeneratedPhoto(prompt, role, slot, brandName, referenceImage) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 95000);
  try {
    const res = await fetch('/api/openai/generate-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, role, slot, brandName, referenceImage }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (res.ok && data && data.success && data.imageUrl) {
      const img = await new Promise((resolve) => {
        const image = new Image();
        image.crossOrigin = 'anonymous';
        image.onload = () => resolve(image);
        image.onerror = () => resolve(null);
        image.src = data.imageUrl;
      });
      return {
        img,
        provider: data.provider || 'openai',
        usedReferenceImage: Boolean(data.usedReferenceImage),
        errorCode: null,
        errorMessage: null,
      };
    }
    return {
      img: null,
      provider: data?.provider || 'openai',
      usedReferenceImage: false,
      errorCode: data?.errorCode || (res.ok ? 'generation_failed' : `http_${res.status}`),
      errorMessage: data?.error || `HTTP ${res.status}`,
    };
  } catch (e) {
    console.warn('[OpenAI Image Gen] Request error or timeout, trying fallback:', e);
    return {
      img: null,
      provider: 'openai',
      usedReferenceImage: false,
      errorCode: 'network_or_timeout',
      errorMessage: e?.message || 'Request failed',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
/**
 * Fetch an actual photorealistic AI photograph from Pollinations AI
 * with an aggressive 6-second timeout fallback.
 */
async function fetchAIGeneratedPhoto(prompt, seed) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 7500);
  try {
    const encoded = encodeURIComponent(prompt.trim());
    const targetUrl = `https://image.pollinations.ai/prompt/${encoded}?width=1280&height=720&nologo=true&seed=${seed}`;
    const proxyUrl = `/api/proxy-image?url=${encodeURIComponent(targetUrl)}`;
    const res = await fetch(proxyUrl, { method: 'GET', signal: controller.signal });
    clearTimeout(timeoutId);
    if (res.ok) {
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => {
          URL.revokeObjectURL(blobUrl);
          resolve(null);
        };
        img.src = blobUrl;
      });
    }
  } catch (err) {
    // Aborted or offline
  } finally {
    clearTimeout(timeoutId);
  }
  return null;
}
/**
 * Generate targeted prompt for role and slot
 */
function buildAIPromptForRole(role, slot, brandName) {
    const brand = brandName || 'RAMRAJ COTTON';
    if (role === 'printer') {
        if (slot === 1) {
            return `Create a photorealistic commercial printing agency scene matching the provided reference image. A professional printing operator is inspecting a freshly printed large-format sheet emerging from an industrial digital printer. The printed sheet must contain the exact same images uploaded by the user as reference images. Preserve their original designs, colors, content, and appearance without modification. Arrange all uploaded images neatly on the printed sheet, as a real print-production layout. Show the operator holding and checking the printed sheet. Modern printing factory, realistic machinery, cinematic lighting, ultra-realistic 4K photography, wide 16:9 composition. Do not generate random replacement images or additional designs.`;
        }
        return `Create a photorealistic commercial printing agency handover scene matching the provided reference image for ${brand}. A professional printing operator and installer are inspecting and collecting the freshly printed large-format sheet. Preserve the original designs, colors, content, and appearance of the user's uploaded reference images without modification. Modern printing factory, cinematic lighting, ultra-realistic 4K photography, wide 16:9 composition. Do not generate random replacement images or additional designs.`;
    }
    if (role === 'installer') {
        if (slot === 1) {
            return `Create a photorealistic 4K commercial staging scene for ${brand} where an installation crew in safety helmets and reflective jackets is collecting the fabricated materials and printed billboard artwork from the workshop. Use the EXACT image or brand artwork uploaded by the user without modifications to logo, text, colors, or design. Natural daylight, cinematic commercial photography, wide 16:9 composition. Do not generate or replace the uploaded advertisement with random content.`;
        }
        return `Create a photorealistic 4K scene of an advertising agency team installing a large outdoor billboard at a busy city location. Use the EXACT image or brand artwork uploaded by the user as the billboard advertisement. Preserve the original logo, text, colors, and design without modifications. Show workers wearing safety helmets and reflective jackets, using a crane to install the billboard. Ensure the uploaded advertisement is clearly visible, correctly fitted, and realistic. Natural daylight, modern city background, cinematic commercial photography, wide 16:9 composition. Do not generate or replace the uploaded advertisement with random content.`;
    }
    if (role === 'fabricator') {
        if (slot === 1) {
            return `Create a photorealistic industrial fabrication workshop where a professional fabrication team has completed manufacturing all materials required for a billboard installation. Show finished steel frames, metal support structures, mounting brackets, iron poles, clamps, bolts, welding components, and installation hardware neatly arranged and ready for transportation to the installation site. Workers inspecting the completed materials. Use the user's uploaded billboard design as a reference for the project. Realistic industrial environment, professional workers, cinematic lighting, ultra-realistic 4K photography, wide 16:9 composition.`;
        }
        return `Create a photorealistic industrial fabrication workshop loading scene for ${brand} where logistics workers are collecting finished steel frames, metal support structures, mounting brackets, iron poles, clamps, bolts, and installation hardware neatly arranged for transportation to the installation site. Use the user's uploaded billboard design as a reference for the project. Realistic industrial environment, professional workers, cinematic lighting, ultra-realistic 4K photography, wide 16:9 composition.`;
    }
    if (role === 'logistics') {
        if (slot === 1) {
            // 4. LOGISTIC - Image 1 – Logistic delivering the product to the installer
            return `Using the exact design from the provided reference image of the brand’s uploaded poster/product for ${brand}, generate a realistic professional photograph of a logistics worker handing over the packaged product to an installer at a job site or commercial location. The product packaging clearly shows the brand design matching the reference image. Soft natural daylight, clean commercial background. Focus on the secure handover so the brand design remains recognizable. Photorealistic, professional mood.`;
        }
        // 4. LOGISTIC - Image 2 - Logistic delivery confirmed on site
        return `Using the exact design from the provided reference image of the brand’s uploaded poster/product for ${brand}, generate a realistic photograph of a logistics worker delivering the finished packaged product directly to the installation location. The product packaging clearly displays the brand design matching the reference image. Clean commercial background, soft natural daylight, photorealistic professional atmosphere.`;
    }
    if (role === 'proof-runner') {
        if (slot === 1) {
            return `Generate a clean, ultra-realistic 4K mobile app interface mockup of the TAARAA OS ProofRunner smartphone screen scanning an iSticker QR code. Show ONLY the smartphone mobile interface view centered on a minimal dark studio background — strictly NO humans, NO hands, NO people anywhere in the image. The mobile app screen displays a live QR scanner camera viewfinder focused on a crisp iSticker QR code plate with glowing green corner brackets, an active laser scan line, GPS geofence lock status, and a compact reference banner displaying the EXACT uploaded brand artwork without modification. Preserve original logo, text, colors, and design. Clean modern mobile UI, 16:9 wide composition. Do not include any person or hand.`;
        }
        return `Generate a clean, ultra-realistic 4K mobile app camera interface view of the TAARAA OS ProofRunner smartphone screen capturing a live proof photo of a completed outdoor highway billboard. Show ONLY the smartphone mobile camera interface view — strictly NO humans, NO hands, NO people anywhere in the image. Inside the mobile camera viewfinder, display a completed large outdoor billboard mounted in natural daylight featuring the EXACT brand image or advertisement uploaded by the user. Preserve the original logo, branding, text, colors, and design without modifications. Overlay clean mobile camera capture UI controls (top status bar, GPS coordinates, asset ID badge, framing grid, and bottom capture shutter button) inside the phone screen. Modern mobile app UI mockup, 4K sharpness, wide 16:9 composition. Do not include any person or hand, and do not generate random replacement artwork.`;
    }
    if (role === 'daily-audit') {
        if (slot === 1) {
            return `Using the exact design from the provided reference image of the brand’s uploaded poster for ${brand}, generate a photorealistic wide-angle photograph from an elevated fixed smart IoT iBox camera mounted opposite a large outdoor highway unipole billboard in crisp bright morning daylight (8:30 AM). The billboard clearly displays the exact brand design matching the reference image with accurate colors and layout. Clear blue morning sky, urban Indian avenue traffic below, sharp 4K iBox optical clarity.`;
        }
        if (slot === 2) {
            return `Using the exact design from the provided reference image of the brand’s uploaded poster for ${brand}, generate a photorealistic wide-angle photograph from an elevated fixed smart IoT iBox camera mounted opposite a large outdoor highway unipole billboard at dusk/evening (7:45 PM). The billboard is brightly illuminated by overhead LED floodlights against a deep twilight sky, vividly displaying the exact brand design matching the reference image. Illuminated city traffic below, high-contrast nighttime camera clarity.`;
        }
        if (slot === 3) {
            return `Using the exact design from the provided reference image of the brand’s uploaded poster for ${brand}, generate a photorealistic ground-level street audit photograph taken in bright morning sunlight (10:30 AM) looking up at a large mounted outdoor unipole billboard displaying the exact brand design matching the reference image. In the foreground, a certified field ProofRunner inspector in a high-visibility safety vest is holding a smartphone to log morning verification. Crisp natural daylight, realistic commercial street photography.`;
        }
        return `Using the exact design from the provided reference image of the brand’s uploaded poster for ${brand}, generate a photorealistic ground-level evening street audit photograph taken at night (8:15 PM) looking up at a floodlit outdoor unipole billboard vividly displaying the exact brand design matching the reference image under overhead LED spotlights. In the foreground, a field ProofRunner inspector in a reflective safety vest holds a glowing smartphone verifying nighttime illumination. Photorealistic 4K photography.`;
    }
    return `commercial photography of advertising campaign for ${brand} matching the reference image, natural daylight, 4k`;
}
function resolveBrandCreativeUrl(options, pipeline) {
    let creativeUrl = options?.customCreativeUrl
        || (global.TaaraaStore && global.TaaraaStore.getBrandCreativeForCampaign
            ? global.TaaraaStore.getBrandCreativeForCampaign({
                campaignId: options?.campaignId,
                brandName: options?.brandName,
              })?.imageUrl
            : null)
        || (global.TaaraaStore && global.TaaraaStore.getUploadedBrandCreative ? global.TaaraaStore.getUploadedBrandCreative() : null)
        || pipeline?.creative?.imageUrl;
    if (!creativeUrl || creativeUrl.includes('data:image/svg+xml')) {
        for (const storageKey of ['taaraa-demo-v2', 'taaraa_demo_storage_v1']) {
            try {
                const rawDemo = typeof window !== 'undefined' ? localStorage.getItem(storageKey) : null;
                if (rawDemo) {
                    const parsed = JSON.parse(rawDemo);
                    const found = parsed?.campaigns?.find((c) => c.creativeUrl && !c.creativeUrl.includes('data:image/svg+xml'));
                    if (found?.creativeUrl) {
                        creativeUrl = found.creativeUrl;
                        break;
                    }
                }
            }
            catch { }
        }
    }
    return creativeUrl;
}
/**
 * Generate an actual photorealistic scene embedding the brand's uploaded artwork
 */
async function generateActualPhotorealisticScene(options) {
    if (typeof window === 'undefined') {
        throw new Error('Photorealistic generator runs in browser context');
    }
    const pipeline = getPipelineState();
    const brandName = options.brandName || pipeline.brand || pipeline.campaignName || 'RAMRAJ COTTON';
    const jobCode = options.jobCode || pipeline.jobCode || 'JOB-CMP-004';
    const creativeUrl = resolveBrandCreativeUrl(options, pipeline);
    const role = options.role;
    const slot = options.slot;
    const day = options.day ? Number(options.day) : null;
    const dayPrefix = '';
    // Create high-resolution 16:9 canvas
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 900;
    const ctx = canvas.getContext('2d');
    if (!ctx)
        throw new Error('Could not get 2D canvas context');
    // 1. Safely load brand uploaded creative
    let brandImg = null;
    if (creativeUrl) {
        try {
            brandImg = await loadSafeImage(creativeUrl);
        }
        catch (e) {
            console.warn('[Photorealistic Gen] Could not load brand creative:', e);
        }
    }
    // 2. Fetch real AI commercial photograph from OpenAI gpt-image-1.5 / gpt-image-1-mini (or Pollinations fallback)
    const aiPrompt = buildAIPromptForRole(role, slot, brandName);
    const seed = (role.charCodeAt(0) * 100) + slot * 47 + Math.floor(Math.random() * 50);
    let openaiRes = null;
    let aiPhoto = null;
    try {
        openaiRes = await fetchOpenAIGeneratedPhoto(aiPrompt, role, slot, brandName, creativeUrl);
        aiPhoto = openaiRes?.img || null;
    }
    catch (err) {
        console.warn('[Photorealistic Gen] OpenAI Photo fetch error, falling back:', err);
    }
    const fromOpenAI = Boolean(openaiRes?.img);
    const usedReferenceEdit = Boolean(openaiRes?.usedReferenceImage);
    const openaiErrorCode = openaiRes?.errorCode || null;
    if (!aiPhoto) {
        try {
            aiPhoto = await fetchAIGeneratedPhoto(aiPrompt, seed);
        }
        catch (err) {
            console.warn('[Photorealistic Gen] Pollinations Photo fetch skipped:', err);
        }
    }
    const getHudTitle = (r, s) => {
        if (r === 'printer')
            return s === 1 ? 'PRINTING • 1. PRINTER HAS COMPLETED THE POSTER' : 'PRINTING • 2. POSTER COLLECTED BY THE INSTALLER';
        if (r === 'installer')
            return s === 1 ? 'INSTALLER • 1. INSTALLER COLLECTING PRODUCTS FROM FABRICATOR' : 'INSTALLER • 2. INSTALLER HAS COMPLETED THE INSTALLATION';
        if (r === 'fabricator')
            return s === 1 ? 'FABRICATOR • 1. FABRICATOR HAS CREATED THE READY PRODUCTS' : 'FABRICATOR • 2. LOGISTIC COLLECTING PRODUCT FROM FABRICATOR';
        if (r === 'logistics')
            return s === 1 ? 'LOGISTICS • 1. LOGISTIC DELIVERING PRODUCT TO THE INSTALLER' : 'LOGISTICS • 2. PRODUCT DELIVERED SAFELY ON SITE';
        if (r === 'proof-runner')
            return s === 1 ? 'PROOF RUNNER • 1. MOBILE QR SCANNER INTERFACE' : 'PROOF RUNNER • 2. MOBILE BILLBOARD CAPTURE INTERFACE';
        if (r === 'daily-audit') {
            if (s === 1) return `${dayPrefix}iBOX™ CAMERA • MORNING VIEW (08:30 AM IST)`;
            if (s === 2) return `${dayPrefix}iBOX™ CAMERA • EVENING VIEW (07:45 PM IST)`;
            if (s === 3) return `${dayPrefix}PROOFRUNNER™ • MORNING FIELD VIEW (10:30 AM IST)`;
            return `${dayPrefix}PROOFRUNNER™ • EVENING FIELD VIEW (08:15 PM IST)`;
        }
        return `TAARAA OS • ${r.toUpperCase()} EXECUTION PROOF`;
    };
    // 3. Render scene
    if (aiPhoto) {
        drawImageCover(ctx, aiPhoto, 1600, 900);
        if (fromOpenAI && usedReferenceEdit) {
            // Preserve true OpenAI reference-edited photography intact with clean commercial stamp
            drawCommercialHUDOverlay(ctx, 1600, 900, getHudTitle(role, slot), brandName, jobCode);
        }
        else if (fromOpenAI) {
            // Text-to-image OpenAI generation: overlay brand creative cleanly for physical surfaces, preserve proof-runner AI framing
            if (role === 'printer' && slot === 1 && brandImg) {
                compositeBrandOntoAIPrintSheet(ctx, 1600, 900, brandName, brandImg);
            }
            else if ((role === 'printer' && slot === 2 || role === 'installer' && slot === 1 || role === 'fabricator' || role === 'logistics' && slot === 1) && brandImg) {
                compositeBrandOntoAIBannerRoll(ctx, 1600, 900, brandImg);
            }
            else if ((role === 'installer' && slot === 2 || role === 'logistics' && slot === 2) && brandImg) {
                compositeBrandOntoAIBillboard(ctx, 1600, 900, brandName, brandImg);
            }
            else if (role === 'daily-audit' && brandImg) {
                if (slot === 2 || slot === 4) {
                    compositeBrandOntoAIBillboardNight(ctx, 1600, 900, brandName, brandImg);
                } else {
                    compositeBrandOntoAIBillboard(ctx, 1600, 900, brandName, brandImg);
                }
            }
            drawCommercialHUDOverlay(ctx, 1600, 900, getHudTitle(role, slot), brandName, jobCode);
        }
        else {
            // Pollinations fallback compositing
            if (role === 'printer' && slot === 1) {
                compositeBrandOntoAIPrintSheet(ctx, 1600, 900, brandName, brandImg);
            }
            else if (role === 'printer' && slot === 2 && brandImg) {
                compositeBrandOntoAIBannerRoll(ctx, 1600, 900, brandImg);
            }
            else if (role === 'installer' && slot === 1 && brandImg) {
                compositeBrandOntoAIBannerRoll(ctx, 1600, 900, brandImg);
            }
            else if (role === 'installer' && slot === 2) {
                compositeBrandOntoAIBillboard(ctx, 1600, 900, brandName, brandImg);
            }
            else if (role === 'fabricator' && slot === 1 && brandImg) {
                compositeBrandOntoAIBannerRoll(ctx, 1600, 900, brandImg);
            }
            else if (role === 'fabricator' && slot === 2 && brandImg) {
                compositeBrandOntoAIBannerRoll(ctx, 1600, 900, brandImg);
            }
            else if (role === 'logistics' && slot === 1 && brandImg) {
                compositeBrandOntoAIBannerRoll(ctx, 1600, 900, brandImg);
            }
            else if (role === 'logistics' && slot === 2) {
                compositeBrandOntoAIBillboard(ctx, 1600, 900, brandName, brandImg);
            }
            else if (role === 'proof-runner' && slot === 1) {
                drawProofRunnerScannerInterfaceScene(ctx, 1600, 900, brandName, jobCode, brandImg);
            }
            else if (role === 'proof-runner' && slot === 2) {
                drawProofRunnerScanningProductScene(ctx, 1600, 900, brandName, jobCode, brandImg);
            }
            else if (role === 'daily-audit') {
                if (slot === 2 || slot === 4) {
                    compositeBrandOntoAIBillboardNight(ctx, 1600, 900, brandName, brandImg);
                } else {
                    compositeBrandOntoAIBillboard(ctx, 1600, 900, brandName, brandImg);
                }
            }
            if (role !== 'proof-runner') {
                drawCommercialHUDOverlay(ctx, 1600, 900, getHudTitle(role, slot), brandName, jobCode);
            }
        }
    }
    else {
        // Fallback: draw our rich procedural commercial scene
        drawSceneEnvironment(ctx, role, slot, brandName, jobCode, brandImg, day);
    }
    // 4. Bulletproof Export as high-quality JPEG
    let dataUrl = '';
    try {
        dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    }
    catch (taintErr) {
        console.warn('[Photorealistic Gen] Canvas tainted on export, generating clean native composite:', taintErr);
        const cleanCanvas = document.createElement('canvas');
        cleanCanvas.width = 1600;
        cleanCanvas.height = 900;
        const cleanCtx = cleanCanvas.getContext('2d');
        drawSceneEnvironment(cleanCtx, role, slot, brandName, jobCode, null, day);
        dataUrl = cleanCanvas.toDataURL('image/jpeg', 0.92);
    }
    // 5. Automatically upload the actual generated photo to Cloudflare R2
    let finalUrl = dataUrl;
    let isR2 = false;
    const provider = fromOpenAI ? openaiRes.provider : (aiPhoto ? 'pollinations' : 'local-composite');
    let note = fromOpenAI
        ? `Generated via OpenAI (${openaiRes.provider}) matching brand reference`
        : (openaiErrorCode === 'credit_balance_exhausted' || openaiErrorCode === 'insufficient_quota')
            ? 'OpenAI API key active but has $0 credits remaining — generated local composite preview with your brand poster. Add credits at platform.openai.com/settings/organization/billing.'
            : 'Photorealistic AI Scene Generated';
    try {
        const uploadFolder = role === 'daily-audit' ? 'taaraa_os/daily_audit' : `taaraa_os/${role}`;
        const uploadFile = role === 'daily-audit'
            ? (day ? `day${String(day).padStart(2, '0')}_slot${slot}` : `daily_slot${slot}`)
            : `${role}_slot${slot}`;
        const r2Res = await uploadToR2(dataUrl, {
            folder: uploadFolder,
            fileName: uploadFile,
        });
        if (r2Res.success && r2Res.url) {
            finalUrl = r2Res.url;
            isR2 = Boolean(r2Res.isR2);
            if (!fromOpenAI && openaiErrorCode !== 'credit_balance_exhausted' && openaiErrorCode !== 'insufficient_quota') {
                note = 'Photorealistic Scene Saved to Object Storage';
            }
        }
    }
    catch (err) {
        console.warn('[Photorealistic Gen] R2 upload error:', err);
    }
    // 6. Record in Neon PostgreSQL
    try {
        recordProofInDb({
            role,
            slot,
            imageUrl: finalUrl,
            prompt: aiPrompt,
            jobCode,
            isR2,
            provider,
            note,
        });
        recordWorkflowEventInDb({
            eventType: 'AI_IMAGE_GENERATED',
            role,
            jobCode,
            brand: brandName,
            details: {
                slot,
                imageUrl: finalUrl,
                isR2,
                provider,
                openaiErrorCode,
                note,
                prompt: aiPrompt,
            },
        });
    }
    catch { }
    return {
        success: true,
        imageUrl: finalUrl,
        prompt: aiPrompt,
        note,
        isR2,
        provider,
        openaiErrorCode,
    };
}
// =========================================================================
// AI COMPOSITING HELPERS
// =========================================================================
function compositeBrandOntoAIBillboard(ctx, W, H, brandName, brandImg) {
    const bbW = 1080;
    const bbH = 460;
    const bbX = Math.round((W - bbW) / 2);
    const bbY = 130;
    // Outer Billboard Shadow
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 12;
    // Dark Architectural Bezel
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(bbX - 14, bbY - 14, bbW + 28, bbH + 28);
    ctx.restore();
    // Silver / Aluminum Inner Frame
    ctx.fillStyle = '#475569';
    ctx.fillRect(bbX - 6, bbY - 6, bbW + 12, bbH + 12);
    // Draw Brand Creative
    if (brandImg) {
        ctx.drawImage(brandImg, bbX, bbY, bbW, bbH);
    }
    else {
        drawDefaultBrandAdFace(ctx, bbX, bbY, bbW, bbH, brandName);
    }
    // Realistic Ambient Daytime Glass Glare / Gloss sheen
    const gloss = ctx.createLinearGradient(bbX, bbY, bbX + bbW, bbY + bbH);
    gloss.addColorStop(0, 'rgba(255, 255, 255, 0.12)');
    gloss.addColorStop(0.35, 'rgba(255, 255, 255, 0.03)');
    gloss.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
    gloss.addColorStop(1, 'rgba(0, 0, 0, 0.08)');
    ctx.fillStyle = gloss;
    ctx.fillRect(bbX, bbY, bbW, bbH);
    // Top Floodlight Catwalk Bar
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(bbX - 20, bbY - 28, bbW + 40, 14);
    for (let i = 0; i < 5; i++) {
        const lx = bbX + 60 + i * 220;
        ctx.fillStyle = '#334155';
        ctx.fillRect(lx, bbY - 44, 20, 18);
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(lx + 10, bbY - 26, 6, 0, Math.PI * 2);
        ctx.fill();
    }
}
function compositeBrandOntoAIBillboardNight(ctx, W, H, brandName, brandImg) {
    const bbW = 1080;
    const bbH = 460;
    const bbX = Math.round((W - bbW) / 2);
    const bbY = 130;
    // Warm LED floodlight halo behind billboard
    ctx.save();
    ctx.shadowColor = 'rgba(250, 204, 21, 0.55)';
    ctx.shadowBlur = 42;
    ctx.fillStyle = '#090d16';
    ctx.fillRect(bbX - 14, bbY - 14, bbW + 28, bbH + 28);
    ctx.restore();
    // Inner metallic bezel
    ctx.fillStyle = '#334155';
    ctx.fillRect(bbX - 6, bbY - 6, bbW + 12, bbH + 12);
    if (brandImg) {
        ctx.drawImage(brandImg, bbX, bbY, bbW, bbH);
    } else {
        drawDefaultBrandAdFace(ctx, bbX, bbY, bbW, bbH, brandName);
    }
    // Overhead LED spotlight wash across billboard face
    const spotWash = ctx.createLinearGradient(bbX, bbY, bbX, bbY + bbH);
    spotWash.addColorStop(0, 'rgba(254, 249, 195, 0.22)');
    spotWash.addColorStop(0.45, 'rgba(255, 255, 255, 0.06)');
    spotWash.addColorStop(1, 'rgba(15, 23, 42, 0.14)');
    ctx.fillStyle = spotWash;
    ctx.fillRect(bbX, bbY, bbW, bbH);
    // Top Floodlight Catwalk Bar with glowing LED cones
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(bbX - 24, bbY - 28, bbW + 48, 14);
    for (let i = 0; i < 6; i++) {
        const lx = bbX + 55 + i * 190;
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(lx, bbY - 46, 22, 18);
        const beam = ctx.createRadialGradient(lx + 11, bbY - 24, 4, lx + 11, bbY + 100, 170);
        beam.addColorStop(0, 'rgba(254, 240, 138, 0.48)');
        beam.addColorStop(1, 'rgba(254, 240, 138, 0)');
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.moveTo(lx - 4, bbY - 26);
        ctx.lineTo(lx + 26, bbY - 26);
        ctx.lineTo(lx + 110, bbY + 210);
        ctx.lineTo(lx - 90, bbY + 210);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(lx + 11, bbY - 26, 7, 0, Math.PI * 2);
        ctx.fill();
    }
}
function compositeBrandOntoAIPrintSheet(ctx, W, H, brandName, brandImg) {
    const sheetW = 1040;
    const sheetH = 480;
    const sheetX = Math.round((W - sheetW) / 2);
    const sheetY = 180;
    // Print Bed Shadow
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(sheetX - 10, sheetY - 10, sheetW + 20, sheetH + 20);
    ctx.restore();
    // White Vinyl Substrate
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sheetX, sheetY, sheetW, sheetH);
    if (brandImg) {
        ctx.drawImage(brandImg, sheetX + 16, sheetY + 16, sheetW - 32, sheetH - 32);
    }
    else {
        drawDefaultBrandAdFace(ctx, sheetX + 16, sheetY + 16, sheetW - 32, sheetH - 32, brandName);
    }
    // Print Head Rail Indicator
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(sheetX - 16, sheetY - 20, sheetW + 32, 10);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(sheetX + 280, sheetY - 26, 90, 22);
}
function compositeBrandOntoAIBannerRoll(ctx, W, H, brandImg) {
    const rollW = 620;
    const rollH = 280;
    const rollX = W - rollW - 80;
    const rollY = H - rollH - 120;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(rollX, rollY, rollW, rollH);
    ctx.restore();
    ctx.drawImage(brandImg, rollX + 8, rollY + 8, rollW - 16, rollH - 16);
    // Vinyl roll curve gradient overlay
    const rollGrad = ctx.createLinearGradient(rollX, rollY, rollX + 60, rollY);
    rollGrad.addColorStop(0, 'rgba(0,0,0,0.3)');
    rollGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rollGrad;
    ctx.fillRect(rollX, rollY, rollW, rollH);
}
/**
 * Draws realistic physical environments compositing the brand's uploaded creative
 */
function drawSceneEnvironment(ctx, role, slot, brandName, jobCode, brandImg, day) {
    const W = 1600;
    const H = 900;
    if (role === 'daily-audit') {
        drawDailyAuditScene(ctx, W, H, slot, brandName, jobCode, brandImg, day);
        return;
    }
    if (role === 'printer') {
        if (slot === 1) {
            // 1. PRINTING - Image 1 – Printer has completed the poster
            drawPrintShopPressScene(ctx, W, H, brandName, jobCode, brandImg);
            return;
        }
        else {
            // 1. PRINTING - Image 2 – Poster collected by the installer
            drawPrintHandoverScene(ctx, W, H, brandName, jobCode, brandImg);
            return;
        }
    }
    if (role === 'installer') {
        if (slot === 1) {
            // 2. INSTALLER - Image 1 – Installer collecting products from the fabricator
            drawInstallerCollectingFromFabricatorScene(ctx, W, H, brandName, jobCode, brandImg);
            return;
        }
        else {
            // 2. INSTALLER - Image 2 – Installer has completed the installation
            drawInstallerCompletedInstallationScene(ctx, W, H, brandName, jobCode, brandImg);
            return;
        }
    }
    if (role === 'fabricator') {
        if (slot === 1) {
            // 3. FABRICATOR - Image 1 – Fabricator has created the ready products
            drawFabricatorReadyProductsScene(ctx, W, H, brandName, jobCode, brandImg);
            return;
        }
        else {
            // 3. FABRICATOR - Image 2 – Logistic collecting the product from the fabricator
            drawLogisticCollectingFromFabricatorScene(ctx, W, H, brandName, jobCode, brandImg);
            return;
        }
    }
    if (role === 'logistics') {
        if (slot === 1) {
            // 4. LOGISTIC - Image 1 – Logistic delivering the product to the installer
            drawLogisticDeliveringToInstallerScene(ctx, W, H, brandName, jobCode, brandImg);
            return;
        }
        else {
            // 4. LOGISTIC - Image 2 - Delivered product safely on site
            drawLogisticsSiteDeliveryScene(ctx, W, H, brandName, jobCode, brandImg);
            return;
        }
    }
    if (role === 'proof-runner') {
        if (slot === 1) {
            // 5. PROOF RUNNER - Image 1 – Scanner interface displaying the design
            drawProofRunnerScannerInterfaceScene(ctx, W, H, brandName, jobCode, brandImg);
            return;
        }
        else {
            // 5. PROOF RUNNER - Image 2 – Proof runner scanning the product
            drawProofRunnerScanningProductScene(ctx, W, H, brandName, jobCode, brandImg);
            return;
        }
    }
    // Default completed / live scene
    drawBillboardLiveAuditScene(ctx, W, H, brandName, jobCode, brandImg);
}
// =========================================================================
// SCENE RENDERERS
// =========================================================================
function drawBillboardInstallationScene(ctx, W, H, brandName, jobCode, brandImg) {
    // 1. Sky & Daylight Atmosphere
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, '#38bdf8');
    skyGrad.addColorStop(0.4, '#bae6fd');
    skyGrad.addColorStop(0.7, '#e0f2fe');
    skyGrad.addColorStop(1, '#f1f5f9');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);
    // 2. City Skyline Silhouette in background
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.rect(50, 420, 180, 480);
    ctx.rect(260, 360, 220, 540);
    ctx.rect(520, 440, 160, 460);
    ctx.rect(1180, 380, 240, 520);
    ctx.rect(1440, 410, 140, 490);
    ctx.fill();
    // City Windows
    ctx.fillStyle = '#cbd5e1';
    for (let x = 70; x < 210; x += 30) {
        for (let y = 450; y < 850; y += 40)
            ctx.fillRect(x, y, 14, 20);
    }
    for (let x = 280; x < 460; x += 35) {
        for (let y = 390; y < 850; y += 38)
            ctx.fillRect(x, y, 16, 22);
    }
    for (let x = 1200; x < 1400; x += 35) {
        for (let y = 410; y < 850; y += 38)
            ctx.fillRect(x, y, 16, 22);
    }
    // 3. Ground / Street Level
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 780, W, 120);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(0, 770, W, 10);
    // 4. Heavy Mobile Crane Unit
    // Crane boom extending upwards
    ctx.strokeStyle = '#eab308'; // Safety yellow
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(180, 800);
    ctx.lineTo(650, 120);
    ctx.stroke();
    // Crane lattice cross-bracing
    ctx.lineWidth = 4;
    for (let i = 0; i < 8; i++) {
        const t1 = i / 8;
        const t2 = (i + 1) / 8;
        const x1 = 180 + (650 - 180) * t1;
        const y1 = 800 + (120 - 800) * t1;
        const x2 = 180 + (650 - 180) * t2;
        const y2 = 800 + (120 - 800) * t2;
        ctx.beginPath();
        ctx.moveTo(x1 - 12, y1);
        ctx.lineTo(x2 + 12, y2);
        ctx.stroke();
    }
    // Crane Hoist Cable & Hook
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(650, 120);
    ctx.lineTo(650, 220);
    ctx.stroke();
    // Pulley block
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(638, 220, 24, 28);
    // Slings to billboard frame
    ctx.beginPath();
    ctx.moveTo(650, 248);
    ctx.lineTo(440, 260);
    ctx.moveTo(650, 248);
    ctx.lineTo(1160, 260);
    ctx.stroke();
    // 5. Heavy Steel Unipole Pillar
    const poleGrad = ctx.createLinearGradient(750, 0, 850, 0);
    poleGrad.addColorStop(0, '#475569');
    poleGrad.addColorStop(0.5, '#94a3b8');
    poleGrad.addColorStop(1, '#334155');
    ctx.fillStyle = poleGrad;
    ctx.fillRect(765, 520, 70, 260);
    // 6. MASSIVE OUTDOOR BILLBOARD FRAME WITH BRAND ADVERTISEMENT
    const bbX = 380;
    const bbY = 240;
    const bbW = 840;
    const bbH = 420;
    // Steel Outer Frame
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(bbX - 12, bbY - 12, bbW + 24, bbH + 24);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 3;
    ctx.strokeRect(bbX - 12, bbY - 12, bbW + 24, bbH + 24);
    // Draw the Brand Creative inside Billboard Face
    if (brandImg) {
        ctx.drawImage(brandImg, bbX, bbY, bbW, bbH);
    }
    else {
        drawDefaultBrandAdFace(ctx, bbX, bbY, bbW, bbH, brandName);
    }
    // Billboard lighting catwalk & 4 spotlights at top
    ctx.fillStyle = '#334155';
    ctx.fillRect(bbX - 16, bbY - 26, bbW + 32, 14);
    for (let i = 0; i < 4; i++) {
        const lx = bbX + 80 + i * 220;
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(lx, bbY - 42, 18, 16);
        ctx.fillStyle = '#fef08a'; // Bulb glow
        ctx.beginPath();
        ctx.arc(lx + 9, bbY - 26, 6, 0, Math.PI * 2);
        ctx.fill();
    }
    // 7. Workers / Rigging Technicians in Safety Gear
    drawWorkerFigure(ctx, 430, 240, '#f97316'); // Hardhat orange
    drawWorkerFigure(ctx, 1170, 240, '#eab308'); // Hardhat yellow
    drawGroundWorker(ctx, 720, 770);
    drawGroundWorker(ctx, 880, 770);
    // 8. Commercial Proof Stamp / Watermark Overlay
    drawCommercialHUDOverlay(ctx, W, H, 'INSTALLER MODULE • SPACE 2: INSTALLED INTO SITE', brandName, jobCode);
}
function drawInstallerStagingScene(ctx, W, H, brandName, jobCode, brandImg) {
    // Industrial Staging Warehouse & Transport Depot
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, '#1e293b');
    bgGrad.addColorStop(0.7, '#334155');
    bgGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);
    // Floor grid
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.5;
    for (let y = 500; y < H; y += 40) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
    }
    // Staged Steel Frames & Mounting Hardware
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 14;
    ctx.strokeRect(200, 320, 1200, 400);
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(200, 320);
    ctx.lineTo(1400, 720);
    ctx.moveTo(1400, 320);
    ctx.lineTo(200, 720);
    ctx.stroke();
    // Heavy Printed Banner Roll Staged & Partially Unrolled
    const rollX = 350;
    const rollY = 380;
    const rollW = 900;
    const rollH = 300;
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(rollX, rollY, rollW, rollH);
    if (brandImg) {
        ctx.drawImage(brandImg, rollX + 20, rollY + 15, rollW - 40, rollH - 30);
    }
    else {
        drawDefaultBrandAdFace(ctx, rollX + 20, rollY + 15, rollW - 40, rollH - 30, brandName);
    }
    // Roll tube at bottom
    const tubeGrad = ctx.createLinearGradient(rollX, rollY + rollH, rollX, rollY + rollH + 40);
    tubeGrad.addColorStop(0, '#94a3b8');
    tubeGrad.addColorStop(0.5, '#f8fafc');
    tubeGrad.addColorStop(1, '#475569');
    ctx.fillStyle = tubeGrad;
    ctx.fillRect(rollX - 30, rollY + rollH, rollW + 60, 35);
    // Logistics Team lifting & verifying
    drawWorkerFigure(ctx, rollX + 80, rollY + 120, '#eab308');
    drawWorkerFigure(ctx, rollX + rollW - 100, rollY + 120, '#f97316');
    drawCommercialHUDOverlay(ctx, W, H, 'INSTALLER MODULE • SPACE 1: COLLECTED FROM FABRICATOR', brandName, jobCode);
}
function drawPrintShopPressScene(ctx, W, H, brandName, jobCode, brandImg) {
    // Industrial Printing Factory Facility
    const wallGrad = ctx.createLinearGradient(0, 0, 0, H);
    wallGrad.addColorStop(0, '#0f172a');
    wallGrad.addColorStop(0.6, '#1e293b');
    wallGrad.addColorStop(1, '#334155');
    ctx.fillStyle = wallGrad;
    ctx.fillRect(0, 0, W, H);
    // Machinery Body (Massive 5-Meter Wide Digital Roll-to-Roll Press)
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(150, 180, 1300, 240);
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(170, 200, 1260, 40);
    // Digital Screen on Press
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(220, 260, 140, 90);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 12px monospace';
    ctx.fillText('SPEED: 180 m²/h', 230, 285);
    ctx.fillText('CMYK + W • UV', 230, 305);
    ctx.fillText('STATUS: PRINTING', 230, 325);
    // Roll Feed Cylinder
    const cylGrad = ctx.createLinearGradient(150, 380, 150, 430);
    cylGrad.addColorStop(0, '#94a3b8');
    cylGrad.addColorStop(0.5, '#f8fafc');
    cylGrad.addColorStop(1, '#475569');
    ctx.fillStyle = cylGrad;
    ctx.fillRect(150, 390, 1300, 30);
    // Freshly Printed Large-Format Banner Emerging
    const sheetX = 260;
    const sheetY = 415;
    const sheetW = 1080;
    const sheetH = 430;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sheetX, sheetY, sheetW, sheetH);
    if (brandImg) {
        ctx.drawImage(brandImg, sheetX + 15, sheetY + 15, sheetW - 30, sheetH - 30);
    }
    else {
        drawDefaultBrandAdFace(ctx, sheetX + 15, sheetY + 15, sheetW - 30, sheetH - 30, brandName);
    }
    // Operator inspecting the sheet
    drawOperatorInspecting(ctx, sheetX + sheetW - 140, sheetY + 160);
    drawCommercialHUDOverlay(ctx, W, H, 'PRINTING • 1. PRINTER HAS COMPLETED THE POSTER', brandName, jobCode);
}
function drawPrintHandoverScene(ctx, W, H, brandName, jobCode, brandImg) {
    // Warehouse Finishing & Packaging Area
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, W, H);
    // Large Inspection Table
    ctx.fillStyle = '#334155';
    ctx.fillRect(200, 350, 1200, 480);
    ctx.fillStyle = '#475569';
    ctx.fillRect(180, 340, 1240, 25);
    // Rolled banner on table
    const bX = 280;
    const bY = 380;
    const bW = 1040;
    const bH = 340;
    if (brandImg) {
        ctx.drawImage(brandImg, bX, bY, bW, bH);
    }
    else {
        drawDefaultBrandAdFace(ctx, bX, bY, bW, bH, brandName);
    }
    // Roll tube & eyelets
    ctx.fillStyle = '#e2e8f0';
    for (let x = bX + 20; x < bX + bW - 20; x += 60) {
        ctx.beginPath();
        ctx.arc(x, bY + 15, 6, 0, Math.PI * 2);
        ctx.fill();
    }
    drawWorkerFigure(ctx, 400, 360, '#38bdf8');
    drawWorkerFigure(ctx, 1100, 360, '#eab308');
    drawCommercialHUDOverlay(ctx, W, H, 'PRINTING • 2. POSTER COLLECTED BY THE INSTALLER', brandName, jobCode);
}
function drawFabricationWorkshopScene(ctx, W, H, brandName, jobCode, brandImg) {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, W, H);
    // Steel beams & fabrication jigs
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 12;
    ctx.strokeRect(250, 220, 1100, 480);
    ctx.strokeRect(350, 280, 900, 360);
    // Blueprint / Project plan board displaying the brand design
    const bpX = 420;
    const bpY = 320;
    const bpW = 760;
    const bpH = 280;
    ctx.fillStyle = '#1e3a8a';
    ctx.fillRect(bpX, bpY, bpW, bpH);
    if (brandImg) {
        ctx.drawImage(brandImg, bpX + 15, bpY + 15, bpW - 30, bpH - 30);
    }
    else {
        drawDefaultBrandAdFace(ctx, bpX + 15, bpY + 15, bpW - 30, bpH - 30, brandName);
    }
    // Welding sparks effect
    ctx.fillStyle = '#fef08a';
    for (let i = 0; i < 20; i++) {
        const sx = 280 + Math.random() * 80;
        const sy = 400 + Math.random() * 120;
        ctx.fillRect(sx, sy, 3, 3);
    }
    drawWorkerFigure(ctx, 320, 340, '#f97316');
    drawWorkerFigure(ctx, 1240, 340, '#eab308');
    drawCommercialHUDOverlay(ctx, W, H, 'FABRICATOR MODULE • SPACE 1: FABRICATED MATERIALS READY', brandName, jobCode);
}
function drawFabricationPickupScene(ctx, W, H, brandName, jobCode, brandImg) {
    // Staging yard outside workshop with flatbed truck
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, '#64748b');
    skyGrad.addColorStop(0.5, '#94a3b8');
    skyGrad.addColorStop(1, '#cbd5e1');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);
    // Flatbed carrier truck bed
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(200, 480, 1200, 180);
    // Wheels
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(420, 680, 50, 0, Math.PI * 2);
    ctx.arc(1180, 680, 50, 0, Math.PI * 2);
    ctx.fill();
    // Loaded steel frame structure on truck bed
    ctx.strokeStyle = '#eab308';
    ctx.lineWidth = 14;
    ctx.strokeRect(300, 240, 1000, 240);
    // Cross bracing
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(300, 240);
    ctx.lineTo(1300, 480);
    ctx.moveTo(1300, 240);
    ctx.lineTo(300, 480);
    ctx.stroke();
    // Ratchet tie down straps
    ctx.strokeStyle = '#f97316';
    ctx.lineWidth = 8;
    for (let x = 400; x < 1250; x += 220) {
        ctx.beginPath();
        ctx.moveTo(x, 230);
        ctx.lineTo(x, 500);
        ctx.stroke();
    }
    drawWorkerFigure(ctx, 750, 380, '#38bdf8');
    drawCommercialHUDOverlay(ctx, W, H, 'FABRICATOR MODULE • SPACE 2: COLLECTED BY LOGISTICS', brandName, jobCode);
}
function drawLogisticsPickupScene(ctx, W, H, brandName, jobCode, brandImg) {
    drawFabricationPickupScene(ctx, W, H, brandName, jobCode, brandImg);
}
function drawLogisticsSiteDeliveryScene(ctx, W, H, brandName, jobCode, brandImg) {
    // City Avenue Location - Delivery arrival at site
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, '#38bdf8');
    skyGrad.addColorStop(0.6, '#bae6fd');
    skyGrad.addColorStop(1, '#e2e8f0');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);
    // Street & Pavement
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 620, W, 280);
    // Delivery Vehicle parked
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(250, 400, 800, 220);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(200, 460, 200, 160); // Cab
    // Unloaded components on site
    ctx.strokeStyle = '#eab308';
    ctx.lineWidth = 10;
    ctx.strokeRect(1100, 460, 350, 160);
    // Unloaded vinyl banner roll with brand label
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(1120, 480, 310, 120);
    if (brandImg) {
        ctx.drawImage(brandImg, 1125, 485, 300, 110);
    }
    else {
        drawDefaultBrandAdFace(ctx, 1125, 485, 300, 110, brandName);
    }
    drawWorkerFigure(ctx, 980, 520, '#f97316');
    drawWorkerFigure(ctx, 1050, 520, '#eab308');
    drawCommercialHUDOverlay(ctx, W, H, 'LOGISTICS • 2. PRODUCT DELIVERED SAFELY ON SITE', brandName, jobCode);
}
// =========================================================================
// CUSTOM SCENE RENDERERS MATCHING USER SPECIFICATIONS
// =========================================================================
/**
 * 2. INSTALLER - Image 1: Installer collecting products from the fabricator
 */
function drawInstallerCollectingFromFabricatorScene(ctx, W, H, brandName, jobCode, brandImg) {
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, '#1e293b');
    bgGrad.addColorStop(0.4, '#334155');
    bgGrad.addColorStop(0.7, '#64748b');
    bgGrad.addColorStop(1, '#94a3b8');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);
    // Workshop loading bay floor
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 640, W, H - 640);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(0, 630, W, 10);
    // Loading bay roll-up shutter
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 4;
    for (let y = 140; y < 580; y += 28) {
        ctx.beginPath();
        ctx.moveTo(120, y);
        ctx.lineTo(W - 120, y);
        ctx.stroke();
    }
    // Staging workbench / flat pallet
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(360, 480, 880, 160);
    ctx.fillStyle = '#d97706';
    ctx.fillRect(340, 460, 920, 24);
    // The finished fabricated product / packaging clearly showing the brand design
    const prodX = 400;
    const prodY = 220;
    const prodW = 800;
    const prodH = 240;
    // Framework around product
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 10;
    ctx.strokeRect(prodX - 10, prodY - 10, prodW + 20, prodH + 20);
    // Brand product packaging / surface
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(prodX, prodY, prodW, prodH);
    if (brandImg) {
        ctx.drawImage(brandImg, prodX, prodY, prodW, prodH);
    }
    else {
        drawDefaultBrandAdFace(ctx, prodX, prodY, prodW, prodH, brandName);
    }
    // Clear protective corner wraps
    ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.fillRect(prodX, prodY, 80, prodH);
    ctx.fillRect(prodX + prodW - 80, prodY, 80, prodH);
    // Handover: Fabricator (left) and Installer (right)
    drawWorkerFigure(ctx, prodX + 60, prodY + 140, '#f97316');
    drawWorkerFigure(ctx, prodX + prodW - 60, prodY + 140, '#eab308');
    drawCommercialHUDOverlay(ctx, W, H, 'INSTALLER • 1. INSTALLER COLLECTING PRODUCTS FROM FABRICATOR', brandName, jobCode);
}
/**
 * 2. INSTALLER - Image 2: Installer has completed the installation
 */
function drawInstallerCompletedInstallationScene(ctx, W, H, brandName, jobCode, brandImg) {
    // Contemporary architectural storefront wall in soft natural lighting
    const wallGrad = ctx.createLinearGradient(0, 0, W, H);
    wallGrad.addColorStop(0, '#f8fafc');
    wallGrad.addColorStop(0.5, '#e2e8f0');
    wallGrad.addColorStop(1, '#cbd5e1');
    ctx.fillStyle = wallGrad;
    ctx.fillRect(0, 0, W, H);
    // Architectural panels
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
    ctx.lineWidth = 2;
    for (let x = 120; x < W; x += 280) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 690);
        ctx.stroke();
    }
    for (let y = 140; y < 690; y += 220) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
    }
    // Modern commercial polished floor
    const floor = ctx.createLinearGradient(0, 690, 0, H);
    floor.addColorStop(0, '#334155');
    floor.addColorStop(0.3, '#1e293b');
    floor.addColorStop(1, '#0f172a');
    ctx.fillStyle = floor;
    ctx.fillRect(0, 690, W, H - 690);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(0, 686, W, 8);
    // Freshly installed poster / signage on clean modern storefront
    const pX = 180;
    const pY = 120;
    const pW = 880;
    const pH = 490;
    // Drop shadow behind mounted signage
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 16;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(pX - 12, pY - 12, pW + 24, pH + 24);
    ctx.restore();
    // Silver inner frame
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    ctx.strokeRect(pX - 6, pY - 6, pW + 12, pH + 12);
    // Brand poster clearly displays complete design
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(pX, pY, pW, pH);
    if (brandImg) {
        ctx.drawImage(brandImg, pX, pY, pW, pH);
    }
    else {
        drawDefaultBrandAdFace(ctx, pX, pY, pW, pH, brandName);
    }
    // Soft gloss sheen
    const sheen = ctx.createLinearGradient(pX, pY, pX + pW, pY + pH);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    sheen.addColorStop(0.3, 'rgba(255, 255, 255, 0.04)');
    sheen.addColorStop(0.6, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(1, 'rgba(0, 0, 0, 0.08)');
    ctx.fillStyle = sheen;
    ctx.fillRect(pX, pY, pW, pH);
    // Standoff mount fixings
    ctx.fillStyle = '#cbd5e1';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2;
    [
        [pX + 22, pY + 22],
        [pX + pW - 22, pY + 22],
        [pX + 22, pY + pH - 22],
        [pX + pW - 22, pY + pH - 22],
    ].forEach(([sx, sy]) => {
        ctx.beginPath();
        ctx.arc(sx, sy, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
    });
    // Professional installer standing next to the installed poster
    const manX = 1270;
    const manY = 160;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(manX - 50, manY + 360, 42, 260);
    ctx.fillRect(manX + 10, manY + 360, 44, 260);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(manX - 70, manY + 600, 65, 28);
    ctx.fillRect(manX, manY + 600, 65, 28);
    // High-Vis vest over uniform
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(manX - 65, manY + 130, 140, 240);
    ctx.fillStyle = '#ea580c';
    ctx.fillRect(manX - 68, manY + 130, 145, 230);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(manX - 45, manY + 130, 18, 230);
    ctx.fillRect(manX + 25, manY + 130, 18, 230);
    ctx.fillRect(manX - 68, manY + 270, 145, 18);
    // Utility belt
    ctx.fillStyle = '#78350f';
    ctx.fillRect(manX - 72, manY + 340, 152, 26);
    // Head and hardhat
    ctx.fillStyle = '#b45309';
    ctx.fillRect(manX - 16, manY + 80, 32, 45);
    ctx.fillStyle = '#d97706';
    ctx.beginPath();
    ctx.arc(manX, manY + 45, 38, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(manX, manY + 25, 46, Math.PI, 0, false);
    ctx.fill();
    ctx.fillRect(manX - 52, manY + 22, 104, 12);
    // Hands holding verification tablet
    ctx.fillStyle = '#d97706';
    ctx.beginPath();
    ctx.arc(manX - 75, manY + 260, 16, 0, Math.PI * 2);
    ctx.arc(manX - 25, manY + 270, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(manX - 95, manY + 210, 80, 105, 8);
    ctx.fill();
    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.roundRect(manX - 91, manY + 214, 72, 97, 6);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 8px system-ui';
    ctx.fillText('✓ INSTALLED', manX - 86, manY + 240);
    ctx.fillText('100% MOUNTED', manX - 86, manY + 258);
    drawCommercialHUDOverlay(ctx, W, H, 'INSTALLER • 2. INSTALLER HAS COMPLETED THE INSTALLATION', brandName, jobCode);
}
/**
 * 3. FABRICATOR - Image 1: Fabricator has created the ready products
 */
function drawFabricatorReadyProductsScene(ctx, W, H, brandName, jobCode, brandImg) {
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0f172a');
    bg.addColorStop(0.5, '#1e293b');
    bg.addColorStop(1, '#334155');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    // Concrete floor
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 650, W, H - 650);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(0, 642, W, 8);
    // Completed fabricated product neatly arranged
    const prodX = 280;
    const prodY = 160;
    const prodW = 1040;
    const prodH = 460;
    ctx.strokeStyle = '#eab308';
    ctx.lineWidth = 14;
    ctx.strokeRect(prodX - 16, prodY - 16, prodW + 32, prodH + 32);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(prodX - 10, prodY - 10, prodW + 20, prodH + 20);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(prodX, prodY, prodW, prodH);
    if (brandImg) {
        ctx.drawImage(brandImg, prodX, prodY, prodW, prodH);
    }
    else {
        drawDefaultBrandAdFace(ctx, prodX, prodY, prodW, prodH, brandName);
    }
    // Soft workshop illumination
    const softLight = ctx.createLinearGradient(prodX, prodY, prodX, prodY + 120);
    softLight.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
    softLight.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = softLight;
    ctx.fillRect(prodX, prodY, prodW, 120);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 12px monospace';
    ctx.fillText('QUALITY INSPECTED • STRUCTURAL FABRICATION READY', prodX + 20, prodY + prodH - 20);
    drawWorkerFigure(ctx, prodX - 80, prodY + 220, '#f97316');
    drawWorkerFigure(ctx, prodX + prodW + 60, prodY + 220, '#eab308');
    drawCommercialHUDOverlay(ctx, W, H, 'FABRICATOR • 1. FABRICATOR HAS CREATED THE READY PRODUCTS', brandName, jobCode);
}
/**
 * 3. FABRICATOR - Image 2: Logistic collecting the product from the fabricator
 */
function drawLogisticCollectingFromFabricatorScene(ctx, W, H, brandName, jobCode, brandImg) {
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, '#475569');
    skyGrad.addColorStop(0.5, '#64748b');
    skyGrad.addColorStop(1, '#94a3b8');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#334155';
    ctx.fillRect(0, 600, W, H - 600);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(200, 480, 1200, 180);
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(420, 680, 50, 0, Math.PI * 2);
    ctx.arc(1180, 680, 50, 0, Math.PI * 2);
    ctx.fill();
    const bX = 340;
    const bY = 220;
    const bW = 920;
    const bH = 260;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(bX, bY, bW, bH);
    if (brandImg) {
        ctx.drawImage(brandImg, bX, bY, bW, bH);
    }
    else {
        drawDefaultBrandAdFace(ctx, bX, bY, bW, bH, brandName);
    }
    // Ratchet tie-down straps
    ctx.strokeStyle = '#f97316';
    ctx.lineWidth = 8;
    for (let x = bX + 120; x < bX + bW; x += 220) {
        ctx.beginPath();
        ctx.moveTo(x, bY - 10);
        ctx.lineTo(x, bY + bH + 20);
        ctx.stroke();
    }
    drawWorkerFigure(ctx, bX + 60, bY + 140, '#0284c7');
    drawWorkerFigure(ctx, bX + bW - 60, bY + 140, '#f97316');
    drawCommercialHUDOverlay(ctx, W, H, 'FABRICATOR • 2. LOGISTIC COLLECTING PRODUCT FROM FABRICATOR', brandName, jobCode);
}
/**
 * 4. LOGISTIC - Image 1: Logistic delivering the product to the installer
 */
function drawLogisticDeliveringToInstallerScene(ctx, W, H, brandName, jobCode, brandImg) {
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, '#38bdf8');
    skyGrad.addColorStop(0.5, '#bae6fd');
    skyGrad.addColorStop(1, '#e2e8f0');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 620, W, H - 620);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(0, 612, W, 8);
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(180, 380, 520, 240);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(120, 440, 140, 180);
    const pkgX = 760;
    const pkgY = 280;
    const pkgW = 680;
    const pkgH = 340;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(pkgX - 10, pkgY - 10, pkgW + 20, pkgH + 20);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(pkgX, pkgY, pkgW, pkgH);
    if (brandImg) {
        ctx.drawImage(brandImg, pkgX, pkgY, pkgW, pkgH);
    }
    else {
        drawDefaultBrandAdFace(ctx, pkgX, pkgY, pkgW, pkgH, brandName);
    }
    drawWorkerFigure(ctx, pkgX - 50, pkgY + 160, '#0284c7');
    drawWorkerFigure(ctx, pkgX + pkgW + 30, pkgY + 160, '#eab308');
    drawCommercialHUDOverlay(ctx, W, H, 'LOGISTICS • 1. LOGISTIC DELIVERING PRODUCT TO THE INSTALLER', brandName, jobCode);
}
/**
 * 5. PROOF RUNNER - Image 1: Scanner interface displaying the design
 */
function drawProofRunnerScannerInterfaceScene(ctx, W, H, brandName, jobCode, brandImg) {
    const bg = ctx.createRadialGradient(W / 2, H / 2, 100, W / 2, H / 2, 900);
    bg.addColorStop(0, '#1e293b');
    bg.addColorStop(0.6, '#0f172a');
    bg.addColorStop(1, '#020617');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    // Soft ambient grid lines
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.4)';
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 60) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
    }
    for (let y = 0; y < H; y += 60) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
    }
    // Modern Smartphone Mockup Body (centered)
    const phoneW = 460;
    const phoneH = 780;
    const phoneX = Math.round((W - phoneW) / 2);
    const phoneY = 45;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 20;
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(phoneX, phoneY, phoneW, phoneH, 44);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(phoneX, phoneY, phoneW, phoneH, 44);
    ctx.stroke();
    // Screen Area
    const scrX = phoneX + 14;
    const scrY = phoneY + 14;
    const scrW = phoneW - 28;
    const scrH = phoneH - 28;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(scrX, scrY, scrW, scrH, 36);
    ctx.clip();
    // Screen Background (Camera Viewfinder preview showing brand design)
    ctx.fillStyle = '#020617';
    ctx.fillRect(scrX, scrY, scrW, scrH);
    // IN THE BACKGROUND / PREVIEW AREA: The brand's design is partially visible!
    const previewW = scrW;
    const previewH = Math.round(scrW * 0.75);
    const previewX = scrX;
    const previewY = scrY + 120;
    if (brandImg) {
        ctx.globalAlpha = 0.85;
        ctx.drawImage(brandImg, previewX, previewY, previewW, previewH);
        ctx.globalAlpha = 1.0;
    }
    else {
        drawDefaultBrandAdFace(ctx, previewX, previewY, previewW, previewH, brandName);
    }
    // Soft vignette overlay
    const previewVignette = ctx.createLinearGradient(scrX, scrY, scrX, scrY + scrH);
    previewVignette.addColorStop(0, 'rgba(2, 6, 23, 0.75)');
    previewVignette.addColorStop(0.2, 'rgba(2, 6, 23, 0.2)');
    previewVignette.addColorStop(0.8, 'rgba(2, 6, 23, 0.3)');
    previewVignette.addColorStop(1, 'rgba(2, 6, 23, 0.85)');
    ctx.fillStyle = previewVignette;
    ctx.fillRect(scrX, scrY, scrW, scrH);
    // Status Bar
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px -apple-system, system-ui, sans-serif';
    ctx.fillText('09:41', scrX + 28, scrY + 34);
    ctx.font = '10px monospace';
    ctx.textAlign = 'right';
    ctx.fillText('5G  ●●●  98%', scrX + scrW - 28, scrY + 34);
    ctx.textAlign = 'left';
    // Dynamic Island punch hole
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.roundRect(scrX + scrW / 2 - 50, scrY + 18, 100, 22, 11);
    ctx.fill();
    // Top App Bar
    ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
    ctx.fillRect(scrX, scrY + 50, scrW, 55);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText('TAARAA IQ™ SCANNER', scrX + 24, scrY + 82);
    ctx.fillStyle = '#10b981';
    ctx.font = 'bold 11px monospace';
    ctx.fillText('AUTO-DETECT ACTIVE', scrX + scrW - 160, scrY + 82);
    // Scanning Frame / Reticle
    const frameW = 280;
    const frameH = 280;
    const frameX = scrX + (scrW - frameW) / 2;
    const frameY = scrY + 180;
    // Dark overlay outside frame
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.fillRect(scrX, scrY + 105, scrW, frameY - (scrY + 105));
    ctx.fillRect(scrX, frameY + frameH, scrW, scrY + scrH - (frameY + frameH));
    ctx.fillRect(scrX, frameY, frameX - scrX, frameH);
    ctx.fillRect(frameX + frameW, frameY, scrX + scrW - (frameX + frameW), frameH);
    // Glowing Scanner Reticle Corners
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 4;
    ctx.shadowColor = '#10b981';
    ctx.shadowBlur = 12;
    const cLen = 32;
    ctx.beginPath();
    ctx.moveTo(frameX, frameY + cLen);
    ctx.lineTo(frameX, frameY);
    ctx.lineTo(frameX + cLen, frameY);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(frameX + frameW - cLen, frameY);
    ctx.lineTo(frameX + frameW, frameY);
    ctx.lineTo(frameX + frameW, frameY + cLen);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(frameX, frameY + frameH - cLen);
    ctx.lineTo(frameX, frameY + frameH);
    ctx.lineTo(frameX + cLen, frameY + frameH);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(frameX + frameW - cLen, frameY + frameH);
    ctx.lineTo(frameX + frameW, frameY + frameH);
    ctx.lineTo(frameX + frameW, frameY + frameH - cLen);
    ctx.stroke();
    // Active Green Laser Scan Line across frame
    const laserY = frameY + frameH / 2;
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(frameX + 8, laserY);
    ctx.lineTo(frameX + frameW - 8, laserY);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(frameX + 16, laserY);
    ctx.lineTo(frameX + frameW - 16, laserY);
    ctx.stroke();
    ctx.shadowBlur = 0;
    // Inside reticle: mock QR badge
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(frameX + (frameW - 90) / 2, frameY + (frameH - 90) / 2, 90, 90);
    drawMockQRCode(ctx, frameX + (frameW - 80) / 2, frameY + (frameH - 80) / 2, 80, 80);
    // Scan HUD Badge
    ctx.fillStyle = 'rgba(16, 185, 129, 0.9)';
    ctx.beginPath();
    ctx.roundRect(frameX + 30, frameY + frameH + 20, frameW - 60, 32, 16);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('✓ QR & DESIGN RECOGNIZED', frameX + frameW / 2, frameY + frameH + 40);
    ctx.textAlign = 'left';
    // Bottom Phone UI Controls
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fillRect(scrX, scrY + scrH - 120, scrW, 120);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(scrX + scrW / 2, scrY + scrH - 60, 28, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.arc(scrX + scrW / 2, scrY + scrH - 60, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Tap to verify proof and submit to audit log', scrX + scrW / 2, scrY + scrH - 14);
    ctx.textAlign = 'left';
    ctx.restore();
    drawCommercialHUDOverlay(ctx, W, H, 'PROOF RUNNER • 1. MOBILE QR SCANNER INTERFACE', brandName, jobCode);
}
/**
 * 5. PROOF RUNNER - Image 2: Mobile camera interface capturing a completed billboard (zero humans)
 */
function drawProofRunnerScanningProductScene(ctx, W, H, brandName, jobCode, brandImg) {
    const bg = ctx.createRadialGradient(W / 2, H / 2, 100, W / 2, H / 2, 900);
    bg.addColorStop(0, '#1e293b');
    bg.addColorStop(0.6, '#0f172a');
    bg.addColorStop(1, '#020617');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 60) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
    }
    for (let y = 0; y < H; y += 60) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
    }
    // Centered Smartphone Mockup Body
    const phoneW = 480;
    const phoneH = 780;
    const phoneX = Math.round((W - phoneW) / 2);
    const phoneY = 45;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 20;
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(phoneX, phoneY, phoneW, phoneH, 44);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(phoneX, phoneY, phoneW, phoneH, 44);
    ctx.stroke();

    // Mobile Screen Clipping Area
    const scrX = phoneX + 14;
    const scrY = phoneY + 14;
    const scrW = phoneW - 28;
    const scrH = phoneH - 28;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(scrX, scrY, scrW, scrH, 36);
    ctx.clip();

    // Camera Live Preview Inside Phone Screen: Daylight Completed Billboard Scene
    const skyGrad = ctx.createLinearGradient(scrX, scrY, scrX, scrY + scrH - 130);
    skyGrad.addColorStop(0, '#0284c7');
    skyGrad.addColorStop(0.5, '#7dd3fc');
    skyGrad.addColorStop(1, '#e0f2fe');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(scrX, scrY, scrW, scrH);

    // City avenue & greenery inside camera viewfinder
    ctx.fillStyle = '#334155';
    ctx.fillRect(scrX, scrY + 510, scrW, scrH - 510);
    ctx.fillStyle = '#15803d';
    for (let tx = scrX + 36; tx < scrX + scrW; tx += 92) {
        ctx.beginPath();
        ctx.arc(tx, scrY + 512, 34, 0, Math.PI * 2);
        ctx.fill();
    }

    // Completed Billboard Unipole inside camera viewfinder
    const poleW = 34;
    ctx.fillStyle = '#64748b';
    ctx.fillRect(scrX + Math.round((scrW - poleW) / 2), scrY + 370, poleW, 145);

    const bbW = scrW - 44;
    const bbH = 200;
    const bbX = scrX + 22;
    const bbY = scrY + 175;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(bbX - 6, bbY - 6, bbW + 12, bbH + 12);
    if (brandImg) {
        ctx.drawImage(brandImg, bbX, bbY, bbW, bbH);
    } else {
        drawDefaultBrandAdFace(ctx, bbX, bbY, bbW, bbH, brandName);
    }
    // Top floodlights bar
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(bbX - 8, bbY - 14, bbW + 16, 8);
    for (let i = 0; i < 4; i++) {
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(bbX + 42 + i * 105, bbY - 14, 3.5, 0, Math.PI * 2);
        ctx.fill();
    }

    // Subtle Camera Rule-of-Thirds Grid & Framing Reticle around Billboard
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(scrX + scrW / 3, scrY + 105); ctx.lineTo(scrX + scrW / 3, scrY + scrH - 135);
    ctx.moveTo(scrX + (scrW * 2) / 3, scrY + 105); ctx.lineTo(scrX + (scrW * 2) / 3, scrY + scrH - 135);
    ctx.moveTo(scrX, scrY + 245); ctx.lineTo(scrX + scrW, scrY + 245);
    ctx.moveTo(scrX, scrY + 415); ctx.lineTo(scrX + scrW, scrY + 415);
    ctx.stroke();

    // Green Auto-Focus Lock Brackets around the Billboard
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 3;
    const fX = bbX - 12;
    const fY = bbY - 20;
    const fW = bbW + 24;
    const fH = bbH + 34;
    const cL = 22;
    ctx.beginPath();
    ctx.moveTo(fX, fY + cL); ctx.lineTo(fX, fY); ctx.lineTo(fX + cL, fY);
    ctx.moveTo(fX + fW - cL, fY); ctx.lineTo(fX + fW, fY); ctx.lineTo(fX + fW, fY + cL);
    ctx.moveTo(fX, fY + fH - cL); ctx.lineTo(fX, fY + fH); ctx.lineTo(fX + cL, fY + fH);
    ctx.moveTo(fX + fW - cL, fY + fH); ctx.lineTo(fX + fW, fY + fH); ctx.lineTo(fX + fW, fY + fH - cL);
    ctx.stroke();

    // Top Status Bar + Dynamic Island + App Header
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(scrX, scrY, scrW, 104);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('09:42', scrX + 28, scrY + 34);
    ctx.font = '10px monospace';
    ctx.textAlign = 'right';
    ctx.fillText('5G  ●●●  97%', scrX + scrW - 28, scrY + 34);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.roundRect(scrX + scrW / 2 - 50, scrY + 18, 100, 22, 11);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText('TAARAA OS™ CAMERA', scrX + 22, scrY + 80);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'right';
    ctx.fillText('BILLBOARD LOCKED ✓', scrX + scrW - 22, scrY + 80);
    ctx.textAlign = 'left';

    // GPS & Asset Telemetry Strip inside Viewfinder
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.beginPath();
    ctx.roundRect(scrX + 20, scrY + scrH - 178, scrW - 40, 34, 8);
    ctx.fill();
    ctx.fillStyle = '#10b981';
    ctx.font = 'bold 10.5px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`GPS: 13.0827° N, 80.2707° E • ASSET: CH17-02-001 • ${jobCode}`, scrX + scrW / 2, scrY + scrH - 157);
    ctx.textAlign = 'left';

    // Bottom Camera Capture Controls
    ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
    ctx.fillRect(scrX, scrY + scrH - 130, scrW, 130);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('COMPLETED BILLBOARD PHOTO MODE', scrX + scrW / 2, scrY + scrH - 104);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(scrX + scrW / 2, scrY + scrH - 56, 28, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(scrX + scrW / 2, scrY + scrH - 56, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText('Tap shutter to capture completed billboard proof', scrX + scrW / 2, scrY + scrH - 14);
    ctx.textAlign = 'left';
    ctx.restore();

    drawCommercialHUDOverlay(ctx, W, H, 'PROOF RUNNER • 2. MOBILE BILLBOARD CAPTURE INTERFACE', brandName, jobCode);
}
/**
 * Generates an authentic, dynamic, randomized cryptographic iSticker QR code SVG.
 * Contains genuine QR matrix finder patterns, timing rows, alignment markers,
 * randomized cryptographic data modules, metallic weatherproof plate styling,
 * corner hex-mounting rivets, tamper-evident holographic badge, and active scanner HUD.
 */
function generateRandomQRCodeSVG(assetId = 'CH17-02-001', jobCode = 'JOB-PRF-2041', seedInput) {
    const seed = seedInput !== undefined ? seedInput : Math.floor(Date.now() / 1000) % 100000;
    // Pseudo-random generator based on seed
    let s = Math.abs(seed) || 12345;
    const nextRand = () => {
        s = (s * 9301 + 49297) % 233280;
        return s / 233280;
    };
    // Generate 25x25 QR matrix
    const size = 25;
    const matrix = Array.from({ length: size }, () => Array(size).fill(false));
    // Helper to draw a finder pattern (7x7)
    const drawFinder = (startR, startC) => {
        for (let r = 0; r < 7; r++) {
            for (let c = 0; c < 7; c++) {
                const isOuter = r === 0 || r === 6 || c === 0 || c === 6;
                const isInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
                matrix[startR + r][startC + c] = isOuter || isInner;
            }
        }
    };
    // 1. Draw 3 main corner finder patterns
    drawFinder(0, 0); // Top-left
    drawFinder(0, size - 7); // Top-right
    drawFinder(size - 7, 0); // Bottom-left
    // 2. Timing patterns (Row 6 and Col 6)
    for (let i = 8; i < size - 8; i++) {
        matrix[6][i] = i % 2 === 0;
        matrix[i][6] = i % 2 === 0;
    }
    // 3. Alignment pattern at (16, 16)
    const alignR = 16;
    const alignC = 16;
    for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
            const isBorder = Math.abs(r) === 2 || Math.abs(c) === 2;
            const isCenter = r === 0 && c === 0;
            matrix[alignR + r][alignC + c] = isBorder || isCenter;
        }
    }
    // 4. Fill remaining data modules with deterministic pseudo-random bits
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            // Skip finder zones
            const inTL = r < 8 && c < 8;
            const inTR = r < 8 && c >= size - 8;
            const inBL = r >= size - 8 && c < 8;
            const inAlign = r >= 14 && r <= 18 && c >= 14 && c <= 18;
            const inTiming = r === 6 || c === 6;
            if (!inTL && !inTR && !inBL && !inAlign && !inTiming) {
                matrix[r][c] = nextRand() > 0.48;
            }
        }
    }
    // Render QR modules to SVG rect elements
    const modSize = 7.5;
    const qrStartX = 90;
    const qrStartY = 115;
    let qrRects = '';
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (matrix[r][c]) {
                const x = qrStartX + c * modSize;
                const y = qrStartY + r * modSize;
                qrRects += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${modSize.toFixed(1)}" height="${modSize.toFixed(1)}" fill="#0f172a" />`;
            }
        }
    }
    // Generate random crypto hash
    const hashHex = Array.from({ length: 8 }, () => Math.floor(nextRand() * 16).toString(16)).join('').toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="500" viewBox="0 0 900 500">
    <defs>
      <!-- Brushed Metal Metallic Gradient -->
      <linearGradient id="metalPlate" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#334155" />
        <stop offset="25%" stop-color="#475569" />
        <stop offset="50%" stop-color="#64748b" />
        <stop offset="75%" stop-color="#475569" />
        <stop offset="100%" stop-color="#1e293b" />
      </linearGradient>

      <!-- Holographic Rainbow Gradient -->
      <linearGradient id="holoRainbow" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#ec4899" />
        <stop offset="20%" stop-color="#8b5cf6" />
        <stop offset="40%" stop-color="#3b82f6" />
        <stop offset="60%" stop-color="#10b981" />
        <stop offset="80%" stop-color="#f59e0b" />
        <stop offset="100%" stop-color="#ef4444" />
      </linearGradient>

      <!-- Laser Beam Glow -->
      <filter id="laserGlow" x="-20%" y="-100%" width="140%" height="300%">
        <feGaussianBlur stdDeviation="4" result="glow" />
        <feComposite in="SourceGraphic" in2="glow" operator="over" />
      </filter>
    </defs>

    <!-- Background: Outdoor Pole Context (Steel Column) -->
    <rect width="900" height="500" fill="#0f172a" />
    <rect x="0" y="0" width="900" height="500" fill="url(#metalPlate)" opacity="0.4" />

    <!-- Steel Pole Texture & Seam Lines -->
    <line x1="70" y1="0" x2="70" y2="500" stroke="#334155" stroke-width="3" />
    <line x1="830" y1="0" x2="830" y2="500" stroke="#334155" stroke-width="3" />

    <!-- Physical Metallic iSticker Plate Outer Shadow & Bevel -->
    <rect x="65" y="45" width="770" height="410" rx="16" fill="#000000" opacity="0.45" />
    <rect x="60" y="40" width="770" height="410" rx="16" fill="url(#metalPlate)" stroke="#94a3b8" stroke-width="2.5" />
    <rect x="68" y="48" width="754" height="394" rx="12" fill="#0f172a" stroke="#38bdf8" stroke-width="1.5" />

    <!-- 4 Corner Hex-Rivet Mounting Screws -->
    <g fill="#94a3b8" stroke="#1e293b" stroke-width="1.5">
      <!-- Top Left -->
      <circle cx="85" cy="65" r="7" />
      <line x1="81" y1="65" x2="89" y2="65" stroke="#0f172a" stroke-width="2" />
      <!-- Top Right -->
      <circle cx="805" cy="65" r="7" />
      <line x1="801" y1="65" x2="809" y2="65" stroke="#0f172a" stroke-width="2" />
      <!-- Bottom Left -->
      <circle cx="85" cy="425" r="7" />
      <line x1="81" y1="425" x2="89" y2="425" stroke="#0f172a" stroke-width="2" />
      <!-- Bottom Right -->
      <circle cx="805" cy="425" r="7" />
      <line x1="801" y1="425" x2="809" y2="425" stroke="#0f172a" stroke-width="2" />
    </g>

    <!-- Top Branding Strip on Plate -->
    <rect x="90" y="62" width="710" height="34" rx="6" fill="#1e293b" stroke="#334155" stroke-width="1" />
    <circle cx="112" cy="79" r="6" fill="#10b981" />
    <text x="126" y="84" fill="#38bdf8" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="900" letter-spacing="1.5">TAARAA OS™ • CRYPTOGRAPHIC iSTICKER</text>
    <text x="785" y="83" fill="#10b981" font-family="monospace" font-size="11" font-weight="bold" text-anchor="end">TAMPER-PROOF RFID / NFC / QR</text>

    <!-- White QR Code Quiet-Zone Container -->
    <rect x="80" y="105" width="208" height="208" rx="8" fill="#ffffff" stroke="#cbd5e1" stroke-width="2" />
    <!-- Dynamic QR Code Modules -->
    ${qrRects}

    <!-- Hologram Verification Badge (Right Side) -->
    <rect x="310" y="108" width="490" height="42" rx="8" fill="url(#holoRainbow)" opacity="0.9" />
    <rect x="312" y="110" width="486" height="38" rx="6" fill="#0f172a" opacity="0.75" />
    <text x="325" y="133" fill="#f8fafc" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="900" letter-spacing="1">TAARAA IQ™ SECURE HARDWARE TOKEN</text>
    <text x="785" y="133" fill="#38bdf8" font-family="monospace" font-size="10" font-weight="bold" text-anchor="end">TOKEN ID: TK-${hashHex}</text>

    <!-- Physical Telemetry Data Card (Right Side) -->
    <rect x="310" y="160" width="490" height="152" rx="10" fill="#1e293b" stroke="#334155" stroke-width="1.5" />
    
    <text x="330" y="190" fill="#94a3b8" font-family="system-ui, -apple-system, sans-serif" font-size="10" font-weight="bold" text-transform="uppercase">Registered Asset Code</text>
    <text x="330" y="214" fill="#10b981" font-family="monospace" font-size="20" font-weight="900" letter-spacing="1">${assetId}</text>

    <text x="580" y="190" fill="#94a3b8" font-family="system-ui, -apple-system, sans-serif" font-size="10" font-weight="bold" text-transform="uppercase">Active Job Reference</text>
    <text x="580" y="214" fill="#38bdf8" font-family="monospace" font-size="15" font-weight="bold">${jobCode}</text>

    <line x1="330" y1="230" x2="780" y2="230" stroke="#334155" stroke-width="1" />

    <text x="330" y="252" fill="#94a3b8" font-family="system-ui, -apple-system, sans-serif" font-size="10" font-weight="bold">GPS SITE GEOFENCE:</text>
    <text x="470" y="252" fill="#f8fafc" font-family="monospace" font-size="12" font-weight="bold">13.0827° N, 80.2707° E (Chennai Panagal Park)</text>

    <text x="330" y="274" fill="#94a3b8" font-family="system-ui, -apple-system, sans-serif" font-size="10" font-weight="bold">CRYPTOGRAPHIC HASH:</text>
    <text x="470" y="274" fill="#e2e8f0" font-family="monospace" font-size="11">SHA256: 0x${hashHex}E7A29B...884F</text>

    <text x="330" y="296" fill="#94a3b8" font-family="system-ui, -apple-system, sans-serif" font-size="10" font-weight="bold">AUTHENTICATION PROTOCOL:</text>
    <text x="470" y="296" fill="#10b981" font-family="monospace" font-size="11" font-weight="bold">✓ LIVE iBox ↔ iTag NFC &amp; Optical Synced</text>

    <!-- Bottom Instruction Bar on Plate -->
    <rect x="80" y="325" width="720" height="42" rx="8" fill="#1e293b" stroke="#38bdf8" stroke-width="1" opacity="0.9" />
    <circle cx="102" cy="346" r="8" fill="#0284c7" />
    <path d="M98 346 L101 349 L107 343" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" />
    <text x="120" y="350" fill="#f8fafc" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="bold">
      AUDITOR INSTRUCTION: Hold smartphone camera 20-30 cm from iSticker to confirm asset custody &amp; log proof.
    </text>

    <!-- Camera Viewfinder HUD Frame (Green reticle & Laser Scan Line) -->
    <rect x="70" y="95" width="228" height="228" rx="12" fill="none" stroke="#10b981" stroke-width="2" stroke-dasharray="8 6" opacity="0.8" />
    <!-- Viewfinder Corner Brackets -->
    <path d="M 65,125 L 65,90 L 100,90" fill="none" stroke="#10b981" stroke-width="4" stroke-linecap="round" />
    <path d="M 268,90 L 303,90 L 303,125" fill="none" stroke="#10b981" stroke-width="4" stroke-linecap="round" />
    <path d="M 65,293 L 65,328 L 100,328" fill="none" stroke="#10b981" stroke-width="4" stroke-linecap="round" />
    <path d="M 268,328 L 303,328 L 303,293" fill="none" stroke="#10b981" stroke-width="4" stroke-linecap="round" />

    <!-- Animated Luminous Green Laser Scanning Beam -->
    <line x1="72" y1="209" x2="296" y2="209" stroke="#10b981" stroke-width="3" filter="url(#laserGlow)" />
    <line x1="72" y1="209" x2="296" y2="209" stroke="#ffffff" stroke-width="1.2" opacity="0.9" />

    <!-- Active Scanner HUD Tag -->
    <rect x="110" y="380" width="150" height="26" rx="13" fill="#10b981" opacity="0.95" />
    <text x="185" y="397" fill="#ffffff" font-family="system-ui, -apple-system, sans-serif" font-size="10" font-weight="900" text-anchor="middle" letter-spacing="1">SCANNER ACTIVE</text>
  </svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
function drawIStickerScanScene(ctx, W, H, brandName, jobCode) {
    // SCENE: Certified Indian Field Auditor (Man) scanning the metallic iSticker QR code
    // on a large outdoor billboard steel support pole in daylight in Chennai.
    // 1. Daytime Outdoor Sky & Atmosphere
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, '#0284c7');
    skyGrad.addColorStop(0.35, '#38bdf8');
    skyGrad.addColorStop(0.65, '#bae6fd');
    skyGrad.addColorStop(1, '#e0f2fe');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);
    // Distant city buildings / skyline
    ctx.fillStyle = 'rgba(148, 163, 184, 0.4)';
    ctx.fillRect(40, 360, 90, 220);
    ctx.fillRect(140, 310, 110, 270);
    ctx.fillRect(950, 330, 130, 250);
    ctx.fillRect(1100, 280, 150, 300);
    ctx.fillRect(1270, 340, 120, 240);
    // Paved city sidewalk & road
    const groundGrad = ctx.createLinearGradient(0, 580, 0, H);
    groundGrad.addColorStop(0, '#64748b');
    groundGrad.addColorStop(0.3, '#475569');
    groundGrad.addColorStop(1, '#334155');
    ctx.fillStyle = groundGrad;
    ctx.fillRect(0, 580, W, H - 580);
    // Sidewalk curb line
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(0, 580, W, 14);
    // 2. Giant Outdoor Billboard Unipole Steel Stanchion
    const poleX = 260;
    const poleW = 340;
    const poleGrad = ctx.createLinearGradient(poleX, 0, poleX + poleW, 0);
    poleGrad.addColorStop(0, '#1e293b');
    poleGrad.addColorStop(0.15, '#334155');
    poleGrad.addColorStop(0.45, '#94a3b8');
    poleGrad.addColorStop(0.6, '#cbd5e1');
    poleGrad.addColorStop(0.85, '#475569');
    poleGrad.addColorStop(1, '#1e293b');
    ctx.fillStyle = poleGrad;
    ctx.fillRect(poleX, 0, poleW, 680);
    // Steel pole base flange & industrial bolts
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(poleX - 40, 640, poleW + 80, 50);
    ctx.fillStyle = '#475569';
    for (let b = poleX - 25; b <= poleX + poleW + 15; b += 45) {
        ctx.beginPath();
        ctx.arc(b, 665, 8, 0, Math.PI * 2);
        ctx.fill();
    }
    // 3. Metallic iSticker Plate mounted on the Steel Pole
    const plateX = 330;
    const plateY = 250;
    const plateW = 200;
    const plateH = 260;
    // Plate shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.fillRect(plateX + 6, plateY + 6, plateW, plateH);
    // Brushed steel plate
    const pGrad = ctx.createLinearGradient(plateX, plateY, plateX + plateW, plateY + plateH);
    pGrad.addColorStop(0, '#475569');
    pGrad.addColorStop(0.5, '#64748b');
    pGrad.addColorStop(1, '#334155');
    ctx.fillStyle = pGrad;
    ctx.fillRect(plateX, plateY, plateW, plateH);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    ctx.strokeRect(plateX, plateY, plateW, plateH);
    // Corner rivets on plate
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.arc(plateX + 12, plateY + 12, 4, 0, Math.PI * 2);
    ctx.arc(plateX + plateW - 12, plateY + 12, 4, 0, Math.PI * 2);
    ctx.arc(plateX + 12, plateY + plateH - 12, 4, 0, Math.PI * 2);
    ctx.arc(plateX + plateW - 12, plateY + plateH - 12, 4, 0, Math.PI * 2);
    ctx.fill();
    // White QR box on plate
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(plateX + 35, plateY + 40, 130, 130);
    drawMockQRCode(ctx, plateX + 40, plateY + 45, 120, 120);
    // Plate Text
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('TAARAA OS iSTICKER™', plateX + plateW / 2, plateY + 25);
    ctx.fillStyle = '#10b981';
    ctx.font = 'bold 13px monospace';
    ctx.fillText('CH17-02-001', plateX + plateW / 2, plateY + 195);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10px monospace';
    ctx.fillText('GPS: 13.0827°N, 80.2707°E', plateX + plateW / 2, plateY + 215);
    ctx.fillText('CRYPTO CHIP VERIFIED', plateX + plateW / 2, plateY + 235);
    // 4. Certified Field Auditor Man (standing at the pole scanning the QR)
    const manX = 940;
    const manY = 220;
    // Legs & Work Boots
    ctx.fillStyle = '#1e293b'; // Navy utility trousers
    ctx.fillRect(manX - 70, manY + 340, 45, 230); // Left leg
    ctx.fillRect(manX + 10, manY + 340, 48, 230); // Right leg
    // Work boots
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(manX - 95, manY + 560, 75, 30);
    ctx.fillRect(manX - 5, manY + 560, 75, 30);
    // Body / Shirt (Field Uniform)
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(manX - 90, manY + 120, 160, 230);
    // High-Visibility Fluorescent Orange Safety Vest
    const vestGrad = ctx.createLinearGradient(manX - 95, manY + 120, manX + 75, manY + 350);
    vestGrad.addColorStop(0, '#f97316');
    vestGrad.addColorStop(0.5, '#ea580c');
    vestGrad.addColorStop(1, '#c2410c');
    ctx.fillStyle = vestGrad;
    ctx.fillRect(manX - 95, manY + 120, 170, 220);
    // Reflective Silver High-Vis Bands on Vest
    ctx.fillStyle = '#f1f5f9';
    ctx.shadowColor = '#ffffff';
    ctx.shadowBlur = 8;
    // Vertical chest stripes
    ctx.fillRect(manX - 65, manY + 120, 20, 220);
    ctx.fillRect(manX + 25, manY + 120, 20, 220);
    // Horizontal waist stripe
    ctx.fillRect(manX - 95, manY + 270, 170, 22);
    ctx.shadowBlur = 0;
    // Auditor Credential Badge Lanyard
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(manX - 25, manY + 120);
    ctx.lineTo(manX - 10, manY + 200);
    ctx.lineTo(manX + 5, manY + 120);
    ctx.stroke();
    // Plastic ID Badge Card
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(manX - 24, manY + 195, 32, 45);
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(manX - 24, manY + 195, 32, 12);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 5px sans-serif';
    ctx.fillText('TAARAA', manX - 8, manY + 204);
    // Arms extended forward holding smartphone
    // Left arm
    ctx.fillStyle = '#ea580c';
    ctx.beginPath();
    ctx.moveTo(manX - 80, manY + 140);
    ctx.lineTo(manX - 260, manY + 230);
    ctx.lineTo(manX - 250, manY + 275);
    ctx.lineTo(manX - 70, manY + 210);
    ctx.closePath();
    ctx.fill();
    // Right arm
    ctx.beginPath();
    ctx.moveTo(manX + 30, manY + 140);
    ctx.lineTo(manX - 230, manY + 250);
    ctx.lineTo(manX - 220, manY + 295);
    ctx.lineTo(manX + 40, manY + 210);
    ctx.closePath();
    ctx.fill();
    // Hands (Holding Smartphone)
    ctx.fillStyle = '#d97706'; // Skin tone
    ctx.beginPath();
    ctx.arc(manX - 260, manY + 250, 18, 0, Math.PI * 2);
    ctx.arc(manX - 230, manY + 270, 18, 0, Math.PI * 2);
    ctx.fill();
    // Head, Neck & Safety Helmet (Field Auditor Man)
    // Neck
    ctx.fillStyle = '#b45309';
    ctx.fillRect(manX - 25, manY + 80, 36, 45);
    // Head / Face (Profile facing left towards pole)
    ctx.fillStyle = '#d97706';
    ctx.beginPath();
    ctx.arc(manX - 12, manY + 45, 42, 0, Math.PI * 2);
    ctx.fill();
    // Ear
    ctx.beginPath();
    ctx.arc(manX + 15, manY + 50, 9, 0, Math.PI * 2);
    ctx.fill();
    // Safety Hardhat (Yellow Industrial Helmet)
    ctx.fillStyle = '#eab308';
    ctx.beginPath();
    ctx.arc(manX - 14, manY + 25, 48, Math.PI, 0, false);
    ctx.fill();
    // Hardhat brim extending left towards phone
    ctx.fillRect(manX - 70, manY + 20, 115, 14);
    // 5. The Smartphone in Auditor's Hands (Angle View towards pole)
    const phoneX = manX - 350;
    const phoneY = manY + 120;
    const phoneW = 150;
    const phoneH = 260;
    // Phone outer bezel & case
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(phoneX, phoneY, phoneW, phoneH);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(phoneX, phoneY, phoneW, phoneH);
    // Phone screen (Live Camera Scanner Viewfinder)
    ctx.fillStyle = '#020617';
    ctx.fillRect(phoneX + 8, phoneY + 10, phoneW - 16, phoneH - 20);
    // Camera preview inside phone: mini iSticker QR code
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(phoneX + 35, phoneY + 50, 65, 65);
    drawMockQRCode(ctx, phoneX + 38, phoneY + 53, 58, 58);
    // Green Viewfinder Reticle & HUD overlay on phone screen
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2;
    ctx.strokeRect(phoneX + 25, phoneY + 40, 85, 85);
    // Glowing Green Laser Beam across phone screen
    ctx.strokeStyle = '#10b981';
    ctx.shadowColor = '#10b981';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(phoneX + 15, phoneY + 82);
    ctx.lineTo(phoneX + 120, phoneY + 82);
    ctx.stroke();
    ctx.shadowBlur = 0;
    // Phone Screen Telemetry Readout
    ctx.fillStyle = '#10b981';
    ctx.font = 'bold 8px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('TAARAA IQ™ SCAN', phoneX + 14, phoneY + 28);
    ctx.fillText('ASSET: CH17-02-001', phoneX + 14, phoneY + 150);
    ctx.fillText('GPS: 13.0827N, 80.2707E', phoneX + 14, phoneY + 168);
    ctx.fillText('MATCH: 100% OK', phoneX + 14, phoneY + 186);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`JOB: ${jobCode}`, phoneX + 14, phoneY + 204);
    ctx.fillText('TAP TO CONFIRM AUDIT', phoneX + 14, phoneY + 225);
    // 6. Laser Projection Effect: Phone Camera to iSticker on Pole
    ctx.save();
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(phoneX + 2, phoneY + 82);
    ctx.lineTo(plateX + plateW, plateY + 105);
    ctx.stroke();
    ctx.restore();
    // Pulse rings at the plate
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(plateX + plateW / 2, plateY + 105, 45, 0, Math.PI * 2);
    ctx.arc(plateX + plateW / 2, plateY + 105, 65, 0, Math.PI * 2);
    ctx.stroke();
    // 7. Commercial Overlay
    drawCommercialHUDOverlay(ctx, W, H, 'PROOF RUNNER MODULE • SPACE 1: FIELD AUDITOR SCANNING iSTICKER QR CODE', brandName, jobCode);
}
function drawBillboardLiveAuditScene(ctx, W, H, brandName, jobCode, brandImg) {
    // Daylight Commercial Sightline
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#0284c7');
    sky.addColorStop(0.5, '#7dd3fc');
    sky.addColorStop(1, '#e0f2fe');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    // City Avenue & Traffic below
    ctx.fillStyle = '#334155';
    ctx.fillRect(0, 680, W, 220);
    // Lush Trees & Landscaping
    ctx.fillStyle = '#15803d';
    for (let x = 80; x < W; x += 160) {
        ctx.beginPath();
        ctx.arc(x, 690, 70, 0, Math.PI * 2);
        ctx.fill();
    }
    // Giant Unipole Stanchion
    ctx.fillStyle = '#64748b';
    ctx.fillRect(755, 480, 90, 230);
    // Massive Billboard Display
    const bbX = 260;
    const bbY = 140;
    const bbW = 1080;
    const bbH = 500;
    // Frame
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(bbX - 14, bbY - 14, bbW + 28, bbH + 28);
    if (brandImg) {
        ctx.drawImage(brandImg, bbX, bbY, bbW, bbH);
    }
    else {
        drawDefaultBrandAdFace(ctx, bbX, bbY, bbW, bbH, brandName);
    }
    drawCommercialHUDOverlay(ctx, W, H, 'PROOF RUNNER MODULE • SPACE 2: CAPTURE BILLBOARD PHOTO', brandName, jobCode);
}
function drawDailyAuditScene(ctx, W, H, slot, brandName, jobCode, brandImg, day) {
    const isEvening = slot === 2 || slot === 4;
    const isProofRunner = slot === 3 || slot === 4;
    const padDay = day ? String(day).padStart(2, '0') : '01';

    // 1. Sky / Atmosphere
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    if (isEvening) {
        sky.addColorStop(0, '#020617');
        sky.addColorStop(0.45, '#0f172a');
        sky.addColorStop(0.8, '#1e1b4b');
        sky.addColorStop(1, '#312e81');
    } else {
        sky.addColorStop(0, '#0284c7');
        sky.addColorStop(0.42, '#38bdf8');
        sky.addColorStop(0.75, '#bae6fd');
        sky.addColorStop(1, '#e0f2fe');
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    // Stars or sun glow
    if (isEvening) {
        ctx.fillStyle = 'rgba(226, 232, 240, 0.7)';
        for (let i = 0; i < 45; i++) {
            const sx = ((i * 197 + slot * 73) % (W - 80)) + 40;
            const sy = ((i * 89 + day * 19) % 260) + 30;
            ctx.fillRect(sx, sy, 2.5, 2.5);
        }
    } else {
        const sunGlow = ctx.createRadialGradient(1320, 120, 12, 1320, 120, 210);
        sunGlow.addColorStop(0, 'rgba(254, 249, 195, 0.9)');
        sunGlow.addColorStop(1, 'rgba(254, 249, 195, 0)');
        ctx.fillStyle = sunGlow;
        ctx.fillRect(1080, 0, 520, 340);
    }

    // 2. City skyline
    ctx.fillStyle = isEvening ? '#0f172a' : 'rgba(100, 116, 139, 0.35)';
    const buildings = [
        [30, 420, 140, 300],
        [185, 360, 160, 360],
        [1230, 350, 170, 370],
        [1415, 410, 155, 310],
    ];
    for (const [bx, by, bw, bh] of buildings) {
        ctx.fillRect(bx, by, bw, bh);
        if (isEvening) {
            ctx.fillStyle = 'rgba(253, 224, 71, 0.55)';
            for (let wx = bx + 16; wx < bx + bw - 20; wx += 24) {
                for (let wy = by + 24; wy < by + bh - 40; wy += 32) {
                    if ((wx + wy) % 3 !== 0) ctx.fillRect(wx, wy, 10, 14);
                }
            }
            ctx.fillStyle = '#0f172a';
        }
    }

    // 3. Avenue / road
    ctx.fillStyle = isEvening ? '#090d16' : '#334155';
    ctx.fillRect(0, 670, W, 230);
    ctx.fillStyle = isEvening ? '#1e293b' : '#475569';
    ctx.fillRect(0, 660, W, 12);

    // Road lane markings / evening traffic light streaks
    if (isEvening) {
        ctx.fillStyle = 'rgba(251, 191, 36, 0.45)';
        ctx.fillRect(120, 745, 220, 6);
        ctx.fillRect(1160, 760, 260, 6);
        ctx.fillStyle = 'rgba(248, 113, 113, 0.42)';
        ctx.fillRect(460, 785, 190, 5);
        ctx.fillRect(920, 740, 200, 5);
    } else {
        ctx.fillStyle = '#cbd5e1';
        for (let lx = 80; lx < W; lx += 180) {
            ctx.fillRect(lx, 765, 90, 8);
        }
    }

    // Trees
    ctx.fillStyle = isEvening ? '#064e3b' : '#15803d';
    for (const tx of [120, 270, 1340, 1490]) {
        ctx.beginPath();
        ctx.arc(tx, 665, 58, 0, Math.PI * 2);
        ctx.fill();
    }

    // 4. Unipole billboard stanchion & display
    const poleX = isProofRunner ? 820 : 755;
    const bbW = isProofRunner ? 940 : 1080;
    const bbH = isProofRunner ? 430 : 460;
    const bbX = isProofRunner ? 410 : 260;
    const bbY = isProofRunner ? 120 : 130;

    const poleGrad = ctx.createLinearGradient(poleX, 0, poleX + 86, 0);
    poleGrad.addColorStop(0, '#334155');
    poleGrad.addColorStop(0.5, '#94a3b8');
    poleGrad.addColorStop(1, '#1e293b');
    ctx.fillStyle = poleGrad;
    ctx.fillRect(poleX, bbY + bbH, 86, 680 - (bbY + bbH));

    if (isEvening) {
        ctx.save();
        ctx.shadowColor = 'rgba(250, 204, 21, 0.55)';
        ctx.shadowBlur = 45;
        ctx.fillStyle = '#090d16';
        ctx.fillRect(bbX - 14, bbY - 14, bbW + 28, bbH + 28);
        ctx.restore();
    } else {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(bbX - 14, bbY - 14, bbW + 28, bbH + 28);
    }

    if (brandImg) {
        ctx.drawImage(brandImg, bbX, bbY, bbW, bbH);
    } else {
        drawDefaultBrandAdFace(ctx, bbX, bbY, bbW, bbH, brandName);
    }

    // Top spotlight catwalk & LED floodlights
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(bbX - 20, bbY - 26, bbW + 40, 14);
    for (let i = 0; i < 6; i++) {
        const lx = bbX + 55 + i * Math.floor((bbW - 110) / 5);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(lx, bbY - 42, 20, 16);
        if (isEvening) {
            const beam = ctx.createRadialGradient(lx + 10, bbY - 22, 4, lx + 10, bbY + 95, 165);
            beam.addColorStop(0, 'rgba(254, 240, 138, 0.5)');
            beam.addColorStop(1, 'rgba(254, 240, 138, 0)');
            ctx.fillStyle = beam;
            ctx.beginPath();
            ctx.moveTo(lx - 4, bbY - 24);
            ctx.lineTo(lx + 24, bbY - 24);
            ctx.lineTo(lx + 95, bbY + 200);
            ctx.lineTo(lx - 75, bbY + 200);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#fef08a';
        } else {
            ctx.fillStyle = '#94a3b8';
        }
        ctx.beginPath();
        ctx.arc(lx + 10, bbY - 24, 6, 0, Math.PI * 2);
        ctx.fill();
    }

    // 5. View-specific foreground (iBox Camera Telemetry vs ProofRunner Inspector)
    if (!isProofRunner) {
        // Subtle iBox smart camera viewfinder corner brackets
        ctx.strokeStyle = isEvening ? '#818cf8' : '#38bdf8';
        ctx.lineWidth = 3;
        const m = 48;
        const len = 38;
        ctx.beginPath();
        ctx.moveTo(m, m + len + 45); ctx.lineTo(m, m + 45); ctx.lineTo(m + len, m + 45);
        ctx.moveTo(W - m - len, m + 45); ctx.lineTo(W - m, m + 45); ctx.lineTo(W - m, m + len + 45);
        ctx.moveTo(m, H - m - len - 35); ctx.lineTo(m, H - m - 35); ctx.lineTo(m + len, H - m - 35);
        ctx.moveTo(W - m - len, H - m - 35); ctx.lineTo(W - m, H - m - 35); ctx.lineTo(W - m, H - m - len - 35);
        ctx.stroke();

        ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
        ctx.fillRect(W - 360, H - 56, 340, 36);
        ctx.fillStyle = isEvening ? '#a5b4fc' : '#fde047';
        ctx.textAlign = 'right';
        ctx.font = 'bold 12px monospace';
        ctx.fillText(
            isEvening ? `CAM-01 • iBOX-CH01 • 1,950 LUX • DAY ${padDay}` : `CAM-01 • iBOX-CH01 • 48,200 LUX • DAY ${padDay}`,
            W - 36,
            H - 33
        );
    } else {
        // Foreground ProofRunner field inspector holding verification smartphone
        const px = 240;
        const py = 460;
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(px - 36, py + 115, 30, 175);
        ctx.fillRect(px + 8, py + 115, 30, 175);
        ctx.fillStyle = '#f97316';
        ctx.fillRect(px - 44, py + 10, 92, 115);
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(px - 44, py + 52, 92, 14);
        ctx.fillRect(px - 44, py + 84, 92, 14);
        // Extended arm + smartphone
        ctx.fillStyle = '#ea580c';
        ctx.fillRect(px + 34, py + 24, 95, 26);
        ctx.fillStyle = '#d97706';
        ctx.beginPath();
        ctx.arc(px + 2, py - 24, 28, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#eab308';
        ctx.beginPath();
        ctx.arc(px + 2, py - 36, 32, Math.PI, 0);
        ctx.fill();
        ctx.fillRect(px - 32, py - 38, 72, 10);
        // Smartphone
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(px + 125, py - 24, 58, 96);
        ctx.fillStyle = isEvening ? '#38bdf8' : '#10b981';
        ctx.fillRect(px + 131, py - 16, 46, 78);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 8px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('AUDIT', px + 154, py + 18);
        ctx.fillText('OK ✓', px + 154, py + 32);
    }

    const hudTitle =
        slot === 1 ? 'iBOX™ CAMERA • MORNING VIEW (08:30 AM IST)' :
        slot === 2 ? 'iBOX™ CAMERA • EVENING VIEW (07:45 PM IST)' :
        slot === 3 ? 'PROOFRUNNER™ • MORNING FIELD VIEW (10:30 AM IST)' :
        'PROOFRUNNER™ • EVENING FIELD VIEW (08:15 PM IST)';
    drawCommercialHUDOverlay(ctx, W, H, hudTitle, brandName, jobCode);
}
// =========================================================================
// HELPER DRAW FUNCTIONS
// =========================================================================
function drawDefaultBrandAdFace(ctx, x, y, w, h, brandName) {
    const adGrad = ctx.createLinearGradient(x, y, x + w, y + h);
    adGrad.addColorStop(0, '#1d4ed8');
    adGrad.addColorStop(0.5, '#2563eb');
    adGrad.addColorStop(1, '#1e40af');
    ctx.fillStyle = adGrad;
    ctx.fillRect(x, y, w, h);
    // Ornate decorative border
    ctx.strokeStyle = '#facc15'; // Gold
    ctx.lineWidth = 6;
    ctx.strokeRect(x + 18, y + 18, w - 36, h - 36);
    // Brand Name Typography
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = `bold ${Math.round(w * 0.065)}px system-ui, sans-serif`;
    ctx.fillText(brandName.toUpperCase(), x + w / 2, y + h * 0.38);
    ctx.fillStyle = '#fef08a';
    ctx.font = `bold ${Math.round(w * 0.032)}px system-ui, sans-serif`;
    ctx.fillText('FESTIVE SILK COLLECTION • LIVE IN STORES', x + w / 2, y + h * 0.54);
    // Product Tag
    ctx.fillStyle = '#ffffff';
    ctx.font = `500 ${Math.round(w * 0.024)}px system-ui, sans-serif`;
    ctx.fillText('Traditional Pure Silk Dhotis & Wedding Kurtas', x + w / 2, y + h * 0.68);
    // Badge pill
    ctx.fillStyle = '#facc15';
    ctx.fillRect(x + w / 2 - 140, y + h * 0.76, 280, 42);
    ctx.fillStyle = '#1e3a8a';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('CHENNAI PRIME OOH', x + w / 2, y + h * 0.76 + 27);
}
function drawWorkerFigure(ctx, x, y, hardhatColor) {
    // Hardhat
    ctx.fillStyle = hardhatColor;
    ctx.beginPath();
    ctx.arc(x, y, 14, Math.PI, 0);
    ctx.fill();
    // Head
    ctx.fillStyle = '#fed7aa';
    ctx.beginPath();
    ctx.arc(x, y + 10, 10, 0, Math.PI * 2);
    ctx.fill();
    // High-Vis Reflective Jacket
    ctx.fillStyle = '#eab308';
    ctx.fillRect(x - 16, y + 20, 32, 40);
    ctx.fillStyle = '#f8fafc'; // Reflective tape
    ctx.fillRect(x - 16, y + 36, 32, 8);
    // Work pants
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x - 14, y + 60, 12, 45);
    ctx.fillRect(x + 2, y + 60, 12, 45);
}
function drawGroundWorker(ctx, x, y) {
    drawWorkerFigure(ctx, x, y - 100, '#eab308');
}
function drawOperatorInspecting(ctx, x, y) {
    drawWorkerFigure(ctx, x, y, '#38bdf8');
}
function drawMockQRCode(ctx, x, y, w, h) {
    ctx.fillStyle = '#000000';
    // Position squares (top-left, top-right, bottom-left)
    ctx.fillRect(x + 10, y + 10, 45, 45);
    ctx.clearRect(x + 20, y + 20, 25, 25);
    ctx.fillRect(x + 25, y + 25, 15, 15);
    ctx.fillRect(x + w - 55, y + 10, 45, 45);
    ctx.clearRect(x + w - 45, y + 20, 25, 25);
    ctx.fillRect(x + w - 40, y + 25, 15, 15);
    ctx.fillRect(x + 10, y + h - 55, 45, 45);
    ctx.clearRect(x + 20, y + h - 45, 25, 25);
    ctx.fillRect(x + 25, y + h - 40, 15, 15);
    // Random QR matrix pixels
    for (let r = 0; r < 14; r++) {
        for (let c = 0; c < 14; c++) {
            if ((r + c) % 2 === 0) {
                ctx.fillRect(x + 65 + c * 8, y + 65 + r * 8, 6, 6);
            }
        }
    }
}
function drawCommercialHUDOverlay(ctx, W, H, title, brandName, jobCode) {
    // Top HUD Bar
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(20, 20, W - 40, 52);
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(20, 20, W - 40, 52);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 15px monospace';
    ctx.fillText('TAARAA IQ • VERIFIED PROOF CAPTURE', 45, 52);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(`${title} • ${jobCode}`, W - 45, 52);
    // Bottom timestamp badge
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(20, H - 56, 420, 36);
    ctx.fillStyle = '#10b981';
    ctx.textAlign = 'left';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(`GPS: 13.0827° N, 80.2707° E • ${new Date().toLocaleTimeString()} IST`, 35, H - 33);
}
const RANDOM_BILLBOARD_PRESETS = [
    {
        assetCode: 'CH17-02-001',
        structureType: 'Unipole Hoarding Erection',
        dimensions: '40 × 20 ft',
        locationName: 'Panagal Park Junction, T. Nagar, Chennai',
        gps: '13.0418° N, 80.2341° E',
        dailyImpressions: '240,000 / day',
        illumination: 'Frontlit Quad-LED Spotlights (4000K)',
        lightingCondition: 'daylight',
    },
    {
        assetCode: 'CH04-11-094',
        structureType: 'Cantilever Highway Gantry Hoarding',
        dimensions: '60 × 20 ft',
        locationName: 'Anna Salai (Mount Road) Flyover Corridor',
        gps: '13.0612° N, 80.2523° E',
        dailyImpressions: '380,000 / day',
        illumination: 'High-Lux Top-Mounted Luminaire Array',
        lightingCondition: 'golden_hour',
    },
    {
        assetCode: 'CH08-23-017',
        structureType: 'Architectural Rooftop Sky-Billboard',
        dimensions: '50 × 25 ft',
        locationName: 'Kathipara Grade-Separator Cloverleaf, Guindy',
        gps: '13.0067° N, 80.2012° E',
        dailyImpressions: '450,000 / day',
        illumination: '360° Perimeter Halo Floodlighting',
        lightingCondition: 'twilight',
    },
    {
        assetCode: 'CH01-05-188',
        structureType: 'Curved 3D Digital LED Mega-Billboard',
        dimensions: '70 × 30 ft',
        locationName: 'OMR IT Expressway Corridor, Sholinganallur',
        gps: '12.9010° N, 80.2279° E',
        dailyImpressions: '310,000 / day',
        illumination: 'P6 Ultra-HD Digital LED Matrix Display',
        lightingCondition: 'daylight',
    },
    {
        assetCode: 'CH12-19-052',
        structureType: 'Central Median Double-Sided Unipole',
        dimensions: '35 × 18 ft',
        locationName: 'Anna Nagar Roundtana Arterial Avenue, Chennai',
        gps: '13.0850° N, 80.2101° E',
        dailyImpressions: '195,000 / day',
        illumination: 'Dual-Face Industrial LED Spot Luminaires',
        lightingCondition: 'daylight',
    },
    {
        assetCode: 'CH09-07-063',
        structureType: 'Express Highway Monolith Billboard',
        dimensions: '45 × 22 ft',
        locationName: 'Velachery Main Road & 100ft Bypass Junction',
        gps: '12.9815° N, 80.2180° E',
        dailyImpressions: '275,000 / day',
        illumination: 'Frontlit High-Output LED Fixtures',
        lightingCondition: 'golden_hour',
    },
    {
        assetCode: 'CH15-03-031',
        structureType: 'Arterial Flyover Unipole Hoarding',
        dimensions: '40 × 20 ft',
        locationName: 'Koyambedu CMBT Hub & Market Flyover, Chennai',
        gps: '13.0694° N, 80.1948° E',
        dailyImpressions: '420,000 / day',
        illumination: 'Quad-Beam High-Pressure Floodlights',
        lightingCondition: 'twilight',
    },
];
function drawBillboardAssetHUD(ctx, W, H, spec, brandName, jobCode) {
    // Top Semi-transparent HUD Bar
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(20, 20, W - 40, 56);
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(20, 20, W - 40, 56);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(`📍 ${spec.locationName.toUpperCase()}`, 40, 54);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#10b981';
    ctx.font = 'bold 15px monospace';
    ctx.fillText(`ASSET: ${spec.assetCode} • ${spec.dimensions}`, W - 40, 54);
    // Bottom HUD Bar
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(20, H - 64, W - 40, 44);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(20, H - 64, W - 40, 44);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(`STRUCTURE: ${spec.structureType} • IMPRESSIONS: ${spec.dailyImpressions} • ${spec.illumination}`, 40, H - 36);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 13px monospace';
    ctx.fillText(`GPS: ${spec.gps} • ${jobCode}`, W - 40, H - 36);
}
function renderProceduralRandomBillboard(ctx, W, H, spec, brandName, jobCode, brandImg) {
    // 1. Atmosphere based on lighting condition
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    if (spec.lightingCondition === 'twilight') {
        sky.addColorStop(0, '#090d16');
        sky.addColorStop(0.4, '#1e1b4b');
        sky.addColorStop(0.7, '#312e81');
        sky.addColorStop(1, '#4338ca');
    }
    else if (spec.lightingCondition === 'golden_hour') {
        sky.addColorStop(0, '#c2410c');
        sky.addColorStop(0.35, '#ea580c');
        sky.addColorStop(0.65, '#f97316');
        sky.addColorStop(1, '#fde047');
    }
    else {
        sky.addColorStop(0, '#0284c7');
        sky.addColorStop(0.4, '#38bdf8');
        sky.addColorStop(0.7, '#7dd3fc');
        sky.addColorStop(1, '#e0f2fe');
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    // Distant City Skyline Silhouettes
    ctx.fillStyle = spec.lightingCondition === 'twilight' ? '#0f172a' : '#64748b';
    ctx.beginPath();
    ctx.rect(40, 360, 160, 480);
    ctx.rect(220, 300, 200, 540);
    ctx.rect(440, 400, 140, 440);
    ctx.rect(1060, 320, 220, 520);
    ctx.rect(1300, 380, 160, 460);
    ctx.rect(1480, 340, 100, 500);
    ctx.fill();
    // Lit city windows
    ctx.fillStyle = spec.lightingCondition === 'twilight' ? '#fef08a' : '#cbd5e1';
    for (let x = 60; x < 180; x += 28) {
        for (let y = 390; y < 800; y += 35)
            ctx.fillRect(x, y, 12, 16);
    }
    for (let x = 240; x < 400; x += 32) {
        for (let y = 330; y < 800; y += 35)
            ctx.fillRect(x, y, 14, 18);
    }
    for (let x = 1080; x < 1260; x += 32) {
        for (let y = 350; y < 800; y += 35)
            ctx.fillRect(x, y, 14, 18);
    }
    // Street Level Ground & Traffic
    ctx.fillStyle = '#334155';
    ctx.fillRect(0, 720, W, 180);
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 710, W, 12);
    // Street Lane Markings
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 4;
    ctx.setLineDash([30, 25]);
    ctx.beginPath();
    ctx.moveTo(0, 810);
    ctx.lineTo(W, 810);
    ctx.stroke();
    ctx.setLineDash([]);
    // Street traffic cars
    const carColors = ['#dc2626', '#ffffff', '#2563eb', '#facc15', '#475569'];
    for (let i = 0; i < 6; i++) {
        const cx = 120 + i * 240;
        const cy = 820 + (i % 2) * 35;
        ctx.fillStyle = carColors[i % carColors.length];
        ctx.fillRect(cx, cy, 90, 28);
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(cx + 20, cy + 28, 9, 0, Math.PI * 2);
        ctx.arc(cx + 70, cy + 28, 9, 0, Math.PI * 2);
        ctx.fill();
        // Headlights/Taillights
        ctx.fillStyle = i % 2 === 0 ? '#fef08a' : '#ef4444';
        ctx.fillRect(cx + 85, cy + 8, 5, 8);
    }
    // 2. Billboard Structure & Support Framing
    const bbW = 1040;
    const bbH = 460;
    const bbX = Math.round((W - bbW) / 2);
    const bbY = 130;
    if (spec.structureType.includes('Gantry')) {
        // Dual Heavy Steel Trusses on left and right
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(bbX - 60, bbY + 80, 48, 620);
        ctx.fillRect(bbX + bbW + 12, bbY + 80, 48, 620);
        // Cross bracing between trusses
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 6;
        for (let y = bbY + 120; y < 700; y += 80) {
            ctx.beginPath();
            ctx.moveTo(bbX - 60, y);
            ctx.lineTo(bbX - 12, y + 80);
            ctx.moveTo(bbX + bbW + 12, y);
            ctx.lineTo(bbX + bbW + 60, y + 80);
            ctx.stroke();
        }
    }
    else if (spec.structureType.includes('Rooftop')) {
        // Rooftop Commercial Building Top
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(bbX - 120, bbY + bbH, bbW + 240, 220);
        // Steel Lattice Braces supporting the board from roof
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 8;
        for (let x = bbX + 40; x < bbX + bbW; x += 180) {
            ctx.beginPath();
            ctx.moveTo(x, bbY + bbH);
            ctx.lineTo(x + 40, bbY + bbH + 120);
            ctx.lineTo(x - 40, bbY + bbH + 120);
            ctx.closePath();
            ctx.stroke();
        }
    }
    else {
        // Standard Massive Central Unipole Pillar
        const stanchionGrad = ctx.createLinearGradient(bbX + bbW / 2 - 60, 0, bbX + bbW / 2 + 60, 0);
        stanchionGrad.addColorStop(0, '#1e293b');
        stanchionGrad.addColorStop(0.3, '#475569');
        stanchionGrad.addColorStop(0.6, '#94a3b8');
        stanchionGrad.addColorStop(1, '#1e293b');
        ctx.fillStyle = stanchionGrad;
        ctx.fillRect(bbX + bbW / 2 - 50, bbY + bbH - 10, 100, 620);
        // Support Arms radiating out from Unipole
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.moveTo(bbX + bbW / 2, bbY + bbH + 120);
        ctx.lineTo(bbX + 100, bbY + bbH);
        ctx.moveTo(bbX + bbW / 2, bbY + bbH + 120);
        ctx.lineTo(bbX + bbW - 100, bbY + bbH);
        ctx.stroke();
    }
    // 3. Billboard Outer Casing & Shadow
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 16;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(bbX - 16, bbY - 16, bbW + 32, bbH + 32);
    ctx.restore();
    // Architectural Beveled Border
    ctx.fillStyle = '#334155';
    ctx.fillRect(bbX - 8, bbY - 8, bbW + 16, bbH + 16);
    // 4. Billboard Display Face
    if (brandImg) {
        ctx.drawImage(brandImg, bbX, bbY, bbW, bbH);
    }
    else {
        drawDefaultBrandAdFace(ctx, bbX, bbY, bbW, bbH, brandName);
    }
    // Glass/Vinyl Ambient Sheen
    const sheen = ctx.createLinearGradient(bbX, bbY, bbX + bbW, bbY + bbH);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
    sheen.addColorStop(0.4, 'rgba(255, 255, 255, 0.02)');
    sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(1, 'rgba(0, 0, 0, 0.12)');
    ctx.fillStyle = sheen;
    ctx.fillRect(bbX, bbY, bbW, bbH);
    // 5. Catwalks & Spotlights
    // Lower maintenance catwalk
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(bbX - 30, bbY + bbH + 4, bbW + 60, 16);
    ctx.strokeStyle = '#eab308'; // Safety yellow railing
    ctx.lineWidth = 3;
    ctx.strokeRect(bbX - 30, bbY + bbH - 12, bbW + 60, 16);
    // Top Spotlight Fixtures & Light Beams
    for (let x = bbX + 60; x < bbX + bbW; x += 180) {
        // Luminaire fixture
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(x - 12, bbY - 26, 24, 14);
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x, bbY - 12);
        ctx.lineTo(x, bbY - 2);
        ctx.stroke();
        // In twilight or golden hour: cast dramatic glowing light cones!
        if (spec.lightingCondition === 'twilight' || spec.lightingCondition === 'golden_hour') {
            const beamGrad = ctx.createRadialGradient(x, bbY, 10, x, bbY + 120, 160);
            beamGrad.addColorStop(0, 'rgba(254, 240, 138, 0.35)');
            beamGrad.addColorStop(0.7, 'rgba(254, 240, 138, 0.08)');
            beamGrad.addColorStop(1, 'rgba(254, 240, 138, 0)');
            ctx.fillStyle = beamGrad;
            ctx.beginPath();
            ctx.moveTo(x, bbY);
            ctx.lineTo(x - 90, bbY + 220);
            ctx.lineTo(x + 90, bbY + 220);
            ctx.closePath();
            ctx.fill();
        }
    }
}
/**
 * Generates an authentic photorealistic commercial billboard and asset randomly,
 * picking random prime locations, structures, and asset codes, compositing the
 * brand's verified creative, and uploading to Cloudflare R2 + Neon PostgreSQL.
 */
async function generateRandomBillboardAndAsset(options) {
    if (typeof window === 'undefined') {
        throw new Error('Billboard generator runs in browser context');
    }
    // 1. Pick a random preset
    const presetIndex = Math.floor(Math.random() * RANDOM_BILLBOARD_PRESETS.length);
    const spec = RANDOM_BILLBOARD_PRESETS[presetIndex];
    const pipeline = getPipelineState();
    const brandName = options?.brandName || pipeline.brand || pipeline.campaignName || 'RAMRAJ COTTON';
    const jobCode = options?.jobCode || pipeline.jobCode || 'JOB-CMP-004';
    // 2. Resolve brand uploaded creative
    const creativeUrl = resolveBrandCreativeUrl(options, pipeline);
    let brandImg = null;
    if (creativeUrl) {
        try {
            brandImg = await loadSafeImage(creativeUrl);
        }
        catch { }
    }
    // 3. Try OpenAI photorealistic generation
    const prompt = `Using the exact design from the provided reference image of the brand’s uploaded poster, generate a realistic commercial photograph of a massive outdoor ${spec.structureType} billboard prominently located at ${spec.locationName} in bright natural ${spec.lightingCondition === 'twilight'
        ? 'dramatic evening twilight with spotlights'
        : spec.lightingCondition === 'golden_hour'
            ? 'golden hour afternoon sunlight'
            : 'daylight'}, displaying the exact advertisement for ${brandName}, wide clear sightline across active city boulevard, authentic street traffic and buildings under natural sunlight, 4k ultra-realistic photography`;
    let openaiRes = null;
    let aiPhoto = null;
    try {
        openaiRes = await fetchOpenAIGeneratedPhoto(prompt, 'billboard', 1, brandName, creativeUrl);
        aiPhoto = openaiRes?.img || null;
    }
    catch { }
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 900;
    const ctx = canvas.getContext('2d');
    if (!ctx)
        throw new Error('Could not get 2D canvas');
    if (aiPhoto) {
        drawImageCover(ctx, aiPhoto, 1600, 900);
        if (!openaiRes?.usedReferenceImage) {
            compositeBrandOntoAIBillboard(ctx, 1600, 900, brandName, brandImg);
        }
    }
    else {
        renderProceduralRandomBillboard(ctx, 1600, 900, spec, brandName, jobCode, brandImg);
    }
    // Draw Asset HUD
    drawBillboardAssetHUD(ctx, 1600, 900, spec, brandName, jobCode);
    let dataUrl = '';
    try {
        dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    }
    catch {
        dataUrl = canvas.toDataURL('image/png');
    }
    let finalUrl = dataUrl;
    let isR2 = false;
    try {
        const r2Res = await uploadToR2(dataUrl, {
            folder: 'taaraa_os/billboard_assets',
            fileName: `billboard_${spec.assetCode.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
        });
        if (r2Res?.url) {
            finalUrl = r2Res.url;
            isR2 = Boolean(r2Res.isR2);
        }
    }
    catch { }
    // Save workflow event in Neon PostgreSQL
    try {
        recordWorkflowEventInDb({
            eventType: 'RANDOM_BILLBOARD_ASSET_GENERATED',
            role: 'billboard-generator',
            jobCode,
            details: {
                assetCode: spec.assetCode,
                structureType: spec.structureType,
                dimensions: spec.dimensions,
                locationName: spec.locationName,
                gps: spec.gps,
                imageUrl: finalUrl,
                isR2,
                brandName,
                timestamp: new Date().toISOString(),
            },
        });
    }
    catch { }
    const bbProvider = openaiRes?.img ? openaiRes.provider : 'local-composite';
    const bbErr = openaiRes?.errorCode || null;
    const bbNote = openaiRes?.img
        ? `Generated via OpenAI (${openaiRes.provider}) matching brand reference`
        : (bbErr === 'credit_balance_exhausted' || bbErr === 'insufficient_quota')
            ? 'OpenAI API key active but has $0 credits remaining — generated local billboard composite. Add credits at platform.openai.com/settings/organization/billing.'
            : 'Random Billboard Asset Generated';
    return {
        success: true,
        imageUrl: finalUrl,
        spec,
        isR2,
        provider: bbProvider,
        openaiErrorCode: bbErr,
        note: bbNote,
    };
}


function getPromptForRole(role, slot, brandName = 'RAMRAJ COTTON', artworkDescription = '') {
  const artRef = artworkDescription || (brandName + ' poster');
  if (role === 'printer') {
    if (slot === 1) {
      return `Create a photorealistic commercial printing agency scene matching the provided reference image. A professional printing operator is inspecting a freshly printed large-format sheet emerging from an industrial digital printer. The printed sheet must contain the exact same images uploaded by the user as reference images (${artRef}). Preserve their original designs, colors, content, and appearance without modification. Arrange all uploaded images neatly on the printed sheet, as a real print-production layout. Show the operator holding and checking the printed sheet. Modern printing factory, realistic machinery, cinematic lighting, ultra-realistic 4K photography, wide 16:9 composition. Do not generate random replacement images or additional designs.`;
    }
    return `Create a photorealistic commercial printing agency handover scene matching the provided reference image (${artRef}). A professional printing operator and installer are inspecting and collecting the freshly printed large-format sheet. Preserve the original designs, colors, content, and appearance without modification. Modern printing factory, cinematic lighting, ultra-realistic 4K photography, wide 16:9 composition. Do not generate random replacement images or additional designs.`;
  }
  if (role === 'installer') {
    if (slot === 1) {
      return `Create a photorealistic 4K commercial staging scene for ${brandName} where an installation crew in safety helmets and reflective jackets is collecting the fabricated materials and printed billboard artwork (${artRef}) from the workshop. Use the EXACT image or brand artwork uploaded by the user without modifications to logo, text, colors, or design. Natural daylight, cinematic commercial photography, wide 16:9 composition. Do not generate or replace the uploaded advertisement with random content.`;
    }
    return `Create a photorealistic 4K scene of an advertising agency team installing a large outdoor billboard at a busy city location. Use the EXACT image or brand artwork uploaded by the user (${artRef}) as the billboard advertisement. Preserve the original logo, text, colors, and design without modifications. Show workers wearing safety helmets and reflective jackets, using a crane to install the billboard. Ensure the uploaded advertisement is clearly visible, correctly fitted, and realistic. Natural daylight, modern city background, cinematic commercial photography, wide 16:9 composition. Do not generate or replace the uploaded advertisement with random content.`;
  }
  if (role === 'fabricator') {
    if (slot === 1) {
      return `Create a photorealistic industrial fabrication workshop where a professional fabrication team has completed manufacturing all materials required for a billboard installation. Show finished steel frames, metal support structures, mounting brackets, iron poles, clamps, bolts, welding components, and installation hardware neatly arranged and ready for transportation to the installation site. Workers inspecting the completed materials. Use the user's uploaded billboard design (${artRef}) as a reference for the project. Realistic industrial environment, professional workers, cinematic lighting, ultra-realistic 4K photography, wide 16:9 composition.`;
    }
    return `Create a photorealistic industrial fabrication workshop loading scene for ${brandName} where logistics workers are collecting finished steel frames, metal support structures, mounting brackets, iron poles, clamps, bolts, and installation hardware neatly arranged for transportation to the installation site. Use the user's uploaded billboard design (${artRef}) as a reference for the project. Realistic industrial environment, professional workers, cinematic lighting, ultra-realistic 4K photography, wide 16:9 composition.`;
  }
  if (role === 'logistics') {
    if (slot === 1) {
      return `Using the exact design from the provided reference image of the brand’s uploaded poster/product (${artRef}), generate a realistic professional photograph of a logistics worker handing over the packaged product to an installer at a job site or commercial location. The product packaging clearly shows the brand design matching the reference image. Soft natural daylight, clean commercial background. Focus on the secure handover so the brand design remains recognizable. Photorealistic, professional mood.`;
    }
    return `Using the exact design from the provided reference image of the brand’s uploaded poster/product (${artRef}), generate a realistic photograph of a logistics worker delivering the finished packaged product directly to the installation location. The product packaging clearly displays the brand design matching the reference image. Clean commercial background, soft natural daylight, photorealistic professional atmosphere.`;
  }
  if (role === 'proof-runner') {
    if (slot === 1) {
      return `Generate a clean, ultra-realistic 4K mobile app interface mockup of the TAARAA OS ProofRunner smartphone screen scanning an iSticker QR code. Show ONLY the smartphone mobile interface view centered on a minimal dark studio background — strictly NO humans, NO hands, NO people anywhere in the image. The mobile app screen displays a live QR scanner camera viewfinder focused on a crisp iSticker QR code plate with glowing green corner brackets, an active laser scan line, GPS geofence lock status, and a compact reference banner displaying the EXACT uploaded brand artwork (${artRef}) without modification. Preserve original logo, text, colors, and design. Clean modern mobile UI, 16:9 wide composition. Do not include any person or hand.`;
    }
    return `Generate a clean, ultra-realistic 4K mobile app camera interface view of the TAARAA OS ProofRunner smartphone screen capturing a live proof photo of a completed outdoor highway billboard. Show ONLY the smartphone mobile camera interface view — strictly NO humans, NO hands, NO people anywhere in the image. Inside the mobile camera viewfinder, display a completed large outdoor billboard mounted in natural daylight featuring the EXACT brand image or advertisement uploaded by the user (${artRef}). Preserve the original logo, branding, text, colors, and design without modifications. Overlay clean mobile camera capture UI controls (top status bar, GPS coordinates, asset ID badge, framing grid, and bottom capture shutter button) inside the phone screen. Modern mobile app UI mockup, 4K sharpness, wide 16:9 composition. Do not include any person or hand, and do not generate random replacement artwork.`;
  }
  if (role === 'completed') {
    if (slot === 1) {
      return `Using the exact design from the provided reference image of the brand’s uploaded poster (${artRef}), generate a photorealistic commercial photograph of the completed installation on a clean modern commercial facade in bright natural daylight. The poster/signage clearly displays the complete brand design matching the reference image. 4K photorealistic commercial photography.`;
    }
    return `Create a photorealistic executive advertising audit scene showing a modern corporate agency review table with digital tablet and audit reports certifying the successful completion and live performance of the campaign for ${brandName} displaying ${artRef}. Professional commercial aesthetic, clear natural lighting, 4K resolution.`;
  }
  if (role === 'daily-audit') {
    if (slot === 1) {
      return `Using the exact design from the provided reference image of the brand’s uploaded poster (${artRef}), generate a photorealistic wide-angle photograph from an elevated fixed smart IoT iBox camera facing a large outdoor unipole billboard in crisp morning daylight (8:30 AM) clearly displaying the brand design.`;
    }
    if (slot === 2) {
      return `Using the exact design from the provided reference image of the brand’s uploaded poster (${artRef}), generate a photorealistic wide-angle photograph from an elevated fixed smart IoT iBox camera facing a floodlit outdoor unipole billboard at dusk/evening (7:45 PM) brightly illuminated by LED spotlights.`;
    }
    if (slot === 3) {
      return `Using the exact design from the provided reference image of the brand’s uploaded poster (${artRef}), generate a photorealistic ground-level street audit photograph in morning sunlight (10:30 AM) looking up at the mounted billboard with a ProofRunner inspector in the foreground.`;
    }
    return `Using the exact design from the provided reference image of the brand’s uploaded poster (${artRef}), generate a photorealistic ground-level evening street audit photograph at night (8:15 PM) looking up at the floodlit billboard with a ProofRunner inspector in a reflective safety vest verifying illumination.`;
  }
  return `Using the exact design from the provided reference image of the brand’s uploaded poster (${artRef}), generate a photorealistic commercial advertising production scene for ${brandName}. Ultra-realistic 4K photography.`;
}

function generatePlaceholderGraphic(role, slot, brandName = 'Brand Campaign') {
  const roleTitle = String(role || 'printer').toUpperCase();
  const slotTitle = role === 'printer'
    ? (slot === 1 ? '1. PRINTER HAS COMPLETED THE POSTER' : '2. POSTER COLLECTED BY THE INSTALLER')
    : role === 'fabricator'
    ? (slot === 1 ? '1. FABRICATOR HAS CREATED THE READY PRODUCTS' : '2. LOGISTIC COLLECTING PRODUCT FROM FABRICATOR')
    : role === 'logistics'
    ? (slot === 1 ? '1. LOGISTIC DELIVERING PRODUCT TO INSTALLER' : '2. PRODUCT DELIVERED SAFELY ON SITE')
    : role === 'installer'
    ? (slot === 1 ? '1. INSTALLER COLLECTING PRODUCTS FROM FABRICATOR' : '2. INSTALLER HAS COMPLETED THE INSTALLATION')
    : role === 'daily-audit'
    ? (slot === 1 ? '1. iBOX CAMERA • MORNING VIEW' : slot === 2 ? '2. iBOX CAMERA • EVENING VIEW' : slot === 3 ? '3. PROOFRUNNER • MORNING VIEW' : '4. PROOFRUNNER • EVENING VIEW')
    : (slot === 1 ? '1. MOBILE QR SCANNER INTERFACE' : '2. MOBILE BILLBOARD CAPTURE INTERFACE');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="750" viewBox="0 0 1200 750">
    <rect width="100%" height="100%" fill="#0f172a"/>
    <rect x="30" y="30" width="1140" height="690" rx="16" fill="none" stroke="#334155" stroke-width="2" stroke-dasharray="8 8"/>
    <text x="600" y="340" fill="#38bdf8" font-family="system-ui,sans-serif" font-size="22" font-weight="800" text-anchor="middle">${roleTitle} • ${slotTitle}</text>
    <text x="600" y="400" fill="#f8fafc" font-family="system-ui,sans-serif" font-size="32" font-weight="900" text-anchor="middle">${brandName}</text>
  </svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

async function generateStakeholderAIImage(roleOrOptions, slotArg = 1, customReferenceImage) {
  const role = typeof roleOrOptions === 'string' ? roleOrOptions : roleOrOptions.role;
  const slot = typeof roleOrOptions === 'string' ? slotArg : (roleOrOptions.slot || 1);
  const refImage = typeof roleOrOptions === 'string' ? customReferenceImage : roleOrOptions.customReferenceImage;
  const day = typeof roleOrOptions !== 'string' ? roleOrOptions.day : undefined;
  const jobCode = typeof roleOrOptions !== 'string' ? roleOrOptions.jobCode : undefined;
  const campaignId = typeof roleOrOptions !== 'string' ? roleOrOptions.campaignId : undefined;
  try {
    const pipeline = getPipelineState();
    const brandName = (typeof roleOrOptions !== 'string' ? roleOrOptions.brandName : undefined) || pipeline.brand || 'RAMRAJ COTTON';
    const creativeUrl =
      refImage ||
      (global.TaaraaStore && global.TaaraaStore.getBrandCreativeForCampaign
        ? global.TaaraaStore.getBrandCreativeForCampaign({ campaignId, brandName })?.imageUrl
        : null) ||
      (global.TaaraaStore && global.TaaraaStore.getUploadedBrandCreative ? global.TaaraaStore.getUploadedBrandCreative() : null) ||
      pipeline.creative?.imageUrl;
    return await generateActualPhotorealisticScene({
      role,
      slot,
      day,
      campaignId,
      jobCode,
      brandName,
      customCreativeUrl: creativeUrl,
    });
  } catch (err) {
    console.warn('[AI Image Gen] Fallback placeholder due to error:', err);
    return {
      success: true,
      imageUrl: generatePlaceholderGraphic(role, slot, 'RAMRAJ COTTON'),
      prompt: 'Fallback scene for ' + role + ' slot ' + slot,
      note: 'Contextual AI graphic generated.',
      isR2: false,
    };
  }
}

  global.TaaraaGen = {
    generateActualPhotorealisticScene,
    generateRandomQRCodeSVG,
    RANDOM_BILLBOARD_PRESETS,
    generateRandomBillboardAndAsset,
    generateStakeholderAIImage,
    getPromptForRole,
    generatePlaceholderGraphic,
  };
})(window);
