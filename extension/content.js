(() => {
  'use strict';

  const api = typeof browser !== 'undefined' ? browser : chrome;
  const DEFAULT_CONFIG = { enabled: true, perfFixEnabled: true };
  let currentConfig = { ...DEFAULT_CONFIG };

  function syncAttributes(cfg) {
    const root = document.documentElement;
    if (!root) return;
    root.dataset.ytVolfix = cfg.enabled ? 'on' : 'off';
    root.dataset.ytPerffix = cfg.perfFixEnabled ? 'on' : 'off';
  }

  function postConfig(partial) {
    if (typeof partial === 'boolean') {
      currentConfig.enabled = partial;
    } else if (partial && typeof partial === 'object') {
      if (typeof partial.enabled === 'boolean') {
        currentConfig.enabled = partial.enabled;
      }
      if (typeof partial.perfFixEnabled === 'boolean') {
        currentConfig.perfFixEnabled = partial.perfFixEnabled;
      }
    }
    syncAttributes(currentConfig);
    window.postMessage(
      {
        type: 'YT_VOLFIX_CONFIG',
        enabled: currentConfig.enabled,
        perfFixEnabled: currentConfig.perfFixEnabled,
      },
      window.location.origin || '*'
    );
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.type === 'YT_VOLFIX_READY') {
      postConfig(currentConfig);
    }
  });

  syncAttributes(currentConfig);
  postConfig(currentConfig);

  try {
    const maybePromise = api.storage.local.get(DEFAULT_CONFIG);
    if (maybePromise && typeof maybePromise.then === 'function') {
      maybePromise
        .then((stored) => postConfig(stored || DEFAULT_CONFIG))
        .catch(() => {});
    } else {
      api.storage.local.get(DEFAULT_CONFIG, (stored) => {
        if (stored) postConfig(stored);
      });
    }
  } catch (_) {
    // Ignore storage read errors
  }

  try {
    api.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      const patch = {};
      if (changes.enabled && Object.prototype.hasOwnProperty.call(changes.enabled, 'newValue')) {
        patch.enabled = changes.enabled.newValue;
      }
      if (
        changes.perfFixEnabled &&
        Object.prototype.hasOwnProperty.call(changes.perfFixEnabled, 'newValue')
      ) {
        patch.perfFixEnabled = changes.perfFixEnabled.newValue;
      }
      if (Object.keys(patch).length > 0) {
        postConfig(patch);
      }
    });
  } catch (_) {
    // Ignore listener errors
  }

  try {
    api.runtime.onMessage.addListener((msg) => {
      if (!msg || msg.type !== 'YT_VOLFIX_SET_CONFIG') return;
      const patch = {};
      if (typeof msg.enabled === 'boolean') {
        patch.enabled = msg.enabled;
      }
      if (typeof msg.perfFixEnabled === 'boolean') {
        patch.perfFixEnabled = msg.perfFixEnabled;
      }
      if (Object.keys(patch).length > 0) {
        postConfig(patch);
      }
    });
  } catch (_) {
    // Ignore listener errors
  }
})();
