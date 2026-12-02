/* TAARAA OS Standalone Board UI Helpers: Modals, Lightbox, Safe Menu Stub */
(function (global) {
  const S = () => global.TaaraaStore;
  const esc = (v) => S().escapeHtml(v);

  function mountAllScreensMenu(_container) {
    // Standalone Board Hub uses direct header links instead of multi-module menu.
  }

  function getModalRoot() {
    let root = document.getElementById('taaraa-modal-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'taaraa-modal-root';
      document.body.appendChild(root);
    }
    return root;
  }

  function closeModal() {
    const root = document.getElementById('taaraa-modal-root');
    if (root) root.innerHTML = '';
  }

  function showModal(opts) {
    const root = getModalRoot();
    root.innerHTML = `
      <div class="modal-backdrop" data-modal-backdrop>
        <div class="modal ${opts.wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(opts.title)}">
          <div class="modal-top">
            <h2>${esc(opts.title)}</h2>
            <button type="button" class="btn-ghost icon-button" aria-label="Close" data-modal-close>${global.icon('x', 18)}</button>
          </div>
          <div data-modal-body>${opts.bodyHtml || ''}</div>
        </div>
      </div>
    `;
    global.refreshIcons(root);
    const backdrop = root.querySelector('[data-modal-backdrop]');
    const doClose = () => {
      closeModal();
      if (opts.onClose) opts.onClose();
    };
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) doClose();
    });
    root.querySelector('[data-modal-close]').addEventListener('click', doClose);
    if (opts.onMount) opts.onMount(root.querySelector('[data-modal-body]'), doClose);
    return doClose;
  }

  function showSuccessModal(opts) {
    const buttons =
      opts.buttonsHtml ||
      '<button type="button" class="btn-primary" data-success-done>Done</button>';
    const bodyHtml = `
      <div class="success-body">
        <div class="success-mark">${global.icon('check', 27)}</div>
        <h3>${esc(opts.title)}</h3>
        <p>${esc(opts.description)}</p>
        <div class="actions center">${buttons}</div>
      </div>
    `;
    showModal({
      title: opts.title,
      bodyHtml,
      onClose: opts.onClose,
      onMount: (body, doClose) => {
        body.querySelectorAll('[data-success-done]').forEach((b) =>
          b.addEventListener('click', () => {
            closeModal();
            if (opts.onClose) opts.onClose();
          })
        );
        if (opts.onMount) opts.onMount(body, doClose);
      },
    });
  }

  function showLightbox(url, title, subtitle, note) {
    const root = getModalRoot();
    const isRemoteUrl = url && (url.startsWith('https://') || url.startsWith('http://') || url.startsWith('/media/'));
    root.innerHTML = `
      <div style="position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.75);display:flex;align-items:center;justify-content:center;padding:16px" data-lightbox-bg>
        <div style="background:#fff;border-radius:16px;max-width:52rem;width:100%;max-height:90vh;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,0.3);border:1px solid #e2e8f0" data-lightbox-box>
          <div style="padding:14px 16px;border-bottom:1px solid #e2e8f0;display:flex;align-items:center;justify-content:space-between;gap:12px">
            <div>
              <strong style="font-size:14px;color:#0f172a;display:block">${esc(title || 'Verified Proof Preview')}</strong>
              ${subtitle ? `<span style="font-size:12px;color:#64748b">${esc(subtitle)}</span>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              ${
                isRemoteUrl
                  ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;font-size:12px;font-weight:700;background:#f0f9ff;color:#0369a1;border:1px solid #bae6fd;border-radius:8px;text-decoration:none"><span>Open Full Image</span> ${global.icon('external-link', 11)}</a>`
                  : ''
              }
              <button type="button" style="padding:6px;border-radius:8px;border:0;background:#f1f5f9;color:#475569;cursor:pointer" data-lightbox-close>${global.icon('x', 18)}</button>
            </div>
          </div>
          <div style="background:#f1f5f9;display:flex;align-items:center;justify-content:center;max-height:65vh;overflow:auto;padding:12px">
            <img src="${esc(url)}" alt="${esc(title || 'Preview')}" style="max-width:100%;max-height:60vh;object-fit:contain;border-radius:8px" />
          </div>
          ${note ? `<div style="padding:12px 16px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#475569"><strong>Audit Details:</strong> ${esc(note)}</div>` : ''}
        </div>
      </div>
    `;
    global.refreshIcons(root);
    root.querySelector('[data-lightbox-bg]').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) root.innerHTML = '';
    });
    root.querySelector('[data-lightbox-close]').addEventListener('click', () => {
      root.innerHTML = '';
    });
  }

  global.TaaraaUI = {
    mountAllScreensMenu,
    closeModal,
    showModal,
    showSuccessModal,
    showLightbox,
  };
})(window);
