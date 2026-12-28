(() => {
  'use strict';

  const api = typeof browser !== 'undefined' ? browser : chrome;
  const DEFAULT_ENABLED = true;

  const enabledEl = document.getElementById('enabled');
  const statusBadgeEl = document.getElementById('statusBadge');

  function render(enabled) {
    const isOn = Boolean(enabled);
    enabledEl.checked = isOn;
    statusBadgeEl.textContent = isOn ? 'On' : 'Off';
    statusBadgeEl.classList.toggle('off', !isOn);
  }

  function saveAndBroadcast() {
    const enabled = enabledEl.checked;
    render(enabled);
    try {
      api.storage.local.set({ enabled });
    } catch (_) {
      // Ignore storage errors
    }
    try {
      if (api.tabs && typeof api.tabs.query === 'function') {
        const q = api.tabs.query({ url: '*://*.youtube.com/*' });
        if (q && typeof q.then === 'function') {
          q.then((tabs) => {
            for (const tab of tabs) {
              if (tab.id != null) {
                api.tabs.sendMessage(tab.id, { type: 'YT_VOLFIX_SET_CONFIG', enabled }).catch(() => {});
              }
            }
          }).catch(() => {});
        }
      }
    } catch (_) {
      // Ignore messaging errors
    }
  }

  function loadInitial() {
    try {
      const p = api.storage.local.get({ enabled: DEFAULT_ENABLED });
      if (p && typeof p.then === 'function') {
        p.then((stored) => render(stored ? stored.enabled : DEFAULT_ENABLED)).catch(() => render(DEFAULT_ENABLED));
      } else {
        api.storage.local.get({ enabled: DEFAULT_ENABLED }, (stored) => {
          render(stored ? stored.enabled : DEFAULT_ENABLED);
        });
      }
    } catch (_) {
      render(DEFAULT_ENABLED);
    }
  }

  enabledEl.addEventListener('change', saveAndBroadcast);
  loadInitial();
})();
