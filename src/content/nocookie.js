"use strict";

// Only use provider-specific controls. A generic "accept" or "agree" label
// can refer to unrelated actions elsewhere in the document.
(() => {
  if (HolsterContent.once("nocookie")) return;

  const decline = [
    "#CybotCookiebotDialogBodyButtonDecline", "#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll",
    "[data-cookiefirst-action=reject]", ".cky-btn-reject", ".cmplz-btn.cmplz-deny",
    "#didomi-notice-disagree-button", ".didomi-continue-without-agreeing",
    ".fc-cta-do-not-consent", "#iubenda-cs-reject-btn", "#onetrust-reject-all-handler",
    ".osano-cm-denyAll", '.qc-cmp2-summary-buttons button[mode="secondary"]', ".snigel-cmp-reject-all",
  ].join(",");
  const dismiss = [
    '.cc-btn.cc-dismiss', '#cookie_action_close_header', '.onetrust-close-btn-handler',
    '[class*="consent" i][aria-label="close" i]', '[class*="cookie" i][aria-label="close" i]',
  ].join(",");

  function choose(selector) {
    for (const control of document.querySelectorAll(selector)) {
      if (control.disabled || control.offsetParent === null || typeof control.click !== "function") continue;
      control.click();
      return true;
    }
    return false;
  }

  function sheet(hide) {
    try {
      chrome.runtime.sendMessage({ type: "nocookie:css", hide })?.catch(() => {});
    } catch { /* The extension may have been reloaded. */ }
  }

  function start(strict) {
    const timers = new Set();
    let done = false;
    let applied = false;
    function finish() {
      done = true;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    }
    function attempt(final, late = false) {
      if (done) return;
      if (choose(decline)) return finish();
      if (!final) return;
      if (strict || choose(dismiss)) return finish();
      // bannerSelector is generated from the packaged stylesheet.
      if (document.querySelector(bannerSelector)) {
        applied = true;
        sheet(true);
      } else if (!late) {
        timers.add(setTimeout(() => attempt(true, true), 10000));
        return;
      }
      finish();
    }
    for (const ms of [200, 700, 1500, 3000, 5000]) {
      timers.add(setTimeout(() => attempt(ms === 5000), ms));
    }
    return () => {
      finish();
      if (applied) sheet(false);
    };
  }

  let mode = "off";
  let cancel;
  HolsterContent.watch(["nocookie_enabled", "nocookie_reject_only"], (settings, { paused }) => {
    const strict = HolsterBuild.flags.nocookieRejectOnlyForced || settings.nocookie_reject_only === true;
    const next = paused || settings.nocookie_enabled === false ? "off" : strict ? "reject" : "fallback";
    if (mode === next) return;
    cancel?.();
    mode = next;
    cancel = mode === "off" ? undefined : start(strict);
  });
})();
