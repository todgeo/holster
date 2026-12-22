// ═══════════════════════════════════
//  holster: Video Speed Controller
// ═══════════════════════════════════
(() => {
  if (HolsterContent.once("vsc")) return;

  const MIN_SPEED = 0.07;
  const MAX_SPEED = 16;
  const CONTROLLER_CLASS = "sl-vsc-controller";
  const STYLE_ID = "sl-vsc-style";
  const CUSTOM_STYLE_ID = "sl-vsc-custom-style";
  const host = location.hostname;
  const isYouTube = host === "www.youtube.com" || host === "m.youtube.com";
  const positionKey = "vsc_position_" + host;
  const privateWindow = chrome.extension?.inIncognitoContext === true;

  const SETTING_KEYS = [
    "vsc_enabled",
    "vsc_shortcuts",
    "vsc_preferences",
    "vsc_advanced",
    "vsc_siteRules",
    "vsc_customCss",
    "vsc_lastSpeed",
    positionKey,
  ];

  const DEFAULT_SHORTCUTS = [
    { id: "display", label: "Show/hide controller", action: "display", key: "V", value: "", enabled: true, ctrl: false, shift: false, alt: false },
    { id: "slower", label: "Decrease speed", action: "slower", key: ",", value: 0.25, enabled: true, ctrl: false, shift: false, alt: false },
    { id: "faster", label: "Increase speed", action: "faster", key: ".", value: 0.25, enabled: true, ctrl: false, shift: false, alt: false },
    { id: "rewind", label: "Rewind", action: "rewind", key: "Z", value: 10, enabled: true, ctrl: false, shift: false, alt: false },
    { id: "advance", label: "Advance", action: "advance", key: "X", value: 10, enabled: true, ctrl: false, shift: false, alt: false },
    { id: "reset", label: "Reset speed", action: "reset", key: "R", value: 1, enabled: true, ctrl: false, shift: false, alt: false },
    { id: "preferred_1", label: "Preferred speed", action: "preferred", key: "E", value: 1.75, enabled: true, ctrl: false, shift: false, alt: false },
    { id: "marker_set", label: "Set marker", action: "mark", key: "", value: "", enabled: false, ctrl: false, shift: false, alt: false },
    { id: "marker_jump", label: "Jump to marker", action: "jump", key: "", value: "", enabled: false, ctrl: false, shift: false, alt: false },
    { id: "preferred_2", label: "Preferred speed", action: "preferred", key: "W", value: 2, enabled: true, ctrl: false, shift: false, alt: false },
  ];

  const DEFAULT_PREFERENCES = {
    audioSupport: false,
    rememberSpeed: false,
    hideController: false,
    exclusiveKeys: false,
  };

  const DEFAULT_ADVANCED = {
    opacity: 0.3,
    buttonSize: 14,
  };

  const DEFAULT_SITE_RULES = [
    { pattern: "www.instagram.com", disabled: true, speed: "" },
    { pattern: "imgur.com", disabled: true, speed: "" },
    { pattern: "teams.microsoft.com", disabled: true, speed: "" },
    { pattern: "meet.google.com", disabled: true, speed: "" },
  ];

  let settings = null;
  let siteRule = null;
  let controllerHidden = false;
  let desiredSpeed = 1;
  let activeMedia = null;
  let hoveredMedia = null;
  let markerTime = null;
  let savedPosition = null;
  let dragging = null;
  let scanTimer = null;
  let mediaObserver = null;
  let runtimeActive = false;
  // Listeners that only matter while a badge is shown (or an off-screen video
  // waits to scroll into view): scroll/resize, the DOM observer.
  let trackingViewport = false;
  let positionFrame = 0;
  // Videos found but not usable yet (off-screen, too small); an
  // IntersectionObserver rescans when one scrolls into view.
  const candidates = new Set();
  const visibility = typeof IntersectionObserver === "function"
    ? new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) scheduleScan(); })
    : null;

  const controllers = new Map();
  const playerResize = typeof ResizeObserver === "function"
    ? new ResizeObserver(handleViewportChange)
    : null;
  const adjusted = new WeakSet();
  const handledKeyEvents = new WeakSet();

  init();

  function init() {
    if (!chrome.storage || !chrome.storage.local) return;
    // Controllers left behind by a previous extension instance (update/reload).
    removeOrphanedControllers();
    let first = true;
    // Every setting is applied live, including enable/disable and site pause.
    HolsterContent.watch(SETTING_KEYS, (data, { paused }) => {
      applySettings(data, paused);
      syncRuntimeLifecycle();
      if (!first && runtimeActive) {
        if (controllers.size) injectStyles();
        syncAllMedia();
        scanForMedia();
      }
      first = false;
    });
  }

  function syncRuntimeLifecycle() {
    if (canRun()) startRuntime();
    else stopRuntime();
  }

  // Idle cost on a page without video: a keydown listener and three capture
  // listeners for media events. Media elements announce themselves (loadstart,
  // loadedmetadata, play), so no DOM observer or scroll listener runs until a
  // badge exists. This script is injected into every frame of every page.
  function startRuntime() {
    if (runtimeActive) return;
    runtimeActive = true;
    window.addEventListener("keydown", handleKeydown, true);
    document.addEventListener("loadstart", scheduleScan, true);
    document.addEventListener("loadedmetadata", scheduleScan, true);
    document.addEventListener("play", handleMediaPlay, true);
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scheduleScan, { once: true });
    scanForMedia();
  }

  function stopRuntime() {
    if (runtimeActive) {
      window.removeEventListener("keydown", handleKeydown, true);
      document.removeEventListener("loadstart", scheduleScan, true);
      document.removeEventListener("loadedmetadata", scheduleScan, true);
      document.removeEventListener("play", handleMediaPlay, true);
      document.removeEventListener("DOMContentLoaded", scheduleScan);
    }
    runtimeActive = false;
    setViewportTracking(false);
    clearTimeout(scanTimer);
    scanTimer = null;
    cleanupControllers(new Set());
    forgetCandidates();
    document.getElementById(STYLE_ID)?.remove();
    removeCustomStyle();
    activeMedia = null;
    hoveredMedia = null;
  }

  // Scroll/resize keep badges placed; the observer notices removed players.
  // Without IntersectionObserver, scrolling also rescans for videos that come
  // into view.
  function setViewportTracking(on) {
    if (on === trackingViewport) return;
    trackingViewport = on;
    if (on) {
      window.addEventListener("scroll", handleViewportChange, true);
      window.addEventListener("resize", handleViewportChange);
      document.addEventListener("fullscreenchange", handleViewportChange);
      mediaObserver = new MutationObserver(handleMediaMutations);
      mediaObserver.observe(document.documentElement, { childList: true, subtree: true });
    } else {
      window.removeEventListener("scroll", handleViewportChange, true);
      window.removeEventListener("resize", handleViewportChange);
      document.removeEventListener("fullscreenchange", handleViewportChange);
      mediaObserver?.disconnect();
      mediaObserver = null;
      cancelAnimationFrame(positionFrame);
      positionFrame = 0;
    }
  }

  function syncViewportTracking() {
    setViewportTracking(runtimeActive && (controllers.size > 0 || (!visibility && candidates.size > 0)));
  }

  function forgetCandidates() {
    candidates.forEach((media) => visibility?.unobserve(media));
    candidates.clear();
  }

  function applySettings(data, paused) {
    const hadSettings = !!settings;
    const previousHideDefault = settings && settings.preferences ? settings.preferences.hideController : null;

    settings = {
      enabled: data.vsc_enabled !== false && !paused,
      shortcuts: mergeShortcuts(data.vsc_shortcuts),
      preferences: { ...DEFAULT_PREFERENCES, ...(data.vsc_preferences || {}) },
      advanced: { ...DEFAULT_ADVANCED, ...(data.vsc_advanced || {}) },
      siteRules: Array.isArray(data.vsc_siteRules) ? data.vsc_siteRules : DEFAULT_SITE_RULES.slice(),
      customCss: data.vsc_customCss || "",
      lastSpeed: Number(data.vsc_lastSpeed) || 1,
    };
    savedPosition = data[positionKey] || null;
    siteRule = findSiteRule(settings.siteRules);
    if (!hadSettings || previousHideDefault !== settings.preferences.hideController) {
      controllerHidden = !!settings.preferences.hideController;
    }

    const siteSpeed = siteRule && !siteRule.disabled ? Number(siteRule.speed) : 0;
    desiredSpeed = clampSpeed(settings.preferences.rememberSpeed ? settings.lastSpeed : (siteSpeed || 1));
  }

  function mergeShortcuts(saved) {
    const list = Array.isArray(saved) ? saved : [];
    const byId = {};
    list.forEach((item) => {
      if (item && item.id) byId[item.id] = item;
    });
    const merged = DEFAULT_SHORTCUTS.map((item) => ({ ...item, ...(byId[item.id] || {}) }));
    list.forEach((item) => {
      if (item && item.id && !merged.some((existing) => existing.id === item.id)) {
        merged.push({ ...item });
      }
    });
    return merged;
  }

  function findSiteRule(rules) {
    return rules.find((rule) => rule && rule.pattern && matchesRule(rule.pattern));
  }

  // Site rules are hostnames (the settings schema rejects anything else);
  // a rule matches the host and its subdomains.
  function matchesRule(pattern) {
    const clean = String(pattern || "").trim();
    if (!clean) return false;

    const domain = clean.replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
    return host === domain || host.endsWith("." + domain);
  }

  function scheduleScan() {
    if (!runtimeActive) return;
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scanForMedia, 200);
  }

  // Layout changes above a player can move it without a scroll or resize.
  // Ignore our own badge swaps and rate text to avoid a feedback loop.
  function handleMediaMutations(records) {
    for (const record of records) {
      if (record.target.closest?.(`.${CONTROLLER_CLASS}`)) continue;
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        if (node.nodeType !== 1 || node.classList.contains(CONTROLLER_CLASS)) continue;
        handleViewportChange();
        for (const media of controllers.keys()) {
          if (!media.isConnected) scheduleScan();
        }
        return;
      }
    }
  }

  function handleMediaPlay(event) {
    if (event.target instanceof HTMLMediaElement) {
      activeMedia = event.target;
      scheduleScan();
    }
  }

  function handleViewportChange() {
    if (!visibility) scheduleScan();
    // One position update per frame, however many scroll events arrive.
    if (positionFrame) return;
    positionFrame = requestAnimationFrame(() => {
      positionFrame = 0;
      updateControllerPositions();
    });
  }

  function scanForMedia() {
    if (!canRun()) {
      cleanupControllers(new Set());
      return;
    }

    const media = getMedia();
    cleanupControllers(new Set(media));
    media.forEach((item) => attachMedia(item));
    watchCandidates(media);
    syncViewportTracking();
    updateControllerPositions();
  }

  // Videos that are on the page but not usable now: rescan when one becomes
  // visible instead of on every scroll.
  function watchCandidates(usable) {
    const attached = new Set(usable);
    for (const media of candidates) {
      if (!media.isConnected || attached.has(media)) {
        visibility?.unobserve(media);
        candidates.delete(media);
      }
    }
    const selector = settings.preferences.audioSupport ? "video,audio" : "video";
    for (const media of document.querySelectorAll(selector)) {
      if (attached.has(media) || candidates.has(media) || controllers.has(media)) continue;
      candidates.add(media);
      visibility?.observe(media);
    }
  }

  function canRun() {
    return settings && settings.enabled && !(siteRule && siteRule.disabled);
  }

  function getMedia() {
    const selector = settings.preferences.audioSupport ? "video,audio" : "video";
    const media = Array.from(document.querySelectorAll(selector)).filter(isUsableMedia);
    if (!isYouTube || media.length <= 1) return media;

    // YouTube can retain ad, preview, or preloaded video elements alongside
    // the visible player. A controller for each one produces duplicate badges.
    // Prefer its main-player videos and keep only the largest visible one.
    const mainPlayers = media.filter((item) =>
      item.tagName === "VIDEO" && item.classList.contains("html5-main-video")
    );
    const candidates = mainPlayers.length ? mainPlayers : media;
    return [largestVisible(candidates)];
  }

  function attachMedia(media) {
    if (controllers.has(media)) return;
    if (!controllers.size) injectStyles();

    const controller = document.createElement("div");
    controller.className = CONTROLLER_CLASS;
    controller.innerHTML = `
      <button type="button" class="sl-vsc-rate" data-vsc-action="reset" title="Reset speed">1.00x</button>
    `;
    controller.hidden = controllerHidden;
    playerResize?.observe(media);

    const handlers = {
      mouseenter: () => { hoveredMedia = media; updateControllerPositions(); },
      mouseleave: (event) => {
        if (controller.contains(event.relatedTarget) || media.contains(event.relatedTarget)) return;
        if (hoveredMedia === media) hoveredMedia = null;
        handleViewportChange();
      },
      play: () => {
        activeMedia = media;
        updateControllerPositions();
        applySpeed(media, desiredSpeed, false);
      },
      ratechange: () => handleRateChange(media),
    };
    const state = { controller, media, handlers };
    controllers.set(media, state);

    media.addEventListener("mouseenter", handlers.mouseenter);
    media.addEventListener("mouseleave", handlers.mouseleave);
    media.addEventListener("play", handlers.play);
    media.addEventListener("ratechange", handlers.ratechange);

    controller.addEventListener("mouseleave", handlers.mouseleave);
    controller.addEventListener("mousedown", (event) => startDrag(event, controller, media));
    controller.querySelectorAll("[data-vsc-action]").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        activeMedia = media;
        runAction(button.dataset.vscAction, { value: getDefaultActionValue(button.dataset.vscAction) });
      });
    });

    applySpeed(media, desiredSpeed, false);
    updateController(media);
  }

  function cleanupControllers(allowedMedia = null) {
    controllers.forEach((state, media) => {
      if (!media.isConnected || !isUsableMedia(media) || (allowedMedia && !allowedMedia.has(media))) {
        media.removeEventListener("mouseenter", state.handlers.mouseenter);
        media.removeEventListener("mouseleave", state.handlers.mouseleave);
        media.removeEventListener("play", state.handlers.play);
        media.removeEventListener("ratechange", state.handlers.ratechange);
        playerResize?.unobserve(media);
        if (activeMedia === media) activeMedia = null;
        if (hoveredMedia === media) hoveredMedia = null;
        state.controller.remove();
        controllers.delete(media);
      }
    });
    if (!controllers.size) {
      document.getElementById(STYLE_ID)?.remove();
      removeCustomStyle();
    }
    syncViewportTracking();
  }

  function removeOrphanedControllers() {
    document.querySelectorAll(`.${CONTROLLER_CLASS}`).forEach((controller) => controller.remove());
  }

  function isUsableMedia(media) {
    if (!(media instanceof HTMLMediaElement)) return false;
    if (media.tagName === "AUDIO") {
      return !!settings.preferences.audioSupport && (media.controls || !media.paused);
    }
    if (media.tagName !== "VIDEO") return false;
    if (!isVisibleVideo(media)) return false;
    if (isGifLikeVideo(media)) return false;
    return media.controls || !media.paused || hasRealVideoDuration(media) || isLargeVideo(media);
  }

  function isVisibleVideo(media) {
    const rect = media.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 80) return false;
    if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) return false;
    if (media.closest("[inert]")) return false;
    if (media.checkVisibility && !media.checkVisibility({ opacityProperty: true })) return false;
    const style = getComputedStyle(media);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    return true;
  }

  function isGifLikeVideo(media) {
    return !!(media.loop && media.muted && !media.controls);
  }

  function hasRealVideoDuration(media) {
    return Number.isFinite(media.duration) && media.duration >= 3;
  }

  function isLargeVideo(media) {
    const rect = media.getBoundingClientRect();
    return rect.width >= 300 && rect.height >= 160 && media.videoWidth >= 240 && media.videoHeight >= 120;
  }

  function handleRateChange(media) {
    updateController(media);
    if (adjusted.has(media)) return;
    if (!canRun()) return;

    // Respect a rate selected by the site or its native controls. Forcing our
    // previous rate back here can create a ratechange feedback loop on YouTube
    // during single-page navigation, producing high CPU until a full reload.
    desiredSpeed = clampSpeed(media.playbackRate);
  }

  function applySpeed(media, speed, saveLast) {
    const next = clampSpeed(speed);
    adjusted.add(media);
    media.playbackRate = next;
    setTimeout(() => adjusted.delete(media), 0);
    updateController(media);
    if (!privateWindow && saveLast && settings.preferences.rememberSpeed) {
      chrome.storage.local.set({ vsc_lastSpeed: next });
    }
  }

  function applySpeedToAll(speed, saveLast) {
    desiredSpeed = clampSpeed(speed);
    getMedia().forEach((media) => {
      attachMedia(media);
      applySpeed(media, desiredSpeed, saveLast);
    });
  }

  function applyShortcutSpeed(media, speed, saveLast) {
    desiredSpeed = clampSpeed(speed);
    applySpeed(media, desiredSpeed, saveLast);
  }

  function syncAllMedia() {
    if (!canRun()) {
      cleanupControllers(new Set());
      return;
    }
    applySpeedToAll(desiredSpeed, false);
  }

  function handleKeydown(event) {
    if (handledKeyEvents.has(event)) return;
    if (!canRun()) return;
    if (event.defaultPrevented || event.metaKey) return;
    // Never take a key the user is typing. The composed path also sees fields
    // inside a page's web components, where event.target is only their host.
    if (event.isComposing || event.keyCode === 229 || event.composedPath().some(isTypingTarget)) return;
    // Strict editions (Zen) leave modifier shortcuts to the browser.
    if (globalThis.HolsterBuild.flags.speedStrictKeys === true && (event.ctrlKey || event.altKey)) return;

    const shortcut = settings.shortcuts.find((item) => shortcutMatches(item, event));
    if (!shortcut) return;

    const handled = runAction(shortcut.action, shortcut);
    if (!handled) return;

    handledKeyEvents.add(event);
    event.preventDefault();
    event.stopPropagation();
    if (settings.preferences.exclusiveKeys) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    }
  }

  function shortcutMatches(shortcut, event) {
    if (!shortcut || !shortcut.enabled || !shortcut.key) return false;
    const expectedKey = normalizeKey(shortcut.key);
    const logicalKey = normalizeEventKey(event);
    const physicalKey = normalizeEventCode(event.code);
    return (expectedKey === logicalKey || expectedKey === physicalKey) &&
      !!shortcut.ctrl === event.ctrlKey &&
      !!shortcut.shift === event.shiftKey &&
      !!shortcut.alt === event.altKey;
  }

  function runAction(action, shortcut) {
    const media = chooseMedia();
    if (!media && action !== "display") return false;
    const value = Number(shortcut.value);

    if (action === "display") {
      if (!controllers.size) return false;
      controllerHidden = !controllerHidden;
      controllers.forEach((state) => { state.controller.hidden = controllerHidden; });
      return true;
    }

    if (action === "slower") {
      applyShortcutSpeed(media, desiredSpeed - (Number.isFinite(value) ? value : 0.25), true);
    } else if (action === "faster") {
      applyShortcutSpeed(media, desiredSpeed + (Number.isFinite(value) ? value : 0.25), true);
    } else if (action === "reset") {
      applyShortcutSpeed(media, Number.isFinite(value) ? value : 1, true);
    } else if (action === "preferred") {
      applyShortcutSpeed(media, Number.isFinite(value) ? value : desiredSpeed, true);
    } else if (action === "rewind") {
      media.currentTime = Math.max(0, media.currentTime - (Number.isFinite(value) ? value : 10));
    } else if (action === "advance") {
      const duration = Number.isFinite(media.duration) ? media.duration : Infinity;
      media.currentTime = Math.min(duration, media.currentTime + (Number.isFinite(value) ? value : 10));
    } else if (action === "mark") {
      markerTime = media.currentTime;
    } else if (action === "jump" && markerTime !== null) {
      media.currentTime = Math.max(0, markerTime);
    }
    return true;
  }

  function chooseMedia(media = getMedia()) {
    // A feed can keep playing underneath an expanded viewer.
    const fullscreen = document.fullscreenElement;
    if (fullscreen) media = media.filter((item) => fullscreen.contains(item));
    const viewers = media.filter((item) => item.closest('dialog[open], [role="dialog"], [aria-modal="true"]'));
    if (viewers.length) media = viewers;
    if (!media.length) return null;
    if (activeMedia && media.includes(activeMedia)) return activeMedia;
    if (hoveredMedia && media.includes(hoveredMedia)) return hoveredMedia;

    const playing = media.filter((item) => !item.paused && !item.ended);
    if (playing.length) return largestVisible(playing);
    return largestVisible(media);
  }

  function largestVisible(media) {
    return media.reduce((best, item) => {
      const score = mediaScore(item);
      return score > mediaScore(best) ? item : best;
    }, media[0]);
  }

  function mediaScore(media) {
    if (media.tagName === "AUDIO") return media === activeMedia ? 1 : 0;
    const rect = media.getBoundingClientRect();
    const visibleWidth = Math.max(0, Math.min(rect.right, innerWidth) - Math.max(rect.left, 0));
    const visibleHeight = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0));
    return visibleWidth * visibleHeight;
  }

  function updateController(media) {
    const state = controllers.get(media);
    if (!state) return;
    const rate = state.controller.querySelector(".sl-vsc-rate");
    if (rate) rate.textContent = (media.playbackRate || desiredSpeed).toFixed(2) + "x";
  }

  function updateControllerPositions() {
    // Keep media listeners for the other players, but mount just one badge.
    const media = chooseMedia([...controllers.keys()].filter((item) => item.isConnected && isUsableMedia(item)));
    controllers.forEach((state, item) => {
      if (item !== media) state.controller.remove();
    });
    if (!media) return;
    const { controller } = controllers.get(media);
    const parent = document.fullscreenElement || document.documentElement;
    if (controller.parentNode !== parent) parent.appendChild(controller);
    controller.hidden = controllerHidden;

    const rect = media.getBoundingClientRect();
    if (media.tagName === "AUDIO" && (rect.width <= 20 || rect.height <= 20)) {
      setControllerPosition(controller, "fixed", 12, 12);
      return;
    }

    // Drag offsets belong to the player, even after scrolling or resizing.
    const x = rect.left + Math.max(0, Math.min(savedPosition?.x ?? 8, rect.width - controller.offsetWidth));
    const y = rect.top + Math.max(0, Math.min(savedPosition?.y ?? 8, rect.height - controller.offsetHeight));
    if (document.fullscreenElement || isViewportAnchored(media)) {
      setControllerPosition(controller, "fixed", x, y);
      return;
    }
    // Document coordinates scroll with the video even during async scrolling.
    const origin = documentOrigin();
    setControllerPosition(controller, "absolute", x - origin.x, y - origin.y);
  }

  function setControllerPosition(controller, mode, x, y) {
    controller.dataset.vscPosition = mode;
    const left = Math.round(x) + "px";
    const top = Math.round(y) + "px";
    if (controller.style.left !== left) controller.style.left = left;
    if (controller.style.top !== top) controller.style.top = top;
  }

  // Viewport position of the containing block that absolute children of
  // <html> resolve against: the initial containing block, or <html> itself
  // when a page positions or transforms it.
  function documentOrigin() {
    const root = document.documentElement;
    const style = getComputedStyle(root);
    if (style.position !== "static" || (style.transform && style.transform !== "none")) {
      const rect = root.getBoundingClientRect();
      return { x: rect.left + root.clientLeft, y: rect.top + root.clientTop };
    }
    return { x: -window.scrollX, y: -window.scrollY };
  }

  // Fixed/sticky players (mini-players, sticky video embeds) stay put while
  // the page scrolls, so their badge must stay viewport-fixed too.
  function isViewportAnchored(media) {
    let el = media;
    while (el && el !== document.documentElement) {
      const position = getComputedStyle(el).position;
      if (position === "fixed" || position === "sticky") return true;
      el = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
    }
    return false;
  }

  function startDrag(event, controller, media) {
    if (event.button !== 0) return;
    event.preventDefault();
    const rect = controller.getBoundingClientRect();
    dragging = {
      media,
      dx: event.clientX - rect.left,
      dy: event.clientY - rect.top,
    };
    document.addEventListener("mousemove", dragController, true);
    document.addEventListener("mouseup", stopDrag, true);
  }

  function dragController(event) {
    if (!dragging) return;
    const rect = dragging.media.getBoundingClientRect();
    const x = event.clientX - dragging.dx - rect.left;
    const y = event.clientY - dragging.dy - rect.top;
    savedPosition = { x: Math.round(x), y: Math.round(y) };
    updateControllerPositions();
  }

  function stopDrag() {
    document.removeEventListener("mousemove", dragController, true);
    document.removeEventListener("mouseup", stopDrag, true);
    if (savedPosition && !privateWindow) chrome.storage.local.set({ [positionKey]: savedPosition });
    dragging = null;
  }

  function injectStyles() {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      document.documentElement.appendChild(style);
    }

    const size = Math.max(10, Math.min(32, Number(settings.advanced.buttonSize) || 14));
    const opacityValue = Number(settings.advanced.opacity);
    const opacity = Number.isFinite(opacityValue) ? Math.max(0, Math.min(1, opacityValue)) : DEFAULT_ADVANCED.opacity;
    style.textContent = `
      .${CONTROLLER_CLASS} {
        position: fixed !important;
        margin: 0 !important;
        z-index: 2147483647 !important;
        display: inline-flex !important;
        align-items: center !important;
        gap: 2px !important;
        padding: 2px !important;
        border-radius: 4px !important;
        background: rgba(0, 0, 0, ${opacity}) !important;
        color: #fff !important;
        font: ${size}px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif !important;
        cursor: move !important;
        user-select: none !important;
        pointer-events: auto !important;
      }
      .${CONTROLLER_CLASS}[data-vsc-position="absolute"] { position: absolute !important; }
      .${CONTROLLER_CLASS}[hidden] { display: none !important; }
      .${CONTROLLER_CLASS} button {
        min-width: ${Math.max(20, size * 2.5)}px !important;
        height: ${Math.max(20, size * 1.8)}px !important;
        border: 0 !important;
        border-radius: 3px !important;
        background: rgba(20, 20, 24, 0.55) !important;
        color: rgba(255, 255, 255, 0.58) !important;
        font: inherit !important;
        font-weight: 700 !important;
        cursor: pointer !important;
      }
      .${CONTROLLER_CLASS} .sl-vsc-rate {
        min-width: ${Math.max(46, size * 4)}px !important;
        font-variant-numeric: tabular-nums !important;
      }
    `;

    let custom = document.getElementById(CUSTOM_STYLE_ID);
    if (!settings.customCss) {
      removeCustomStyle();
      return;
    }
    if (!custom) {
      custom = document.createElement("style");
      custom.id = CUSTOM_STYLE_ID;
      document.documentElement.appendChild(custom);
    }
    custom.textContent = settings.customCss;
  }

  function removeCustomStyle() {
    const custom = document.getElementById(CUSTOM_STYLE_ID);
    if (custom) custom.remove();
  }

  function getDefaultActionValue(action) {
    const shortcut = settings.shortcuts.find((item) => item.action === action && item.enabled);
    return shortcut ? shortcut.value : "";
  }

  function isTypingTarget(target) {
    if (!target || target === document || target === document.documentElement) return false;
    const el = target.closest && target.closest("input, textarea, select, [contenteditable]");
    return !!el;
  }

  function normalizeEventKey(event) {
    if (event.key === " ") return "Space";
    return normalizeKey(event.key);
  }

  function normalizeEventCode(code) {
    const value = String(code || "");
    if (/^Key[A-Z]$/.test(value)) return value.slice(3);
    if (/^Digit[0-9]$/.test(value)) return value.slice(5);
    if (/^Numpad[0-9]$/.test(value)) return value.slice(6);

    const physicalKeys = {
      Backquote: "`",
      Minus: "-",
      Equal: "=",
      BracketLeft: "[",
      BracketRight: "]",
      Backslash: "\\",
      Semicolon: ";",
      Quote: "'",
      Comma: ",",
      Period: ".",
      Slash: "/",
      Space: "Space",
      Escape: "Escape",
      ArrowLeft: "ArrowLeft",
      ArrowRight: "ArrowRight",
      ArrowUp: "ArrowUp",
      ArrowDown: "ArrowDown",
    };
    return physicalKeys[value] || "";
  }

  function normalizeKey(value) {
    const key = String(value || "").trim();
    if (!key) return "";
    if (key.length === 1) return key.toUpperCase();
    const lower = key.toLowerCase();
    const aliases = { space: "Space", esc: "Escape", escape: "Escape" };
    return aliases[lower] || key;
  }

  function clampSpeed(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 1;
    return Math.max(MIN_SPEED, Math.min(MAX_SPEED, Math.round(num * 100) / 100));
  }
})();
