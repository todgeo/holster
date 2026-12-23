// ═══════════════════════════════════
//  holster: YouTube Unhook
//  Based on remove-youtube-suggestions
// ═══════════════════════════════════
(() => {
  if (HolsterContent.once("unhook")) return;

  const STYLE_ID = "sl-unhook";
  const SUBSCRIPTIONS_PATH = "/feed/subscriptions";
  let enabled = false;
  let watchingNavigation = false;
  let chatObserver = null;
  let chatOpenedByUserFor = "";

  // One stylesheet section per switch in the popup.
  const CSS = {
    home: `
    /* Homepage: hide feed entirely */
    ytd-browse[page-subtype="home"] #contents.ytd-rich-grid-renderer,
    ytd-browse[page-subtype="home"] ytd-rich-grid-renderer,
    ytd-browse[page-subtype="home"] #primary > ytd-rich-grid-renderer,
    ytd-browse[page-subtype="home"] ytd-rich-section-list-renderer,
    ytd-browse[page-subtype="home"] #header,
    ytd-browse[page-subtype="home"] .ytd-browse-chips-wrapper {
      display: none !important;
    }
    /* Homepage message, visible until Subscriptions opens */
    ytd-browse[page-subtype="home"] #primary {
      display: flex !important;
      justify-content: center;
      align-items: center;
      min-height: 60vh;
    }
    ytd-browse[page-subtype="home"] #primary::before {
      content: 'Focus Mode — Use the search bar';
      font-size: 20px;
      color: #444;
      font-family: 'YouTube Sans', 'Roboto', sans-serif;
      font-weight: 500;
    }
    /* Trending / Explore feed */
    ytd-browse[page-subtype="trending"] #contents {
      display: none !important;
    }
    /* Homepage chips / categories bar */
    #chips-wrapper.ytd-feed-filter-chip-bar-renderer,
    ytd-feed-filter-chip-bar-renderer {
      display: none !important;
    }
    /* Home and Explore entries in the menu. One by one: YouTube puts the whole
       menu in a single section, so hiding a section can hide everything. */
    ytd-guide-entry-renderer:has(a[title="Home"]),
    ytd-mini-guide-entry-renderer:has(a[title="Home"]),
    ytd-guide-entry-renderer:has(a[title="Music"]),
    ytd-guide-entry-renderer:has(a[title="Gaming"]),
    ytd-guide-entry-renderer:has(a[title="Sports"]),
    ytd-guide-entry-renderer:has(a[title="YouTube Music"]),
    ytd-guide-entry-renderer:has(a[title="YouTube Kids"]),
    ytd-guide-entry-renderer:has(a[title="Report history"]),
    #footer.ytd-guide-renderer,
    ytd-guide-renderer #footer,
    ytd-mini-guide-entry-renderer:has(a[title="Music"]),
    ytd-mini-guide-entry-renderer:has(a[title="Gaming"]),
    ytd-mini-guide-entry-renderer:has(a[title="Sports"]) {
      display: none !important;
    }
    /* "For You" / recommendation shelves */
    ytd-rich-shelf-renderer:not([is-shorts]) {
      display: none !important;
    }`,
    sidebar: `
    /* Suggestions beside the video */
    ytd-watch-next-secondary-results-renderer,
    #related {
      display: none !important;
    }
    /* The whole column, so the player gets its width. A live stream keeps it for
       its chat (isChatReplay below reads the same .ytp-live marker). */
    ytd-watch-flexy:not(:has(.ytp-time-display.ytp-live)) #secondary.ytd-watch-flexy,
    ytd-watch-flexy:not(:has(ytd-live-chat-frame)) #secondary.ytd-watch-flexy {
      display: none !important;
    }
    ytd-watch-flexy[flexy][is-two-columns_]:not(:has(.ytp-time-display.ytp-live)) #primary.ytd-watch-flexy,
    ytd-watch-flexy[flexy][is-two-columns_]:not(:has(ytd-live-chat-frame)) #primary.ytd-watch-flexy {
      max-width: 100% !important;
    }`,
    endscreen: `
    /* End screen suggestions & cards */
    .ytp-ce-element,
    .ytp-endscreen-content,
    .ytp-suggestion-set,
    .ytp-cards-teaser,
    .ytp-ce-covering-overlay,
    .ytp-ce-element-show {
      display: none !important;
    }
    /* Fullscreen: no "more videos" grid (its tiles are hidden above, leaving an
       empty dark panel); show the title, description and comments below instead */
    .ytp-fullscreen-grid {
      display: none !important;
    }
    ytd-watch-flexy[fullscreen] #columns.ytd-watch-flexy {
      display: flex !important;
    }`,
    shorts: `
    /* Shorts in the menu */
    ytd-guide-entry-renderer:has(a[href="/shorts/"]),
    ytd-mini-guide-entry-renderer:has(a[href="/shorts/"]),
    ytd-guide-entry-renderer:has(a[title="Shorts"]),
    ytd-mini-guide-entry-renderer:has(a[title="Shorts"]) {
      display: none !important;
    }
    /* Shorts shelves */
    ytd-rich-shelf-renderer[is-shorts],
    ytd-reel-shelf-renderer {
      display: none !important;
    }`,
  };
  const PARTS = Object.keys(CSS);
  const partKey = (part) => `unhook_${part}`;
  let parts = {}; // { home: true, … }: what is hidden now

  function inject() {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(style);
    }
    const css = PARTS.filter((part) => parts[part]).map((part) => CSS[part]).join("\n");
    if (style.textContent !== css) style.textContent = css;
  }

  function remove() {
    const el = document.getElementById(STYLE_ID);
    if (el) el.remove();
  }

  function isYouTubeHome() {
    return location.pathname === "/" || location.pathname === "";
  }

  function redirectHomeToSubscriptions() {
    if (!enabled || !parts.home || !isYouTubeHome()) return;
    location.replace(`${location.origin}${SUBSCRIPTIONS_PATH}`);
  }

  function handleNavigation() {
    redirectHomeToSubscriptions();
    collapseChatReplay();
  }

  // Recorded streams: YouTube keeps the chat replay open and, because the sidebar
  // above is hidden, it only shows up in fullscreen and theater mode. Close it
  // with YouTube's own button so the player keeps its full width. Live chat on
  // live streams is left alone, and so is a replay the user reopens.
  function videoId() {
    return new URLSearchParams(location.search).get("v") || location.pathname;
  }

  // A replay once the player knows: live streams mark the time display with
  // .ytp-live; before the video has metadata we cannot tell, so wait. YouTube
  // usually loads the chat iframe without a src attribute, so that is only a hint.
  function isChatReplay(frame) {
    if ((frame.querySelector("iframe")?.getAttribute("src") || "").includes("live_chat_replay")) return true;
    const player = document.getElementById("movie_player");
    const video = player?.querySelector("video");
    if (!video || video.readyState < 1) return false;
    return !player.querySelector(".ytp-time-display.ytp-live");
  }

  function collapseChatReplay() {
    if (!enabled || !parts.sidebar || chatOpenedByUserFor === videoId()) return;
    for (const frame of document.querySelectorAll("ytd-live-chat-frame:not([collapsed])")) {
      if (!isChatReplay(frame)) continue;
      const button = frame.querySelector("#show-hide-button button, #show-hide-button tp-yt-paper-button");
      if (button) button.click();
    }
  }


  // YouTube turns the wheel in fullscreen into its suggestions grid and blocks
  // page scrolling. Scroll the page itself so the info below the video is reachable.
  // Registered at document_start, so it runs before YouTube's own listener.
  function scrollFullscreenPage(event) {
    if (!enabled || !parts.endscreen || !(document.fullscreenElement || document.webkitFullscreenElement) || event.ctrlKey || !event.deltaY) return;
    if (!document.querySelector("ytd-watch-flexy[fullscreen]")) return;
    if (event.target instanceof Element && event.target.closest(".ytp-popup, .ytp-settings-menu")) return;
    const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? window.innerHeight : 1;
    event.preventDefault();
    event.stopImmediatePropagation();
    (document.scrollingElement || document.documentElement).scrollBy(0, event.deltaY * unit);
  }

  function rememberUserChatToggle(event) {
    if (event.isTrusted && event.target instanceof Element && event.target.closest("ytd-live-chat-frame #show-hide-button")) {
      chatOpenedByUserFor = videoId();
    }
  }

  function startPlayerWatch() {
    if (chatObserver) return;
    chatObserver = new MutationObserver((records) => {
      if (records.some((r) => r.target.closest?.("ytd-live-chat-frame"))) collapseChatReplay();
    });
    chatObserver.observe(document.documentElement, {
      subtree: true, attributes: true, attributeFilter: ["src", "collapsed"],
    });
    document.addEventListener("click", rememberUserChatToggle, true);
    document.addEventListener("fullscreenchange", collapseChatReplay);
    document.addEventListener("webkitfullscreenchange", collapseChatReplay);
    document.addEventListener("loadedmetadata", collapseChatReplay, true);
    document.addEventListener("playing", collapseChatReplay, true);
    window.addEventListener("wheel", scrollFullscreenPage, { capture: true, passive: false });
    collapseChatReplay();
  }

  function stopPlayerWatch() {
    if (!chatObserver) return;
    chatObserver.disconnect();
    chatObserver = null;
    document.removeEventListener("click", rememberUserChatToggle, true);
    document.removeEventListener("fullscreenchange", collapseChatReplay);
    document.removeEventListener("webkitfullscreenchange", collapseChatReplay);
    document.removeEventListener("loadedmetadata", collapseChatReplay, true);
    document.removeEventListener("playing", collapseChatReplay, true);
    window.removeEventListener("wheel", scrollFullscreenPage, { capture: true });
  }

  function startNavigationWatch() {
    if (watchingNavigation) return;
    watchingNavigation = true;
    window.addEventListener("popstate", handleNavigation);
    window.addEventListener("pageshow", handleNavigation);
    document.addEventListener("yt-navigate-finish", handleNavigation);
  }

  function stopNavigationWatch() {
    if (!watchingNavigation) return;
    watchingNavigation = false;
    window.removeEventListener("popstate", handleNavigation);
    window.removeEventListener("pageshow", handleNavigation);
    document.removeEventListener("yt-navigate-finish", handleNavigation);
  }

  // Applied live: enable/disable, site pause and each part's own switch.
  HolsterContent.watch(["unhook_enabled", ...PARTS.map(partKey)], (data, { paused }) => {
    enabled = data.unhook_enabled !== false && !paused;
    parts = Object.fromEntries(PARTS.map((part) => [part, data[partKey(part)] !== false]));
    if (enabled) {
      redirectHomeToSubscriptions();
      inject();
      startNavigationWatch();
      startPlayerWatch();
      collapseChatReplay();
    } else {
      remove();
      stopNavigationWatch();
      stopPlayerWatch();
    }
  });
})();
