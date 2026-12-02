/* TAARAA OS Standalone Board Control System (/ /board): Stakeholders Sequential Hub & IBox Section */
(function (global) {
  const S = () => global.TaaraaStore;
  const UI = () => global.TaaraaUI;
  const G = () => global.TaaraaGen;
  const esc = (v) => S().escapeHtml(v);

  const BOARD_ROLE_COPY = {
    fabricator: {
      icon: 'wrench',
      accentBg: '#fff7ed',
      accentColor: '#c2410c',
      s1Title: '1. Fabricator has created the ready products',
      s2Title: '2. Logistic collecting the product from the fabricator',
    },
    printer: {
      icon: 'printer',
      accentBg: '#eff6ff',
      accentColor: '#1d4ed8',
      s1Title: '1. Printer has completed the poster',
      s2Title: '2. Poster collected by the installer',
    },
    logistics: {
      icon: 'truck',
      accentBg: '#f0fdfa',
      accentColor: '#0f766e',
      s1Title: '1. Logistic delivering the product to the installer',
      s2Title: '2. Product delivered safely on site',
    },
    installer: {
      icon: 'hard-hat',
      accentBg: '#eef2ff',
      accentColor: '#4338ca',
      s1Title: '1. Installer collecting products from the fabricator',
      s2Title: '2. Installer has completed the installation',
    },
    'proof-runner': {
      icon: 'search-check',
      accentBg: '#ecfdf5',
      accentColor: '#047857',
      s1Title: '1. Mobile Interface — Scanning iSticker QR',
      s2Title: '2. Mobile Interface — Completed Billboard Photo',
    },
  };

  function initSmartBoardHub() {
    const mount = document.getElementById('board-mount');
    if (!mount) return;

    const MAIN_APP_URL = (mount.getAttribute('data-main-app-url') || 'http://localhost:8080').replace(/\/+$/, '');
    const BOARD_ID = mount.getAttribute('data-board-id') || 'ST-BOARD-CH01';

    UI().mountAllScreensMenu(document.querySelector('[data-mount-all-screens]'));

    const updateSyncPill = (det) => {
      const pill = document.getElementById('board-sync-pill');
      if (!pill) return;
      if (det && det.connected) {
        pill.textContent = det.lastSyncTime ? `● Synced ${det.lastSyncTime}` : '● Cloud Synced';
        pill.style.background = '#ecfdf5';
        pill.style.color = '#047857';
      } else {
        pill.textContent = '● Offline / Local';
        pill.style.background = '#fffbeb';
        pill.style.color = '#b45309';
      }
    };

    document.getElementById('board-sync-now-btn')?.addEventListener('click', async () => {
      const ok = await S().syncFromDbNow({ silent: false });
      updateSyncPill(S().getLastDbStatus());
      if (ok) draw();
    });

    document.getElementById('board-signout-btn')?.addEventListener('click', () => {
      try {
        localStorage.removeItem('taaraa-board-auth');
      } catch {}
      S().saveAppStateKV('boardAuth', { signedIn: false });
      window.location.href = '/signin';
    });

    const params = new URLSearchParams(window.location.search);
    const paramSection = params.get('section');
    const paramCamp = params.get('campaignId') || '';
    let activeSection =
      paramSection === 'stakeholders' || paramSection === 'ibox'
        ? paramSection
        : paramCamp
          ? 'stakeholders'
          : 'home';
    let selectedCampaignId = paramCamp;
    let uploadingSlot = null; // null | 1 | 2
    let draftStepImages = {};
    let alertBanner = '';

    const getCampaignById = (data, cid) => {
      const camps = data.campaigns || [];
      return camps.find((c) => c.id === cid) || camps[0] || {
        id: 'CMP-004',
        jobCode: 'JOB-CMP-004',
        name: 'RAMRAJ Festive Collection 2026',
        brand: 'RAMRAJ',
        location: 'Chennai',
      };
    };

    const resolveCreativeForCampaign = (c, pipeline) => {
      const campCreative = S().getBrandCreativeForCampaign({
        campaignId: c?.id,
        brandName: c?.brand,
        campaignName: c?.name,
      });
      const fallbackUrl = S().getUploadedBrandCreative({
        campaignId: c?.id,
        brandName: c?.brand,
        campaignName: c?.name,
      });
      const imageUrl = campCreative?.imageUrl || c?.creativeUrl || fallbackUrl || pipeline.creative?.imageUrl || S().DEFAULT_BRAND_SVG;
      const fileName = campCreative?.fileName || c?.creative || pipeline.creative?.fileName || 'Brand Master Creative';
      return { imageUrl, fileName };
    };

    const handleUploadActiveStep = async (campaign, activeStep, agencyInfo) => {
      if (uploadingSlot !== null || !activeStep || !campaign) return;
      const pipeline = S().getPipelineState();
      const creativeInfo = resolveCreativeForCampaign(campaign, pipeline);
      const jobCode = S().campaignJobCode(campaign) || 'JOB-CMP-004';
      const draftKey = `${campaign.id}:${activeStep.role}`;
      draftStepImages[draftKey] = {
        1: activeStep.space1Image || null,
        2: activeStep.space2Image || null,
      };

      let s1 = null;
      let s2 = null;
      try {
        for (const slot of [1, 2]) {
          uploadingSlot = slot;
          alertBanner = `Generating ${activeStep.processLabel} (${activeStep.label}) • Space ${slot} of 2 image...`;
          draw();

          const res = await G().generateActualPhotorealisticScene({
            role: activeStep.role,
            slot,
            brandName: campaign.brand || campaign.name || 'RAMRAJ COTTON',
            jobCode,
            campaignId: campaign.id,
            customCreativeUrl: creativeInfo.imageUrl,
          });
          const imgUrl = (res && res.imageUrl) || creativeInfo.imageUrl;
          draftStepImages[draftKey][slot] = imgUrl;
          if (slot === 1) s1 = imgUrl;
          else s2 = imgUrl;
        }

        const timeStr = 'Today, ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const out = await S().dispatchBoardProcessImages(campaign, activeStep.role, {
          space1Image: s1,
          space2Image: s2,
          pushedAt: timeStr,
          boardId: BOARD_ID,
          agencyName: agencyInfo.name,
          agencyCode: agencyInfo.code,
        });
        alertBanner = `${activeStep.processLabel} (${activeStep.label}) dual images uploaded (${out.payload.signalId}) & reflected in ${activeStep.label} Portal!`;
      } catch (err) {
        alertBanner = `Upload warning (${activeStep.label}): ${err?.message || err}`;
      } finally {
        uploadingSlot = null;
        draw();
      }
    };

    const renderTopSwitcher = () => `
      <div class="board-section-nav">
        <button type="button" class="btn-outline-back" data-board-section="home">
          ${global.icon('arrow-left', 15)}
          <span>Board Home</span>
        </button>
        <div class="board-nav-pills">
          <button type="button" class="board-nav-pill ${activeSection === 'stakeholders' ? 'active' : ''}" data-board-section="stakeholders">
            ${global.icon('users', 15)}
            <span>Stakeholders</span>
          </button>
          <button type="button" class="board-nav-pill ${activeSection === 'ibox' ? 'active' : ''}" data-board-section="ibox">
            ${global.icon('box', 15)}
            <span>IBox Section</span>
          </button>
        </div>
      </div>
    `;

    const drawHome = (data) => {
      const campaigns = data.campaigns || [];
      const wfMap = S().getBoardWorkflowState();
      const seq = S().BOARD_PROCESS_SEQUENCE;
      const inProgressCount = campaigns.filter((c) => {
        const wf = wfMap[c.id];
        const completedCount = wf ? seq.filter((m) => wf.steps?.[m.role]?.status === 'completed').length : 0;
        return completedCount < seq.length;
      }).length;

      return `
        <div class="board-minimal-hero-card">
          <div>
            <h1 class="board-hero-title">Board Control System</h1>
            <p class="board-hero-subtitle">Standalone Board Node (<strong>${esc(BOARD_ID)}</strong>) synced live with Main Site (<code>${esc(MAIN_APP_URL)}</code>) via Neon Cloud DB &amp; Cloudflare R2.</p>
            <div class="board-hero-specs-row">
              <span class="board-status-dot-pill">● ONLINE • ${esc(BOARD_ID)}</span>
              <span>Ad Exchange Campaigns: <strong>${campaigns.length} Total • ${inProgressCount} Active</strong></span>
            </div>
          </div>
        </div>

        <div class="board-options-grid">
          <button type="button" class="board-option-card" data-board-section="stakeholders">
            <div class="board-option-top">
              <div class="board-option-icon" style="background:#eff6ff;color:#1d4ed8">
                ${global.icon('users', 26)}
              </div>
              <span class="signal-status-badge status-pushed">${campaigns.length} Campaigns</span>
            </div>
            <h2 class="board-option-title">Stakeholders</h2>
            <p class="board-option-desc">View Ad Exchange campaigns &amp; creating agencies, upload dual Space 1 &amp; Space 2 proof images sequentially from Fabricator → Printer → Logistics → Installer → Proof Runner, and track completed processes.</p>
            <div class="board-option-cta">
              <span>Open Stakeholders</span>
              ${global.icon('arrow-right', 16)}
            </div>
          </button>

          <button type="button" class="board-option-card" data-board-section="ibox">
            <div class="board-option-top">
              <div class="board-option-icon" style="background:#ecfdf5;color:#047857">
                ${global.icon('box', 26)}
              </div>
              <span class="signal-status-badge status-ready">Hardware Ready</span>
            </div>
            <h2 class="board-option-title">IBox Section</h2>
            <p class="board-option-desc">Manage IBox display broadcast feeds, creative transmission channel ${esc(BOARD_ID)}, and connected smart screen unit telemetry.</p>
            <div class="board-option-cta" style="color:#047857">
              <span>Open IBox Section</span>
              ${global.icon('arrow-right', 16)}
            </div>
          </button>
        </div>
      `;
    };

    const drawIBoxSection = (data, pipeline) => {
      const campaigns = data.campaigns || [];
      const firstCamp = campaigns[0] || { id: 'CMP-004', name: 'RAMRAJ Festive Collection 2026', brand: 'RAMRAJ' };
      const creativeInfo = resolveCreativeForCampaign(firstCamp, pipeline);
      const isPublished = Boolean(pipeline.creative?.publishedByBoard);

      return `
        ${renderTopSwitcher()}

        <div class="board-minimal-hero-card">
          <div>
            <h1 class="board-hero-title">IBox Section</h1>
            <p class="board-hero-subtitle">Display unit controller and live creative broadcast telemetry for hardware channel <strong>${esc(BOARD_ID)}</strong>.</p>
            <div class="board-hero-specs-row">
              <span class="board-status-dot-pill">● UNIT ONLINE • ${esc(BOARD_ID)}</span>
              <span>Network Status: <strong>${isPublished ? 'Broadcasting Live' : 'Standby Ready'}</strong></span>
            </div>
          </div>
        </div>

        <div class="board-minimal-creative-strip">
          <div style="display:flex;align-items:center;gap:14px;min-width:0">
            <img src="${esc(creativeInfo.imageUrl)}" alt="${esc(firstCamp.brand)}" data-zoom-img="${esc(creativeInfo.imageUrl)}" style="width:84px;height:52px;object-fit:cover;border-radius:8px;border:1px solid #cbd5e1;cursor:pointer;flex-shrink:0" />
            <div style="min-width:0">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <strong style="font-size:13.5px;color:#0f172a">IBox Display Broadcast Feed</strong>
                <span class="signal-status-badge ${isPublished ? 'status-pushed' : 'status-ready'}">${isPublished ? 'LIVE ON NETWORK' : 'READY TO BROADCAST'}</span>
              </div>
              <div style="font-size:12px;color:#64748b;margin-top:2px">
                <strong>${esc(firstCamp.brand)}</strong> • ${esc(creativeInfo.fileName)} • Channel: <code>${esc(BOARD_ID)}</code>
              </div>
            </div>
          </div>
          <button type="button" class="btn-primary btn-sm" data-publish-creative style="background:${isPublished ? '#059669' : '#0f4c81'};white-space:nowrap">
            ${global.icon('send', 14)}
            <span>${isPublished ? '✓ Creative Broadcasted' : 'Publish Creative to Network'}</span>
          </button>
        </div>

        <div class="board-ibox-standby-card">
          <div style="width:46px;height:46px;border-radius:12px;background:#ecfdf5;color:#047857;display:flex;align-items:center;justify-content:center;flex-shrink:0">
            ${global.icon('monitor', 22)}
          </div>
          <div>
            <h3 style="margin:0 0 4px;font-size:15px;color:#0f172a">IBox Section configured &amp; ready for upcoming display hardware controls</h3>
            <p style="margin:0;font-size:13px;color:#64748b;line-height:1.5">Hardware relay triggers, ProofRunner™ iSticker telemetry bindings, and display uptime diagnostics connect through ${esc(BOARD_ID)}.</p>
          </div>
        </div>
      `;
    };

    const drawCampaignNotificationInbox = (data) => {
      const campaigns = data.campaigns || [];
      const seq = S().BOARD_PROCESS_SEQUENCE;

      return `
        ${renderTopSwitcher()}

        <div class="board-minimal-hero-card">
          <div>
            <h1 class="board-hero-title">Stakeholders • Ad Exchange Campaign Notifications</h1>
            <p class="board-hero-subtitle">Select any campaign created via Ad Exchange to open its two-partition sequential workflow (<strong>On Status</strong> &amp; <strong>Process Completed</strong>).</p>
            <div class="board-hero-specs-row">
              <span class="board-status-dot-pill">● LIVE AD EXCHANGE FEED</span>
              <span>Notifications: <strong>${campaigns.length} Campaigns</strong></span>
              <span>•</span>
              <span>Sequence: <strong>Fabricator → Printer → Logistics → Installer → Proof Runner</strong></span>
            </div>
          </div>
        </div>

        <div class="board-campaign-inbox-grid">
          ${campaigns
            .map((c) => {
              const wf = S().ensureBoardWorkflowForCampaign(c, data.agency);
              const stepsList = seq.map((m) => ({ ...m, ...(wf.steps?.[m.role] || {}) }));
              const completedCount = stepsList.filter((s) => s.status === 'completed').length;
              const activeStep = stepsList.find((s) => s.status !== 'completed') || null;
              const jobCode = S().campaignJobCode(c);
              return `
                <div class="board-campaign-notif-card">
                  <div>
                    <div class="board-notif-badges-row">
                      <span class="board-exchange-pill">AD EXCHANGE CAMPAIGN</span>
                      <span class="signal-status-badge ${completedCount === 5 ? 'status-pushed' : 'status-ready'}">${completedCount === 5 ? '5/5 COMPLETED' : `${completedCount}/5 COMPLETED`}</span>
                    </div>
                    <h3 class="board-notif-title">${esc(c.name)}</h3>
                    <div class="board-notif-meta">
                      <div><span>Brand:</span> <strong>${esc(c.brand || '—')}</strong> • <code>${esc(jobCode)}</code></div>
                      <div><span>Created by Agency:</span> <strong>${esc(wf.agencyName)}</strong> <small style="color:#64748b">(${esc(wf.agencyCode)})</small></div>
                      <div><span>Location:</span> <strong>${esc(c.location || 'Chennai')}</strong> • <span>Status:</span> <strong>${esc(c.status || 'Pending')}</strong></div>
                    </div>
                    <div class="board-notif-mini-seq">
                      ${stepsList
                        .map((s) => {
                          const cls = s.status === 'completed' ? 'done' : activeStep && activeStep.role === s.role ? 'active' : 'wait';
                          return `<span class="board-mini-step ${cls}" title="${esc(`${s.processLabel}: ${s.label}`)}">${esc(s.label)}</span>`;
                        })
                        .join('')}
                    </div>
                  </div>
                  <div class="board-notif-footer">
                    <div style="font-size:12px;color:#475569">
                      On Status: <strong style="color:#0f172a">${activeStep ? `${esc(activeStep.processLabel)} • ${esc(activeStep.label)}` : 'All Processes Done'}</strong>
                    </div>
                    <button type="button" class="board-push-action-btn" data-open-board-camp="${esc(c.id)}" style="width:auto;padding:9px 16px;background:#003ba8;color:#fff">
                      <span>Open Workflow</span>
                      ${global.icon('arrow-right', 15)}
                    </button>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `;
    };

    const drawCampaignWorkflow = (data, pipeline) => {
      const campaigns = data.campaigns || [];
      const campaign = getCampaignById(data, selectedCampaignId);
      const wf = S().ensureBoardWorkflowForCampaign(campaign, data.agency);
      const creativeInfo = resolveCreativeForCampaign(campaign, pipeline);
      const seq = S().BOARD_PROCESS_SEQUENCE;
      const stepsList = seq.map((m) => ({ ...m, ...(wf.steps?.[m.role] || {}) }));
      const completedSteps = stepsList.filter((s) => s.status === 'completed');
      const pendingSteps = stepsList.filter((s) => s.status !== 'completed');
      const activeStep = pendingSteps[0] || null;
      const jobCode = S().campaignJobCode(campaign);

      const draftKey = activeStep ? `${campaign.id}:${activeStep.role}` : '';
      const activeSpace1 = activeStep ? (draftStepImages[draftKey]?.[1] || activeStep.space1Image) : null;
      const activeSpace2 = activeStep ? (draftStepImages[draftKey]?.[2] || activeStep.space2Image) : null;
      const activeCopy = activeStep ? (BOARD_ROLE_COPY[activeStep.role] || BOARD_ROLE_COPY.fabricator) : null;
      const hasGeneratedBoth = Boolean(activeSpace1 && activeSpace2);
      const isDispatched = activeStep && activeStep.status === 'dispatched';
      const nextAfterActive = pendingSteps[1] || null;

      return `
        ${renderTopSwitcher()}

        <div class="board-workflow-topbar">
          <button type="button" class="btn-outline-back" data-back-board-inbox>
            ${global.icon('arrow-left', 15)}
            <span>All Campaigns</span>
          </button>
          <label class="board-camp-select-label">
            <span>Campaign:</span>
            <select data-board-camp>
              ${campaigns
                .map((c) => `<option value="${esc(c.id)}" ${c.id === campaign.id ? 'selected' : ''}>${esc(c.name)} (${esc(c.brand)})</option>`)
                .join('')}
            </select>
          </label>
        </div>

        <div class="board-exchange-notif-banner">
          <div style="display:flex;align-items:center;gap:14px;min-width:0;flex:1">
            <img src="${esc(creativeInfo.imageUrl)}" alt="${esc(campaign.brand)}" data-zoom-img="${esc(creativeInfo.imageUrl)}" style="width:92px;height:58px;object-fit:cover;border-radius:10px;border:1px solid #cbd5e1;cursor:pointer;flex-shrink:0" />
            <div style="min-width:0">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">
                <span class="board-exchange-pill">AD EXCHANGE CAMPAIGN NOTIFICATION</span>
                <code>${esc(jobCode)}</code>
              </div>
              <h2 style="margin:0;font-size:18px;font-weight:800;color:#0f172a">${esc(campaign.name)}</h2>
              <div style="font-size:12.5px;color:#475569;margin-top:4px;display:flex;flex-wrap:wrap;gap:10px">
                <span>Brand: <strong style="color:#0f172a">${esc(campaign.brand)}</strong></span>
                <span>•</span>
                <span>Created by Agency: <strong style="color:#003ba8">${esc(wf.agencyName)}</strong> (${esc(wf.agencyCode)})</span>
                <span>•</span>
                <span>Location: <strong style="color:#0f172a">${esc(campaign.location || 'Chennai')}</strong></span>
              </div>
            </div>
          </div>
          <div style="text-align:right;flex-shrink:0">
            <span class="signal-status-badge ${completedSteps.length === 5 ? 'status-pushed' : 'status-ready'}" style="font-size:11.5px;padding:5px 12px">${completedSteps.length} / 5 Processes Completed</span>
          </div>
        </div>

        <div class="board-stepper-bar">
          ${stepsList
            .map((s) => {
              const isDone = s.status === 'completed';
              const isCurrent = activeStep && activeStep.role === s.role;
              const cls = isDone ? 'step-done' : isCurrent ? 'step-active' : 'step-queued';
              const statusTxt = isDone ? '✓ Completed' : isCurrent ? '● On Status' : 'Queued';
              return `
                <div class="board-stepper-item ${cls}">
                  <span class="board-stepper-num">${esc(s.processLabel)}</span>
                  <strong class="board-stepper-role">${esc(s.label)}</strong>
                  <span class="board-stepper-state">${statusTxt}</span>
                </div>
              `;
            })
            .join('')}
        </div>

        <div class="board-two-partitions">
          <section class="board-partition-card">
            <div class="board-partition-header">
              <div style="display:flex;align-items:center;gap:8px">
                ${global.icon('activity', 18)}
                <h3>On Status</h3>
              </div>
              <span class="signal-status-badge ${activeStep ? 'status-ready' : 'status-pushed'}">
                ${activeStep ? `${esc(activeStep.processLabel)} • ${esc(activeStep.label)}` : 'All 5 Processes Completed'}
              </span>
            </div>

            ${
              activeStep
                ? `
                  <div class="board-active-step-card">
                    <div class="board-active-step-head">
                      <div style="display:flex;align-items:center;gap:10px">
                        <div class="board-module-icon-box" style="background:${activeCopy.accentBg};color:${activeCopy.accentColor}">
                          ${global.icon(activeCopy.icon, 19)}
                        </div>
                        <div>
                          <div style="font-size:11px;font-weight:800;color:#003ba8;text-transform:uppercase">${esc(activeStep.processLabel)} of 5</div>
                          <h4 style="margin:0;font-size:16px;font-weight:800;color:#0f172a">${esc(activeStep.label)}</h4>
                          <small style="color:#64748b">${esc(activeStep.partnerHint)}</small>
                        </div>
                      </div>
                      <span class="signal-status-badge ${isDispatched ? 'status-pushed' : 'status-ready'}">
                        ${isDispatched ? `Reflected in ${esc(activeStep.label)} Portal` : 'Awaiting Upload'}
                      </span>
                    </div>

                    <div class="board-dual-preview-grid">
                      <div class="board-dual-slot-box">
                        <div class="board-dual-slot-head">
                          <span class="board-slot-pill s1">SPACE 1</span>
                          <span class="board-slot-state">${activeSpace1 ? '✓ Ready & Reflected' : 'Pending Upload'}</span>
                        </div>
                        <p class="board-dual-slot-title">${esc(activeCopy.s1Title)}</p>
                        <div class="board-dual-slot-frame">
                          ${
                            activeSpace1
                              ? `<img src="${esc(activeSpace1)}" alt="Space 1 Preview" data-zoom-img="${esc(activeSpace1)}" style="cursor:pointer" />`
                              : `<div class="board-dual-slot-empty">${global.icon('image', 22)}<span>Space 1 preview</span></div>`
                          }
                          ${uploadingSlot === 1 ? `<div class="board-slot-spinner">${global.icon('sparkles', 16, 'animate-spin')} <span>Generating Space 1...</span></div>` : ''}
                        </div>
                      </div>

                      <div class="board-dual-slot-box">
                        <div class="board-dual-slot-head">
                          <span class="board-slot-pill s2">SPACE 2</span>
                          <span class="board-slot-state">${activeSpace2 ? '✓ Ready & Reflected' : 'Pending Upload'}</span>
                        </div>
                        <p class="board-dual-slot-title">${esc(activeCopy.s2Title)}</p>
                        <div class="board-dual-slot-frame">
                          ${
                            activeSpace2
                              ? `<img src="${esc(activeSpace2)}" alt="Space 2 Preview" data-zoom-img="${esc(activeSpace2)}" style="cursor:pointer" />`
                              : `<div class="board-dual-slot-empty">${global.icon('image', 22)}<span>Space 2 preview</span></div>`
                          }
                          ${uploadingSlot === 2 ? `<div class="board-slot-spinner">${global.icon('sparkles', 16, 'animate-spin')} <span>Generating Space 2...</span></div>` : ''}
                        </div>
                      </div>
                    </div>

                    <div class="board-upload-action-row">
                      <button type="button" class="board-push-action-btn" data-board-upload-active ${uploadingSlot !== null ? 'disabled' : ''} style="background:#003ba8;color:#fff;flex:1">
                        ${global.icon(uploadingSlot !== null ? 'sparkles' : 'upload', 16, uploadingSlot !== null ? 'animate-spin' : '')}
                        <span>${uploadingSlot !== null ? `Uploading Space ${uploadingSlot}/2...` : hasGeneratedBoth ? 'Re-Upload Images' : 'Upload'}</span>
                      </button>
                    </div>

                    ${
                      isDispatched || hasGeneratedBoth
                        ? `
                          <div class="board-handoff-banner">
                            <div>
                              <strong>Reflected in ${esc(activeStep.label)} Portal</strong>
                              <p>Open ${esc(activeStep.label)} Portal on Main Site, click <strong>Insert Both Images</strong> and then click <strong>Submit</strong> to complete ${esc(activeStep.processLabel)} and move to ${nextAfterActive ? `<strong>${esc(nextAfterActive.processLabel)} (${esc(nextAfterActive.label)})</strong>` : '<strong>Final Completion</strong>'}.</p>
                            </div>
                            <a href="${esc(MAIN_APP_URL)}/partner-login/${esc(activeStep.role)}?campaignId=${encodeURIComponent(campaign.id)}&openJob=1" target="_blank" rel="noopener" class="board-jump-btn" style="white-space:nowrap">
                              <span>Open ${esc(activeStep.label)} Portal</span>
                              ${global.icon('external-link', 14)}
                            </a>
                          </div>
                        `
                        : ''
                    }
                  </div>

                  ${
                    pendingSteps.length > 1
                      ? `
                        <div class="board-queued-list">
                          <div class="board-queued-heading">Up Next in Sequential Pipeline</div>
                          ${pendingSteps
                            .slice(1)
                            .map(
                              (q) => `
                                <div class="board-queued-row">
                                  <div>
                                    <strong>${esc(q.processLabel)}: ${esc(q.label)}</strong>
                                    <span>${esc(q.partnerHint)}</span>
                                  </div>
                                  <span class="board-wait-pill">Waiting for previous process</span>
                                </div>
                              `
                            )
                            .join('')}
                        </div>
                      `
                      : ''
                  }
                `
                : `
                  <div class="board-all-done-card">
                    <div style="width:48px;height:48px;border-radius:999px;background:#d1fae5;color:#047857;display:flex;align-items:center;justify-content:center;margin:0 auto 10px">
                      ${global.icon('check-circle-2', 26)}
                    </div>
                    <h4 style="margin:0 0 6px;font-size:16px;color:#0f172a">All 5 Sequential Processes Completed!</h4>
                    <p style="margin:0 0 14px;font-size:13px;color:#64748b">Fabricator, Printer, Logistics, Installer, and Proof Runner proofs have all been submitted and verified for <strong>${esc(campaign.name)}</strong>.</p>
                    <a href="${esc(MAIN_APP_URL)}/campaigns/${esc(campaign.id)}/monitor" target="_blank" rel="noopener" class="board-jump-btn" style="display:inline-flex">
                      <span>Open Campaign Live Monitor</span>
                      ${global.icon('external-link', 14)}
                    </a>
                  </div>
                `
            }
          </section>

          <section class="board-partition-card">
            <div class="board-partition-header">
              <div style="display:flex;align-items:center;gap:8px">
                ${global.icon('check-circle-2', 18)}
                <h3>Process Completed</h3>
              </div>
              <span class="signal-status-badge status-pushed">${completedSteps.length} / 5 Completed</span>
            </div>

            ${
              completedSteps.length === 0
                ? `
                  <div class="board-completed-empty">
                    ${global.icon('clock', 26)}
                    <strong>No Processes Completed Yet</strong>
                    <p>Start with <strong>Process 1 (Fabricator)</strong> in the On Status partition: click <strong>Upload</strong> to generate &amp; reflect both images, then submit from the Fabricator Portal.</p>
                  </div>
                `
                : `
                  <div class="board-completed-list">
                    ${completedSteps
                      .map((step) => {
                        const rCopy = BOARD_ROLE_COPY[step.role] || BOARD_ROLE_COPY.fabricator;
                        return `
                          <div class="board-completed-step-card">
                            <div class="board-completed-step-head">
                              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                                <span class="signal-status-badge status-pushed">✓ ${esc(step.processLabel)}</span>
                                <strong style="font-size:14px;color:#0f172a">${esc(step.label)}</strong>
                              </div>
                              <span style="font-size:11px;color:#64748b">${esc(step.completedAt || 'Completed')}</span>
                            </div>
                            <div style="font-size:12px;color:#475569;margin-bottom:10px">
                              Completed by <strong>${esc(step.completedBy || step.partnerHint)}</strong>
                            </div>
                            <div class="board-completed-thumbs">
                              ${
                                step.space1Image
                                  ? `<div class="board-completed-thumb">
                                      <img src="${esc(step.space1Image)}" alt="${esc(rCopy.s1Title)}" data-zoom-img="${esc(step.space1Image)}" style="cursor:pointer" />
                                      <span>Space 1</span>
                                    </div>`
                                  : ''
                              }
                              ${
                                step.space2Image
                                  ? `<div class="board-completed-thumb">
                                      <img src="${esc(step.space2Image)}" alt="${esc(rCopy.s2Title)}" data-zoom-img="${esc(step.space2Image)}" style="cursor:pointer" />
                                      <span>Space 2</span>
                                    </div>`
                                  : ''
                              }
                            </div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                `
            }
          </section>
        </div>
      `;
    };

    const draw = () => {
      const data = S().getDemo();
      const pipeline = S().getPipelineState();

      let bodyHtml = '';
      if (activeSection === 'ibox') {
        bodyHtml = drawIBoxSection(data, pipeline);
      } else if (activeSection === 'stakeholders') {
        bodyHtml = selectedCampaignId
          ? drawCampaignWorkflow(data, pipeline)
          : drawCampaignNotificationInbox(data);
      } else {
        bodyHtml = drawHome(data);
      }

      mount.innerHTML = `
        ${
          alertBanner
            ? `<div class="board-signal-alert-banner">
                ${global.icon(uploadingSlot !== null ? 'sparkles' : 'check-circle-2', 17, uploadingSlot !== null ? 'animate-spin' : '')}
                <span>${esc(alertBanner)}</span>
              </div>`
            : ''
        }
        ${bodyHtml}
      `;
      global.refreshIcons(mount);

      mount.querySelectorAll('[data-board-section]').forEach((el) =>
        el.addEventListener('click', () => {
          activeSection = el.getAttribute('data-board-section') || 'home';
          if (activeSection === 'stakeholders' && !el.closest('.board-nav-pills')) {
            selectedCampaignId = '';
          }
          alertBanner = '';
          draw();
        })
      );

      mount.querySelectorAll('[data-open-board-camp]').forEach((btn) =>
        btn.addEventListener('click', () => {
          selectedCampaignId = btn.getAttribute('data-open-board-camp') || '';
          activeSection = 'stakeholders';
          alertBanner = '';
          draw();
        })
      );

      mount.querySelector('[data-back-board-inbox]')?.addEventListener('click', () => {
        selectedCampaignId = '';
        alertBanner = '';
        draw();
      });

      mount.querySelector('[data-board-camp]')?.addEventListener('change', (e) => {
        selectedCampaignId = e.target.value;
        alertBanner = '';
        draw();
      });

      mount.querySelector('[data-publish-creative]')?.addEventListener('click', () => {
        const firstCamp = (data.campaigns || [])[0] || { name: 'RAMRAJ Festive Collection 2026' };
        S().publishCreativeFromBoard(BOARD_ID);
        alertBanner = `Brand creative broadcasted live on IBox (${BOARD_ID}) for ${firstCamp.name}!`;
        draw();
      });

      mount.querySelector('[data-board-upload-active]')?.addEventListener('click', () => {
        const curData = S().getDemo();
        const campaign = getCampaignById(curData, selectedCampaignId);
        const wf = S().ensureBoardWorkflowForCampaign(campaign, curData.agency);
        const seq = S().BOARD_PROCESS_SEQUENCE;
        const stepsList = seq.map((m) => ({ ...m, ...(wf.steps?.[m.role] || {}) }));
        const activeStep = stepsList.find((s) => s.status !== 'completed') || null;
        if (activeStep) {
          handleUploadActiveStep(campaign, activeStep, { name: wf.agencyName, code: wf.agencyCode });
        }
      });

      mount.querySelectorAll('[data-zoom-img]').forEach((img) =>
        img.addEventListener('click', () => UI().showLightbox(img.getAttribute('data-zoom-img'), 'Board Proof Preview'))
      );
    };

    window.addEventListener('taaraa_sync_status', (e) => updateSyncPill(e?.detail));
    window.addEventListener('taaraa_board_workflow_update', draw);
    window.addEventListener('taaraa_board_signal', draw);
    window.addEventListener('taaraa_demo_update', draw);
    window.addEventListener('taaraa_pipeline_sync_event', draw);
    window.addEventListener('taaraa_db_hydrated', draw);
    window.addEventListener('storage', (e) => {
      if (
        e.key === 'taaraa_board_workflow_v1' ||
        e.key === 'taaraa-demo-v2' ||
        (e.key && e.key.startsWith('taaraa_board_signal'))
      ) {
        draw();
      }
    });

    draw();
  }

  document.addEventListener('DOMContentLoaded', initSmartBoardHub);
})(window);
