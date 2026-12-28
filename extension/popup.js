(() => {
  'use strict';

  const api = typeof browser !== 'undefined' ? browser : chrome;
  const DEFAULT_CONFIG = { enabled: true, perfFixEnabled: true };
  const MANIFEST_VERSION =
    (api.runtime &&
      typeof api.runtime.getManifest === 'function' &&
      api.runtime.getManifest().version) ||
    '1.3.0';

  const versionTagEl = document.getElementById('versionTag');
  const enabledEl = document.getElementById('enabled');
  const perfFixEl = document.getElementById('perfFixEnabled');
  const statusBadgeEl = document.getElementById('statusBadge');
  const starRepoLinkEl = document.getElementById('starRepoLink');

  function render(cfg) {
    const enabled = Boolean(cfg && cfg.enabled);
    const perfFixEnabled = Boolean(cfg && cfg.perfFixEnabled);
    enabledEl.checked = enabled;
    perfFixEl.checked = perfFixEnabled;

    const count = (enabled ? 1 : 0) + (perfFixEnabled ? 1 : 0);
    if (count === 2) {
      statusBadgeEl.textContent = 'On';
      statusBadgeEl.classList.remove('off');
    } else if (count === 1) {
      statusBadgeEl.textContent = '1 On';
      statusBadgeEl.classList.remove('off');
    } else {
      statusBadgeEl.textContent = 'Off';
      statusBadgeEl.classList.add('off');
    }
  }

  function broadcastToTabs(msg) {
    try {
      if (!api.tabs || typeof api.tabs.query !== 'function') return;
      const sendTo = (tabs) => {
        if (!Array.isArray(tabs)) return;
        for (const tab of tabs) {
          if (tab.id != null) {
            try {
              const res = api.tabs.sendMessage(tab.id, msg);
              if (res && typeof res.catch === 'function') {
                res.catch(() => {});
              }
            } catch (_) {
              // Ignore tab messaging errors
            }
          }
        }
      };
      const q = api.tabs.query({ url: '*://*.youtube.com/*' });
      if (q && typeof q.then === 'function') {
        q.then(sendTo).catch(() => {});
      } else {
        api.tabs.query({ url: '*://*.youtube.com/*' }, sendTo);
      }
    } catch (_) {
      // Ignore messaging errors
    }
  }

  function saveAndBroadcast() {
    const cfg = {
      enabled: enabledEl.checked,
      perfFixEnabled: perfFixEl.checked,
    };
    render(cfg);
    try {
      api.storage.local.set(cfg);
    } catch (_) {
      // Ignore storage errors
    }
    broadcastToTabs({
      type: 'YT_VOLFIX_SET_CONFIG',
      enabled: cfg.enabled,
      perfFixEnabled: cfg.perfFixEnabled,
    });
  }

  function loadInitial() {
    try {
      const p = api.storage.local.get(DEFAULT_CONFIG);
      if (p && typeof p.then === 'function') {
        p.then((stored) => render(stored || DEFAULT_CONFIG)).catch(() => render(DEFAULT_CONFIG));
      } else {
        api.storage.local.get(DEFAULT_CONFIG, (stored) => {
          render(stored || DEFAULT_CONFIG);
        });
      }
    } catch (_) {
      render(DEFAULT_CONFIG);
    }
  }

  if (versionTagEl) {
    versionTagEl.textContent = `v${MANIFEST_VERSION}`;
  }
  if (starRepoLinkEl) {
    starRepoLinkEl.addEventListener('click', (e) => {
      const url = starRepoLinkEl.getAttribute('href');
      if (!url) return;
      if (api.tabs && typeof api.tabs.create === 'function') {
        e.preventDefault();
        try {
          const res = api.tabs.create({ url });
          if (res && typeof res.catch === 'function') {
            res.catch(() => {});
          }
        } catch (_) {
          // Ignore tab open errors
        }
      }
    });
  }
  enabledEl.addEventListener('change', saveAndBroadcast);
  perfFixEl.addEventListener('change', saveAndBroadcast);
  loadInitial();
})();
