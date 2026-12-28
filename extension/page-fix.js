(() => {
  'use strict';

  if (window.__ytVolfixInstalled) return;
  window.__ytVolfixInstalled = true;

  const AUDIO_THROTTLE_MS = 30;
  let enabled = true;
  let activeDrag = null;
  let observerScheduled = false;

  const boundVideos = new WeakSet();
  const mirrorMap = new WeakMap(); // slider -> { mirror, fill, knob, player, video, volumePanel }

  function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
  }

  function applyRootAttributes() {
    const root = document.documentElement;
    if (!root) return;
    root.dataset.ytVolfixLoaded = '1';
    root.dataset.ytVolfix = enabled ? 'on' : 'off';
    if (!enabled && activeDrag) {
      cleanupDrag(null);
    }
    if (enabled) {
      ensureAllMirrors();
    }
  }

  function getPlayerContext(target) {
    if (!target || typeof target.closest !== 'function') return null;
    const player = target.closest('.html5-video-player') || document.getElementById('movie_player');
    if (!player) return null;
    const video = player.querySelector('video');
    const volumeArea = target.closest('.ytp-volume-area') || player.querySelector('.ytp-volume-area');
    const volumePanel = target.closest('.ytp-volume-panel') || player.querySelector('.ytp-volume-panel');
    const slider = player.querySelector('.ytp-volume-slider');
    return { player, video, volumeArea, volumePanel, slider };
  }

  function getSliderDimensions(slider, player) {
    const rect = slider.getBoundingClientRect();
    const isBig = Boolean(player && player.classList.contains('ytp-big-mode'));
    const fallbackWidth = isBig ? 78 : 52;
    const width = rect && rect.width > 0 ? rect.width : fallbackWidth;
    const knobSize = isBig ? 18 : 12;
    const travel = Math.max(0, width - knobSize);
    return { width, left: rect ? rect.left : 0, knobSize, travel };
  }

  function renderMirror(mirrorObj, ratio, overrideTravel) {
    if (!mirrorObj) return;
    const r = clamp(ratio, 0, 1);
    let travel = overrideTravel;
    if (typeof travel !== 'number' || !Number.isFinite(travel) || travel < 0) {
      travel = getSliderDimensions(mirrorObj.slider, mirrorObj.player).travel;
    }
    const x = r * travel;
    mirrorObj.fill.style.transform = `scaleX(${r}) translateZ(0)`;
    mirrorObj.knob.style.transform = `translate3d(${x}px, 0, 0)`;
  }

  function getCurrentVolumeRatio(player, video) {
    if (video) {
      if (video.muted) return 0;
      if (Number.isFinite(video.volume)) return clamp(video.volume, 0, 1);
    }
    if (player) {
      try {
        if (typeof player.isMuted === 'function' && player.isMuted()) return 0;
        if (typeof player.getVolume === 'function') {
          const v = player.getVolume();
          if (Number.isFinite(v)) return clamp(v / 100, 0, 1);
        }
      } catch (_) {
        // Ignore player API read errors
      }
    }
    return 1;
  }

  function syncPlayerMirrors(player) {
    if (!player) return;
    const slider = player.querySelector('.ytp-volume-slider');
    if (!slider) return;
    const mirrorObj = ensureMirrorForSlider(slider, player);
    if (!mirrorObj) return;
    if (activeDrag && activeDrag.slider === slider) return;
    const video = player.querySelector('video');
    mirrorObj.video = video;
    const ratio = getCurrentVolumeRatio(player, video);
    renderMirror(mirrorObj, ratio);
  }

  function bindVideoEvents(video, player) {
    if (!video || boundVideos.has(video)) return;
    boundVideos.add(video);
    const onSync = () => syncPlayerMirrors(player);
    video.addEventListener('volumechange', onSync, { passive: true });
    video.addEventListener('loadedmetadata', onSync, { passive: true });
    video.addEventListener('play', onSync, { passive: true });
  }

  function ensureMirrorForSlider(slider, knownPlayer) {
    if (!slider) return null;
    const player = knownPlayer || slider.closest('.html5-video-player') || document.getElementById('movie_player');
    const video = player ? player.querySelector('video') : null;
    const volumePanel = player ? player.querySelector('.ytp-volume-panel') : null;

    if (video && player) {
      bindVideoEvents(video, player);
    }

    let existing = mirrorMap.get(slider);
    if (existing && existing.mirror && existing.mirror.isConnected) {
      existing.player = player;
      existing.video = video;
      existing.volumePanel = volumePanel;
      return existing;
    }

    // Reuse DOM node if already present
    let mirror = slider.querySelector('.yt-volfix-mirror');
    let fill;
    let knob;
    if (!mirror) {
      mirror = document.createElement('div');
      mirror.className = 'yt-volfix-mirror';
      mirror.setAttribute('aria-hidden', 'true');

      const rail = document.createElement('div');
      rail.className = 'yt-volfix-rail';

      fill = document.createElement('div');
      fill.className = 'yt-volfix-fill';
      rail.appendChild(fill);

      knob = document.createElement('div');
      knob.className = 'yt-volfix-knob';

      mirror.appendChild(rail);
      mirror.appendChild(knob);
      slider.appendChild(mirror);
    } else {
      fill = mirror.querySelector('.yt-volfix-fill');
      knob = mirror.querySelector('.yt-volfix-knob');
    }

    if (!fill || !knob) return null;

    existing = { mirror, fill, knob, slider, player, video, volumePanel };
    mirrorMap.set(slider, existing);

    const ratio = getCurrentVolumeRatio(player, video);
    renderMirror(existing, ratio);
    return existing;
  }

  function ensureAllMirrors() {
    const sliders = document.querySelectorAll('.ytp-volume-slider');
    for (const slider of sliders) {
      const player = slider.closest('.html5-video-player') || document.getElementById('movie_player');
      const m = ensureMirrorForSlider(slider, player);
      if (m && !(activeDrag && activeDrag.slider === slider)) {
        renderMirror(m, getCurrentVolumeRatio(m.player, m.video));
      }
    }
  }

  function scheduleEnsureAllMirrors() {
    if (observerScheduled) return;
    observerScheduled = true;
    window.requestAnimationFrame(() => {
      observerScheduled = false;
      ensureAllMirrors();
    });
  }

  function applyAudioVolume(video, ratio) {
    if (!video) return;
    const clamped = clamp(ratio, 0, 1);
    try {
      video.volume = clamped;
      video.muted = clamped === 0;
    } catch (_) {
      // Ignore transient media errors
    }
  }

  function syncPlayerState(player, ratio) {
    if (!player) return;
    const pct = Math.round(clamp(ratio, 0, 1) * 100);
    try {
      if (pct === 0) {
        if (typeof player.setVolume === 'function') player.setVolume(0);
        if (typeof player.mute === 'function') player.mute();
      } else {
        if (typeof player.unMute === 'function') player.unMute();
        if (typeof player.setVolume === 'function') player.setVolume(pct);
      }
    } catch (_) {
      // Fallback already applied to video.volume
    }
  }

  function updateAria(volumePanel, ratio) {
    if (!volumePanel) return;
    const pct = Math.round(clamp(ratio, 0, 1) * 100);
    volumePanel.setAttribute('aria-valuenow', String(pct));
    volumePanel.setAttribute('aria-valuetext', `${pct}% volume`);
  }

  function ratioFromClientX(drag, clientX) {
    const rawX = clientX - drag.sliderLeft - drag.knobSize / 2;
    const clampedX = clamp(rawX, 0, drag.travel);
    return drag.travel > 0 ? clampedX / drag.travel : 0;
  }

  function scheduleMirrorUpdate(drag, ratio) {
    drag.pendingRatio = ratio;
    if (drag.rafId !== null) return;
    drag.rafId = window.requestAnimationFrame(() => {
      drag.rafId = null;
      renderMirror(drag.mirrorObj, drag.pendingRatio, drag.travel);
      updateAria(drag.volumePanel, drag.pendingRatio);
    });
  }

  function scheduleAudioUpdate(drag, ratio) {
    const now = performance.now();
    const elapsed = now - drag.lastAudioTs;
    if (elapsed >= AUDIO_THROTTLE_MS) {
      if (drag.trailingTimer !== null) {
        window.clearTimeout(drag.trailingTimer);
        drag.trailingTimer = null;
      }
      drag.lastAudioTs = now;
      applyAudioVolume(drag.video, ratio);
      return;
    }
    if (drag.trailingTimer === null) {
      drag.trailingTimer = window.setTimeout(() => {
        if (!activeDrag || activeDrag !== drag) return;
        drag.trailingTimer = null;
        drag.lastAudioTs = performance.now();
        applyAudioVolume(drag.video, drag.lastRatio);
      }, Math.max(8, AUDIO_THROTTLE_MS - elapsed));
    }
  }

  function applyMove(clientX) {
    if (!activeDrag) return;
    const ratio = ratioFromClientX(activeDrag, clientX);
    activeDrag.lastRatio = ratio;
    scheduleMirrorUpdate(activeDrag, ratio);
    scheduleAudioUpdate(activeDrag, ratio);
  }

  function cleanupDrag(finalClientX) {
    if (!activeDrag) return;
    const drag = activeDrag;
    activeDrag = null;

    if (drag.rafId !== null) {
      window.cancelAnimationFrame(drag.rafId);
      drag.rafId = null;
    }
    if (drag.trailingTimer !== null) {
      window.clearTimeout(drag.trailingTimer);
      drag.trailingTimer = null;
    }

    try {
      if (drag.mode === 'pointer') {
        window.removeEventListener('pointermove', onPointerMove, true);
        window.removeEventListener('pointerup', onPointerUp, true);
        window.removeEventListener('pointercancel', onPointerCancel, true);
        if (drag.captureTarget && drag.pointerId !== null && typeof drag.captureTarget.releasePointerCapture === 'function') {
          if (drag.captureTarget.hasPointerCapture && drag.captureTarget.hasPointerCapture(drag.pointerId)) {
            drag.captureTarget.releasePointerCapture(drag.pointerId);
          }
        }
      } else {
        window.removeEventListener('mousemove', onMouseMove, true);
        window.removeEventListener('mouseup', onMouseUp, true);
      }
      window.removeEventListener('blur', onWindowBlur, true);
    } catch (_) {
      // Ignore cleanup errors
    }

    try {
      document.documentElement.classList.remove('yt-volfix-dragging');
      if (drag.player) drag.player.classList.remove('yt-volfix-dragging');
      if (drag.volumeArea) drag.volumeArea.classList.remove('yt-volfix-dragging');
    } catch (_) {
      // Ignore class removal errors
    }

    if (typeof finalClientX === 'number' && Number.isFinite(finalClientX)) {
      drag.lastRatio = ratioFromClientX(drag, finalClientX);
    }

    renderMirror(drag.mirrorObj, drag.lastRatio, drag.travel);
    updateAria(drag.volumePanel, drag.lastRatio);
    applyAudioVolume(drag.video, drag.lastRatio);
    syncPlayerState(drag.player, drag.lastRatio);
  }

  function onPointerMove(e) {
    if (!activeDrag || activeDrag.mode !== 'pointer') return;
    if (activeDrag.pointerId !== null && e.pointerId !== activeDrag.pointerId) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    applyMove(e.clientX);
  }

  function onPointerUp(e) {
    if (!activeDrag || activeDrag.mode !== 'pointer') return;
    if (activeDrag.pointerId !== null && e.pointerId !== activeDrag.pointerId) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    cleanupDrag(e.clientX);
  }

  function onPointerCancel(e) {
    if (!activeDrag || activeDrag.mode !== 'pointer') return;
    if (activeDrag.pointerId !== null && e.pointerId !== activeDrag.pointerId) return;
    cleanupDrag(null);
  }

  function onMouseMove(e) {
    if (!activeDrag || activeDrag.mode !== 'mouse') return;
    e.stopImmediatePropagation();
    e.preventDefault();
    applyMove(e.clientX);
  }

  function onMouseUp(e) {
    if (!activeDrag || activeDrag.mode !== 'mouse') return;
    e.stopImmediatePropagation();
    e.preventDefault();
    cleanupDrag(e.clientX);
  }

  function onWindowBlur() {
    cleanupDrag(null);
  }

  function startDrag(e, mode) {
    if (!enabled) return;
    if (!e.isTrusted || e.button !== 0) return;

    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;
    const panelHit = target.closest('.ytp-volume-panel');
    if (!panelHit) return;

    const ctx = getPlayerContext(panelHit);
    if (!ctx || !ctx.video || !ctx.slider) return;

    const mirrorObj = ensureMirrorForSlider(ctx.slider, ctx.player);
    if (!mirrorObj) return;

    document.documentElement.classList.add('yt-volfix-dragging');
    ctx.player.classList.add('yt-volfix-dragging');
    if (ctx.volumeArea) ctx.volumeArea.classList.add('yt-volfix-dragging');

    const dims = getSliderDimensions(ctx.slider, ctx.player);
    if (dims.travel <= 0) {
      document.documentElement.classList.remove('yt-volfix-dragging');
      ctx.player.classList.remove('yt-volfix-dragging');
      if (ctx.volumeArea) ctx.volumeArea.classList.remove('yt-volfix-dragging');
      return;
    }

    if (activeDrag) cleanupDrag(null);

    e.stopImmediatePropagation();
    e.preventDefault();

    activeDrag = {
      mode,
      pointerId: mode === 'pointer' ? e.pointerId : null,
      captureTarget: mode === 'pointer' ? panelHit : null,
      player: ctx.player,
      video: ctx.video,
      volumeArea: ctx.volumeArea,
      volumePanel: ctx.volumePanel,
      slider: ctx.slider,
      mirrorObj,
      sliderLeft: dims.left,
      knobSize: dims.knobSize,
      travel: dims.travel,
      lastRatio: getCurrentVolumeRatio(ctx.player, ctx.video),
      lastAudioTs: 0,
      rafId: null,
      trailingTimer: null,
      pendingRatio: 0,
    };

    try {
      if (mode === 'pointer' && typeof panelHit.setPointerCapture === 'function') {
        panelHit.setPointerCapture(e.pointerId);
      }
    } catch (_) {
      // Ignore pointer capture errors
    }

    if (mode === 'pointer') {
      window.addEventListener('pointermove', onPointerMove, { capture: true, passive: false });
      window.addEventListener('pointerup', onPointerUp, { capture: true, passive: false });
      window.addEventListener('pointercancel', onPointerCancel, { capture: true, passive: false });
    } else {
      window.addEventListener('mousemove', onMouseMove, { capture: true, passive: false });
      window.addEventListener('mouseup', onMouseUp, { capture: true, passive: false });
    }
    window.addEventListener('blur', onWindowBlur, true);

    applyMove(e.clientX);
  }

  function onPointerDown(e) {
    startDrag(e, 'pointer');
  }

  function onMouseDown(e) {
    if (activeDrag && activeDrag.mode === 'pointer') {
      if (e.target && typeof e.target.closest === 'function' && e.target.closest('.ytp-volume-panel')) {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
      return;
    }
    startDrag(e, 'mouse');
  }

  function onMessage(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.type !== 'YT_VOLFIX_CONFIG') return;
    if (typeof data.enabled === 'boolean') {
      enabled = data.enabled;
    } else if (data.config && typeof data.config.enabled === 'boolean') {
      enabled = data.config.enabled;
    }
    applyRootAttributes();
  }

  function startObserver() {
    if (document.documentElement) {
      const mo = new MutationObserver(() => {
        if (enabled) scheduleEnsureAllMirrors();
      });
      mo.observe(document.documentElement, { childList: true, subtree: true });
    }
    window.addEventListener('yt-navigate-finish', scheduleEnsureAllMirrors, { passive: true });
    window.addEventListener('fullscreenchange', scheduleEnsureAllMirrors, { passive: true });
    window.addEventListener('resize', scheduleEnsureAllMirrors, { passive: true });
    // Keep mirror aligned when hovering the volume area so expansion width is accurate
    document.addEventListener(
      'pointerenter',
      (e) => {
        if (!enabled) return;
        const target = e.target;
        if (target && typeof target.closest === 'function') {
          const area = target.closest('.ytp-volume-area');
          if (area) {
            const player = area.closest('.html5-video-player') || document.getElementById('movie_player');
            if (player) {
              window.setTimeout(() => syncPlayerMirrors(player), 220);
              syncPlayerMirrors(player);
            }
          }
        }
      },
      { capture: true, passive: true }
    );
  }

  document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: false });
  document.addEventListener('mousedown', onMouseDown, { capture: true, passive: false });
  window.addEventListener('message', onMessage, false);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      applyRootAttributes();
      startObserver();
    });
  } else {
    applyRootAttributes();
    startObserver();
  }

  window.postMessage({ type: 'YT_VOLFIX_READY' }, window.location.origin || '*');
})();
