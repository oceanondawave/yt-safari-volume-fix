(() => {
  'use strict';

  if (window.__ytVolfixInstalled) return;
  window.__ytVolfixInstalled = true;

  const SCRIPT_VERSION = '1.3.0';
  const AUDIO_THROTTLE_MS = 30;
  const SCROLL_IDLE_MS = 140;
  const IO_MAX_DEFER_MS = 400;
  const PREDECODE_MAX_PER_SLICE = 16;
  const THROTTLE_SCROLL_MS = 100;
  const THROTTLE_SCROLL_TRAILING_MS = 120;
  const SCHEDULER_REPAUSE_MS = 250;
  const PASSIVE_EVENTS = new Set([
    'wheel',
    'mousewheel',
    'DOMMouseScroll',
    'touchstart',
    'touchmove',
    'scroll',
  ]);
  const EXCLUDED_INTERACTIVE_SELECTOR =
    '#movie_player, .html5-video-player, .ytp-volume-panel, tp-yt-paper-dialog, ytd-popup-container, yt-live-chat-app, input, textarea';
  const TRACKED_SLIDER_SELECTOR = '.ytp-volume-slider, .html5-video-player, video';
  const HOVER_SUPPRESS_SELECTOR =
    'ytd-thumbnail, yt-thumbnail-view-model, ytd-rich-item-renderer, yt-lockup-view-model, ytd-compact-video-renderer, ytd-video-renderer, ytd-comment-thread-renderer, ytd-comment-view-model, ytd-playlist-panel-video-renderer, ytd-playlist-video-renderer, ytd-transcript-segment-renderer';

  const origAddEventListener =
    typeof EventTarget !== 'undefined' &&
    EventTarget.prototype &&
    typeof EventTarget.prototype.addEventListener === 'function'
      ? EventTarget.prototype.addEventListener
      : null;
  const origRemoveEventListener =
    typeof EventTarget !== 'undefined' &&
    EventTarget.prototype &&
    typeof EventTarget.prototype.removeEventListener === 'function'
      ? EventTarget.prototype.removeEventListener
      : null;

  function addInternalListener(target, type, listener, options) {
    if (!target) return;
    if (origAddEventListener) {
      origAddEventListener.call(target, type, listener, options);
    } else if (typeof target.addEventListener === 'function') {
      target.addEventListener(type, listener, options);
    }
  }

  function removeInternalListener(target, type, listener, options) {
    if (!target) return;
    if (origRemoveEventListener) {
      origRemoveEventListener.call(target, type, listener, options);
    } else if (typeof target.removeEventListener === 'function') {
      target.removeEventListener(type, listener, options);
    }
  }

  let enabled = true;
  let perfFixEnabled = true;
  let activeDrag = null;
  let observerScheduled = false;
  let pendingRemeasure = false;

  let drawImagePatched = false;
  let eventTargetPatched = false;
  let ioPatched = false;
  let scrollListenerBound = false;
  let hoverSuppressBound = false;
  let resumeListenersBound = false;
  let isScrolling = false;
  let scrollTimer = null;
  let ioSafetyTimer = null;
  let asyncDecodeScheduled = false;
  let deferredAsyncDecode = false;

  let schedulerPausedByUs = false;
  let lastSchedulerPauseTs = 0;

  const listenerRegistry = new WeakMap(); // target -> Map<string, WeakMap<object, Function>>
  const deferredIoSet = new Set();
  const predecodedImgs = new WeakSet();

  const boundVideos = new WeakSet();
  const mirrorMap = new WeakMap(); // slider -> { mirror, fill, knob, slider, player, video, volumePanel, cachedTravel }
  const trackedSliders = new Set();
  const cinematicsCanvasCache = new WeakMap(); // HTMLCanvasElement -> boolean

  function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
  }

  function isCinematicsCanvas(canvas) {
    if (!canvas) return false;
    if (cinematicsCanvasCache.has(canvas)) {
      return cinematicsCanvasCache.get(canvas);
    }
    if (canvas.classList && canvas.classList.contains('ytp-cinematics-canvas')) {
      cinematicsCanvasCache.set(canvas, true);
      return true;
    }
    const isCinematics =
      typeof canvas.closest === 'function' &&
      Boolean(canvas.closest('#cinematics, #cinematics-container'));
    if (isCinematics || canvas.isConnected) {
      cinematicsCanvasCache.set(canvas, isCinematics);
    }
    return isCinematics;
  }

  function patchCanvasDrawImage() {
    if (drawImagePatched) return;
    if (
      typeof CanvasRenderingContext2D === 'undefined' ||
      !CanvasRenderingContext2D.prototype ||
      typeof CanvasRenderingContext2D.prototype.drawImage !== 'function'
    ) {
      return;
    }
    drawImagePatched = true;
    const origDrawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function patchedDrawImage() {
      if (perfFixEnabled && this && this.canvas && isCinematicsCanvas(this.canvas)) {
        return;
      }
      return origDrawImage.apply(this, arguments);
    };
  }

  function flushDeferredIntersectionObservers() {
    if (ioSafetyTimer !== null) {
      window.clearTimeout(ioSafetyTimer);
      ioSafetyTimer = null;
    }
    if (deferredIoSet.size === 0) return;
    const states = Array.from(deferredIoSet);
    deferredIoSet.clear();
    for (const state of states) {
      if (state.disconnected || state.pendingMap.size === 0) continue;
      const entries = Array.from(state.pendingMap.values());
      state.pendingMap.clear();
      try {
        state.callback.call(state.observer, entries, state.observer);
      } catch (_) {
        // Ignore observer callback errors
      }
    }
  }

  function patchIntersectionObserver() {
    if (ioPatched || typeof window.IntersectionObserver !== 'function') return;
    ioPatched = true;
    const OrigIO = window.IntersectionObserver;

    function PatchedIntersectionObserver(callback, options) {
      const state = {
        observer: null,
        callback,
        pendingMap: new Map(),
        disconnected: false,
      };
      const wrappedCallback = (entries, observer) => {
        state.observer = observer;
        if (!perfFixEnabled || !isScrolling || state.disconnected) {
          if (state.pendingMap.size > 0) {
            for (const entry of entries) {
              state.pendingMap.set(entry.target, entry);
            }
            const merged = Array.from(state.pendingMap.values());
            state.pendingMap.clear();
            deferredIoSet.delete(state);
            callback.call(observer, merged, observer);
          } else {
            callback.call(observer, entries, observer);
          }
          return;
        }
        for (const entry of entries) {
          state.pendingMap.set(entry.target, entry);
        }
        deferredIoSet.add(state);
        if (ioSafetyTimer === null) {
          ioSafetyTimer = window.setTimeout(flushDeferredIntersectionObservers, IO_MAX_DEFER_MS);
        }
      };

      const inst = new OrigIO(wrappedCallback, options);
      state.observer = inst;

      if (typeof inst.disconnect === 'function') {
        const origDisconnect = inst.disconnect;
        inst.disconnect = function patchedDisconnect() {
          state.disconnected = true;
          state.pendingMap.clear();
          deferredIoSet.delete(state);
          return origDisconnect.apply(this, arguments);
        };
      }
      if (typeof inst.unobserve === 'function') {
        const origUnobserve = inst.unobserve;
        inst.unobserve = function patchedUnobserve(target) {
          state.pendingMap.delete(target);
          if (state.pendingMap.size === 0) {
            deferredIoSet.delete(state);
          }
          return origUnobserve.apply(this, arguments);
        };
      }
      return inst;
    }

    PatchedIntersectionObserver.prototype = OrigIO.prototype;
    try {
      Object.setPrototypeOf(PatchedIntersectionObserver, OrigIO);
    } catch (_) {
      // Ignore prototype linking errors in restricted environments
    }
    window.IntersectionObserver = PatchedIntersectionObserver;
  }

  function prewarmNearbyThumbnails() {
    if (!perfFixEnabled || isScrolling) return;
    const vh = window.innerHeight || 900;
    const minTop = -1.5 * vh;
    const maxBottom = 2.5 * vh;
    const imgs = document.querySelectorAll(
      'img.ytCoreImageHost.ytCoreImageLoaded, ytd-thumbnail img, yt-thumbnail-view-model img, yt-avatar-shape img, #author-thumbnail img'
    );
    const toDecode = [];
    for (const img of imgs) {
      if (predecodedImgs.has(img)) continue;
      if (!img.complete || !(img.naturalWidth > 0) || typeof img.decode !== 'function') continue;
      if (typeof img.getBoundingClientRect !== 'function') continue;
      const rect = img.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.bottom >= minTop && rect.top <= maxBottom) {
        toDecode.push(img);
        if (toDecode.length >= PREDECODE_MAX_PER_SLICE) break;
      }
    }
    for (const img of toDecode) {
      predecodedImgs.add(img);
      try {
        const p = img.decode();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {});
        }
      } catch (_) {
        // Ignore transient decode errors
      }
    }
  }

  function applyAsyncImageDecoding() {
    if (!perfFixEnabled || isScrolling) return;
    const imgs = document.querySelectorAll('img:not([decoding="async"])');
    for (const img of imgs) {
      img.decoding = 'async';
    }
    prewarmNearbyThumbnails();
  }

  function scheduleAsyncImageDecoding() {
    if (!perfFixEnabled) return;
    if (isScrolling) {
      deferredAsyncDecode = true;
      return;
    }
    if (asyncDecodeScheduled) return;
    asyncDecodeScheduled = true;
    const run = () => {
      asyncDecodeScheduled = false;
      if (isScrolling) {
        deferredAsyncDecode = true;
        return;
      }
      applyAsyncImageDecoding();
    };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 250 });
    } else {
      window.setTimeout(run, 120);
    }
  }

  function isPageScrollTarget(target) {
    return (
      target === window ||
      target === document ||
      target === document.documentElement ||
      target === document.body ||
      (target && target.nodeType === 1 && target.tagName === 'YTD-APP')
    );
  }

  function isExcludedInteractiveTarget(target) {
    return Boolean(
      target &&
        target.nodeType === 1 &&
        typeof target.closest === 'function' &&
        target.closest(EXCLUDED_INTERACTIVE_SELECTOR)
    );
  }

  function normalizeListenerOptions(type, target, options) {
    const capture = typeof options === 'boolean' ? options : Boolean(options && options.capture);
    const explicitNonPassive = Boolean(
      options && typeof options === 'object' && options.passive === false
    );
    const isOnce = Boolean(options && typeof options === 'object' && options.once);
    let finalOptions = options;
    if (PASSIVE_EVENTS.has(type) && !isExcludedInteractiveTarget(target)) {
      const shouldUpgrade = isPageScrollTarget(target) || !explicitNonPassive;
      const alreadyPassive = Boolean(
        options && typeof options === 'object' && options.passive === true
      );
      if (shouldUpgrade && !alreadyPassive) {
        finalOptions =
          options && typeof options === 'object'
            ? Object.assign({}, options, { passive: true })
            : { capture, passive: true };
      }
    }
    return { capture, isOnce, finalOptions };
  }

  function shouldCoalesceListener(type, target, isOnce) {
    if (isOnce || isExcludedInteractiveTarget(target)) return false;
    if (type === 'scroll') {
      if (target === window || target === document) return true;
      if (
        target &&
        target.nodeType === 1 &&
        (target.id === 'contents' ||
          target.id === 'guide-inner-content' ||
          target.tagName === 'YTD-ENGAGEMENT-PANEL-SECTION-LIST-RENDERER')
      ) {
        return true;
      }
      return false;
    }
    if ((type === 'wheel' || type === 'mousewheel') && isPageScrollTarget(target)) return true;
    return false;
  }

  function invokeListener(origListener, ctx, evt) {
    if (typeof origListener === 'function') {
      return origListener.call(ctx, evt);
    }
    if (origListener && typeof origListener.handleEvent === 'function') {
      return origListener.handleEvent(evt);
    }
  }

  function createCoalescedListener(origListener) {
    let lastRunTs = 0;
    let trailingTimer = null;
    let lastCtx = null;
    let lastEvt = null;
    let cancelled = false;

    const wrapped = function coalescedListener(evt) {
      if (!perfFixEnabled) {
        return invokeListener(origListener, this, evt);
      }
      const now = performance.now();
      if (now - lastRunTs >= THROTTLE_SCROLL_MS) {
        if (trailingTimer !== null) {
          window.clearTimeout(trailingTimer);
          trailingTimer = null;
        }
        lastRunTs = now;
        return invokeListener(origListener, this, evt);
      }
      lastCtx = this;
      lastEvt = evt;
      if (trailingTimer === null) {
        trailingTimer = window.setTimeout(() => {
          trailingTimer = null;
          if (cancelled) return;
          lastRunTs = performance.now();
          invokeListener(origListener, lastCtx, lastEvt);
        }, THROTTLE_SCROLL_TRAILING_MS);
      }
    };

    wrapped.__cancel = () => {
      cancelled = true;
      if (trailingTimer !== null) {
        window.clearTimeout(trailingTimer);
        trailingTimer = null;
      }
    };
    return wrapped;
  }

  function patchEventTargetListeners() {
    if (eventTargetPatched || !origAddEventListener || !origRemoveEventListener) return;
    eventTargetPatched = true;

    EventTarget.prototype.addEventListener = function patchedAddEventListener(
      type,
      listener,
      options
    ) {
      if (!listener || (typeof listener !== 'function' && typeof listener !== 'object')) {
        return origAddEventListener.call(this, type, listener, options);
      }
      const normalized = normalizeListenerOptions(type, this, options);
      if (shouldCoalesceListener(type, this, normalized.isOnce)) {
        const key = `${type}:${normalized.capture ? 1 : 0}`;
        let byKey = listenerRegistry.get(this);
        if (!byKey) {
          byKey = new Map();
          listenerRegistry.set(this, byKey);
        }
        let byListener = byKey.get(key);
        if (!byListener) {
          byListener = new WeakMap();
          byKey.set(key, byListener);
        }
        let wrapped = byListener.get(listener);
        if (!wrapped) {
          wrapped = createCoalescedListener(listener);
          byListener.set(listener, wrapped);
        }
        return origAddEventListener.call(this, type, wrapped, normalized.finalOptions);
      }
      return origAddEventListener.call(this, type, listener, normalized.finalOptions);
    };

    EventTarget.prototype.removeEventListener = function patchedRemoveEventListener(
      type,
      listener,
      options
    ) {
      if (listener && (typeof listener === 'function' || typeof listener === 'object')) {
        const capture =
          typeof options === 'boolean' ? options : Boolean(options && options.capture);
        const key = `${type}:${capture ? 1 : 0}`;
        const byKey = listenerRegistry.get(this);
        const byListener = byKey && byKey.get(key);
        const wrapped = byListener && byListener.get(listener);
        if (wrapped) {
          byListener.delete(listener);
          if (typeof wrapped.__cancel === 'function') {
            wrapped.__cancel();
          }
          return origRemoveEventListener.call(this, type, wrapped, options);
        }
      }
      return origRemoveEventListener.call(this, type, listener, options);
    };
  }

  function pauseYouTubeScheduler() {
    if (!perfFixEnabled || activeDrag) return;
    const now = performance.now();
    if (schedulerPausedByUs && now - lastSchedulerPauseTs < SCHEDULER_REPAUSE_MS) {
      return;
    }
    const inst = window.yt && window.yt.scheduler && window.yt.scheduler.instance;
    if (inst && typeof inst.pause === 'function') {
      try {
        inst.pause();
        schedulerPausedByUs = true;
        lastSchedulerPauseTs = now;
      } catch (_) {
        // Ignore scheduler pause errors
      }
    }
  }

  function resumeYouTubeScheduler() {
    if (!schedulerPausedByUs) return;
    schedulerPausedByUs = false;
    const inst = window.yt && window.yt.scheduler && window.yt.scheduler.instance;
    if (inst && typeof inst.start === 'function') {
      try {
        inst.start();
      } catch (_) {
        // Ignore scheduler start errors
      }
    }
  }

  function onScrollHoverSuppress(e) {
    if (!perfFixEnabled || !isScrolling) return;
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;
    if (target.closest('#movie_player, #masthead-container')) return;
    if (target.closest(HOVER_SUPPRESS_SELECTOR)) {
      e.stopPropagation();
    }
  }

  function beginActiveScroll() {
    if (!perfFixEnabled) return;
    pauseYouTubeScheduler();
    if (!isScrolling) {
      isScrolling = true;
      const inlinePlayer = document.getElementById('inline-preview-player');
      if (inlinePlayer) {
        const v = inlinePlayer.querySelector('video');
        try {
          if (v && !v.paused) v.pause();
        } catch (_) {
          // Ignore preview pause errors
        }
      }
    }
    if (scrollTimer !== null) {
      window.clearTimeout(scrollTimer);
    }
    scrollTimer = window.setTimeout(() => {
      scrollTimer = null;
      isScrolling = false;
      flushDeferredIntersectionObservers();
      resumeYouTubeScheduler();
      deferredAsyncDecode = false;
      scheduleAsyncImageDecoding();
    }, SCROLL_IDLE_MS);
  }

  function onWindowScroll() {
    beginActiveScroll();
  }

  function onWindowWheel(e) {
    if (!perfFixEnabled) return;
    const target = e.target;
    if (
      target &&
      typeof target.closest === 'function' &&
      target.closest('#movie_player, .ytp-volume-panel')
    ) {
      return;
    }
    beginActiveScroll();
  }

  function onImmediateResume() {
    flushDeferredIntersectionObservers();
    resumeYouTubeScheduler();
  }

  function syncPerfFixState() {
    if (perfFixEnabled) {
      patchCanvasDrawImage();
      if (!scrollListenerBound) {
        scrollListenerBound = true;
        addInternalListener(window, 'scroll', onWindowScroll, { capture: true, passive: true });
        addInternalListener(window, 'wheel', onWindowWheel, { capture: true, passive: true });
      }
      if (!hoverSuppressBound) {
        hoverSuppressBound = true;
        addInternalListener(document, 'mouseover', onScrollHoverSuppress, {
          capture: true,
          passive: true,
        });
        addInternalListener(document, 'pointerover', onScrollHoverSuppress, {
          capture: true,
          passive: true,
        });
      }
      if (!resumeListenersBound) {
        resumeListenersBound = true;
        addInternalListener(document, 'pointerdown', onImmediateResume, {
          capture: true,
          passive: true,
        });
        addInternalListener(document, 'keydown', onImmediateResume, {
          capture: true,
          passive: true,
        });
      }
      scheduleAsyncImageDecoding();
    } else {
      if (scrollListenerBound) {
        scrollListenerBound = false;
        removeInternalListener(window, 'scroll', onWindowScroll, true);
        removeInternalListener(window, 'wheel', onWindowWheel, true);
      }
      if (hoverSuppressBound) {
        hoverSuppressBound = false;
        removeInternalListener(document, 'mouseover', onScrollHoverSuppress, true);
        removeInternalListener(document, 'pointerover', onScrollHoverSuppress, true);
      }
      if (resumeListenersBound) {
        resumeListenersBound = false;
        removeInternalListener(document, 'pointerdown', onImmediateResume, true);
        removeInternalListener(document, 'keydown', onImmediateResume, true);
      }
      if (scrollTimer !== null) {
        window.clearTimeout(scrollTimer);
        scrollTimer = null;
      }
      isScrolling = false;
      deferredAsyncDecode = false;
      flushDeferredIntersectionObservers();
      resumeYouTubeScheduler();
    }
  }

  function applyRootAttributes() {
    const root = document.documentElement;
    if (!root) return;
    root.dataset.ytVolfixLoaded = '1';
    root.dataset.ytVolfix = enabled ? 'on' : 'off';
    root.dataset.ytPerffix = perfFixEnabled ? 'on' : 'off';
    if (!enabled && activeDrag) {
      cleanupDrag(null);
    }
    if (enabled) {
      ensureAllMirrors(true);
    }
    syncPerfFixState();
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

  function invalidateMirrorDimensions(mirrorObj) {
    if (mirrorObj) {
      mirrorObj.cachedTravel = null;
    }
  }

  function renderMirror(mirrorObj, ratio, overrideTravel) {
    if (!mirrorObj) return;
    const r = clamp(ratio, 0, 1);
    let travel = overrideTravel;
    if (typeof travel !== 'number' || !Number.isFinite(travel) || travel <= 0) {
      if (
        typeof mirrorObj.cachedTravel === 'number' &&
        Number.isFinite(mirrorObj.cachedTravel) &&
        mirrorObj.cachedTravel > 0
      ) {
        travel = mirrorObj.cachedTravel;
      } else {
        travel = getSliderDimensions(mirrorObj.slider, mirrorObj.player).travel;
        mirrorObj.cachedTravel = travel > 0 ? travel : null;
      }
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

  function syncPlayerMirrors(player, remeasure = false) {
    if (!player) return;
    const slider = player.querySelector('.ytp-volume-slider');
    if (!slider) return;
    const mirrorObj = ensureMirrorForSlider(slider, player, remeasure);
    if (!mirrorObj) return;
    if (activeDrag && activeDrag.slider === slider) return;
    const video = player.querySelector('video');
    mirrorObj.video = video;
    if (remeasure) {
      invalidateMirrorDimensions(mirrorObj);
    }
    const ratio = getCurrentVolumeRatio(player, video);
    renderMirror(mirrorObj, ratio);
  }

  function bindVideoEvents(video, player) {
    if (!video || boundVideos.has(video)) return;
    boundVideos.add(video);
    const onSync = () => syncPlayerMirrors(player, false);
    addInternalListener(video, 'volumechange', onSync, { passive: true });
    addInternalListener(video, 'loadedmetadata', onSync, { passive: true });
    addInternalListener(video, 'play', onSync, { passive: true });
  }

  function ensureMirrorForSlider(slider, knownPlayer, remeasure = false) {
    if (!slider) return null;
    trackedSliders.add(slider);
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
      if (remeasure) {
        invalidateMirrorDimensions(existing);
      }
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

    existing = { mirror, fill, knob, slider, player, video, volumePanel, cachedTravel: null };
    mirrorMap.set(slider, existing);

    const ratio = getCurrentVolumeRatio(player, video);
    renderMirror(existing, ratio);
    return existing;
  }

  function ensureAllMirrors(remeasure = false) {
    for (const s of trackedSliders) {
      if (!s.isConnected) {
        trackedSliders.delete(s);
      }
    }
    const sliders = document.querySelectorAll('.ytp-volume-slider');
    for (const slider of sliders) {
      const player = slider.closest('.html5-video-player') || document.getElementById('movie_player');
      const m = ensureMirrorForSlider(slider, player, remeasure);
      if (m && !(activeDrag && activeDrag.slider === slider)) {
        renderMirror(m, getCurrentVolumeRatio(m.player, m.video));
      }
    }
  }

  function scheduleEnsureAllMirrors(remeasure = false) {
    if (remeasure) pendingRemeasure = true;
    if (observerScheduled) return;
    observerScheduled = true;
    window.requestAnimationFrame(() => {
      observerScheduled = false;
      const shouldRemeasure = pendingRemeasure;
      pendingRemeasure = false;
      ensureAllMirrors(shouldRemeasure);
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
        removeInternalListener(window, 'pointermove', onPointerMove, true);
        removeInternalListener(window, 'pointerup', onPointerUp, true);
        removeInternalListener(window, 'pointercancel', onPointerCancel, true);
        if (drag.captureTarget && drag.pointerId !== null && typeof drag.captureTarget.releasePointerCapture === 'function') {
          if (drag.captureTarget.hasPointerCapture && drag.captureTarget.hasPointerCapture(drag.pointerId)) {
            drag.captureTarget.releasePointerCapture(drag.pointerId);
          }
        }
      } else {
        removeInternalListener(window, 'mousemove', onMouseMove, true);
        removeInternalListener(window, 'mouseup', onMouseUp, true);
      }
      removeInternalListener(window, 'blur', onWindowBlur, true);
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

    const mirrorObj = ensureMirrorForSlider(ctx.slider, ctx.player, true);
    if (!mirrorObj) return;

    document.documentElement.classList.add('yt-volfix-dragging');
    ctx.player.classList.add('yt-volfix-dragging');
    if (ctx.volumeArea) ctx.volumeArea.classList.add('yt-volfix-dragging');

    const dims = getSliderDimensions(ctx.slider, ctx.player);
    mirrorObj.cachedTravel = dims.travel > 0 ? dims.travel : null;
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
      addInternalListener(window, 'pointermove', onPointerMove, { capture: true, passive: false });
      addInternalListener(window, 'pointerup', onPointerUp, { capture: true, passive: false });
      addInternalListener(window, 'pointercancel', onPointerCancel, { capture: true, passive: false });
    } else {
      addInternalListener(window, 'mousemove', onMouseMove, { capture: true, passive: false });
      addInternalListener(window, 'mouseup', onMouseUp, { capture: true, passive: false });
    }
    addInternalListener(window, 'blur', onWindowBlur, true);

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
    if (typeof data.perfFixEnabled === 'boolean') {
      perfFixEnabled = data.perfFixEnabled;
    } else if (data.config && typeof data.config.perfFixEnabled === 'boolean') {
      perfFixEnabled = data.config.perfFixEnabled;
    }
    applyRootAttributes();
  }

  function mutationsNeedMirrorSync(mutations) {
    let hasDisconnected = false;
    for (const s of trackedSliders) {
      if (!s.isConnected) {
        hasDisconnected = true;
        break;
      }
    }
    if (hasDisconnected) return true;

    const needsDeepScan = trackedSliders.size === 0;
    for (const mutation of mutations) {
      const added = mutation.addedNodes;
      if (!added || added.length === 0) continue;
      for (const node of added) {
        if (node.nodeType !== 1) continue;
        const tag = node.tagName;
        if (
          tag === 'YTD-PLAYER' ||
          tag === 'VIDEO' ||
          tag === 'YTD-WATCH-FLEXY' ||
          node.id === 'movie_player'
        ) {
          return true;
        }
        if (
          needsDeepScan &&
          ((typeof node.matches === 'function' && node.matches(TRACKED_SLIDER_SELECTOR)) ||
            (typeof node.querySelector === 'function' && node.querySelector(TRACKED_SLIDER_SELECTOR)))
        ) {
          return true;
        }
      }
    }
    return false;
  }

  function mutationsAddedElements(mutations) {
    for (const mutation of mutations) {
      const added = mutation.addedNodes;
      if (!added || added.length === 0) continue;
      for (const node of added) {
        if (node.nodeType === 1) return true;
      }
    }
    return false;
  }

  function startObserver() {
    if (document.documentElement) {
      const mo = new MutationObserver((mutations) => {
        if (enabled && !isScrolling && mutationsNeedMirrorSync(mutations)) {
          scheduleEnsureAllMirrors(false);
        }
        if (perfFixEnabled && mutationsAddedElements(mutations)) {
          scheduleAsyncImageDecoding();
        }
      });
      mo.observe(document.documentElement, { childList: true, subtree: true });
    }
    const onLayoutChange = () => {
      if (enabled) scheduleEnsureAllMirrors(true);
    };
    addInternalListener(
      window,
      'yt-navigate-finish',
      () => {
        onLayoutChange();
        if (perfFixEnabled) scheduleAsyncImageDecoding();
      },
      { passive: true }
    );
    addInternalListener(window, 'fullscreenchange', onLayoutChange, { passive: true });
    addInternalListener(window, 'resize', onLayoutChange, { passive: true });
    // Keep mirror aligned when hovering the volume area so expansion width is accurate
    addInternalListener(
      document,
      'pointerenter',
      (e) => {
        if (!enabled) return;
        const target = e.target;
        if (target && typeof target.closest === 'function') {
          const area = target.closest('.ytp-volume-area');
          if (area) {
            const player = area.closest('.html5-video-player') || document.getElementById('movie_player');
            if (player) {
              window.setTimeout(() => syncPlayerMirrors(player, true), 220);
              syncPlayerMirrors(player, true);
            }
          }
        }
      },
      { capture: true, passive: true }
    );
  }

  patchEventTargetListeners();
  patchIntersectionObserver();
  patchCanvasDrawImage();
  addInternalListener(document, 'pointerdown', onPointerDown, { capture: true, passive: false });
  addInternalListener(document, 'mousedown', onMouseDown, { capture: true, passive: false });
  addInternalListener(window, 'message', onMessage, false);

  if (document.readyState === 'loading') {
    addInternalListener(document, 'DOMContentLoaded', () => {
      applyRootAttributes();
      startObserver();
    });
  } else {
    applyRootAttributes();
    startObserver();
  }

  window.postMessage({ type: 'YT_VOLFIX_READY' }, window.location.origin || '*');
})();
