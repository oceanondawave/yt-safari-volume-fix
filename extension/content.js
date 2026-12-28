(() => {
  'use strict';

  const api = typeof browser !== 'undefined' ? browser : chrome;
  let currentEnabled = true;

  function syncAttributes(enabled) {
    const root = document.documentElement;
    if (!root) return;
    root.dataset.ytVolfix = enabled ? 'on' : 'off';
  }

  function postConfig(enabled) {
    currentEnabled = Boolean(enabled);
    syncAttributes(currentEnabled);
    window.postMessage(
      {
        type: 'YT_VOLFIX_CONFIG',
        enabled: currentEnabled,
      },
      window.location.origin || '*'
    );
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.data && event.data.type === 'YT_VOLFIX_READY') {
      postConfig(currentEnabled);
    }
  });

  syncAttributes(currentEnabled);
  postConfig(currentEnabled);

  try {
    const maybePromise = api.storage.local.get({ enabled: true });
    if (maybePromise && typeof maybePromise.then === 'function') {
      maybePromise.then((stored) => postConfig(stored ? stored.enabled : true)).catch(() => {});
    } else {
      api.storage.local.get({ enabled: true }, (stored) => {
        if (stored) postConfig(stored.enabled);
      });
    }
  } catch (_) {
    // Ignore storage read errors
  }

  try {
    api.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes.enabled && Object.prototype.hasOwnProperty.call(changes.enabled, 'newValue')) {
        postConfig(changes.enabled.newValue);
      }
    });
  } catch (_) {
    // Ignore listener errors
  }

  try {
    api.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === 'YT_VOLFIX_SET_CONFIG' && typeof msg.enabled === 'boolean') {
        postConfig(msg.enabled);
      }
    });
  } catch (_) {
    // Ignore listener errors
  }
})();
