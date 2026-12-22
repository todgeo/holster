"use strict";

// X Dim: custom dim theme for X / Twitter. Writes storage only; content/xdim.js
// applies enable/disable, theme and hue live.
(() => {
  // The site this tool is made for (X / Twitter); also places it under "This page".
  const onX = (host) => /(^|\.)(x|twitter)\.com$/.test(host);

  const { saveLocal } = HolsterPopup;

  const xdimToggle = document.getElementById("xdimToggle");
  const xdimStatus = document.getElementById("xdimStatus");
  const xdimPreview = document.getElementById("xdimPreview");
  const xdimHueSlider = document.getElementById("xdimHueSlider");
  const xdimHueVal = document.getElementById("xdimHueVal");
  const xdimCustomHueSection = document.getElementById("xdimCustomHueSection");
  const xdimDots = document.querySelectorAll(".xdim-dot");
  const xdimThemeName = document.getElementById("xdimThemeName");

  const XDIM_THEMES = {
    dim:   { hue: 210, sat: 34 },
    slate: { hue: 210, sat: 8  },
    jade:  { hue: 150, sat: 34 },
    plum:  { hue: 270, sat: 34 },
    dusk:  { hue: 330, sat: 34 },
    ember: { hue: 25,  sat: 34 },
  };

  let xdimTheme = "dim";
  let xdimCustomHue = 210;

  let ctx = { host: "", paused: false };

  async function loadXDim() {
    ctx = await HolsterPopup.pageContext();
    const data = await chrome.storage.local.get(["xdim_enabled", "xdim_theme", "xdim_customHue"]);
    const enabled = data.xdim_enabled === true;
    xdimTheme = data.xdim_theme || "dim";
    xdimCustomHue = Number.isFinite(data.xdim_customHue) ? data.xdim_customHue : 210;

    xdimToggle.checked = enabled;
    xdimHueSlider.value = xdimCustomHue;
    xdimHueVal.textContent = xdimCustomHue + "°";

    updateXDimStatus(enabled);
    updateXDimThemeDots();
    updateXDimPreview();
  }

  function updateXDimStatus(on) {
    const name = xdimTheme === "custom" ? `Custom ${xdimCustomHue}°` : xdimTheme[0].toUpperCase() + xdimTheme.slice(1);
    HolsterPopup.siteStatus(xdimStatus, {
      on, ctx, appliesHere: onX(ctx.host),
      acting: `${name} theme on X`, elsewhere: `${name} theme. Works on x.com.`, off: "Off. X uses its own theme.",
    });
  }

  function updateXDimThemeDots() {
    xdimDots.forEach((dot) => {
      dot.classList.toggle("active", dot.dataset.theme === xdimTheme);
      dot.setAttribute("aria-pressed", String(dot.dataset.theme === xdimTheme));
      if (dot.dataset.theme === xdimTheme) xdimThemeName.textContent = dot.title;
    });
    xdimCustomHueSection.classList.toggle("show", xdimTheme === "custom");
  }

  function getXDimHueSat() {
    if (xdimTheme === "custom") return { hue: xdimCustomHue, sat: 34 };
    return XDIM_THEMES[xdimTheme] || XDIM_THEMES.dim;
  }

  function updateXDimPreview() {
    const { hue: h, sat: s } = getXDimHueSat();
    const bSat = Math.round(s * 0.47);
    const bar = xdimPreview.querySelector(".xdim-preview-bar");
    const tweet = xdimPreview.querySelector(".xdim-preview-tweet");
    bar.style.background = `hsl(${h}, ${s}%, 16%)`;
    bar.style.color = `hsl(${h}, ${Math.round(s * 0.32)}%, 60%)`;
    tweet.style.background = `hsl(${h}, ${s}%, 13%)`;
    tweet.style.color = `hsl(${h}, ${Math.round(s * 0.32)}%, 60%)`;
    tweet.style.borderColor = `hsl(${h}, ${bSat}%, 26%)`;
  }

  xdimToggle.addEventListener("change", async () => {
    const enabled = xdimToggle.checked;
    updateXDimStatus(enabled);
    await saveLocal({ xdim_enabled: enabled });
  });

  xdimDots.forEach((dot) => {
    dot.addEventListener("click", async () => {
      xdimTheme = dot.dataset.theme;
      updateXDimThemeDots();
      updateXDimPreview();
      await saveLocal({ xdim_theme: xdimTheme });
    });
  });

  xdimHueSlider.addEventListener("input", () => {
    xdimCustomHue = parseInt(xdimHueSlider.value);
    xdimHueVal.textContent = xdimCustomHue + "°";
    updateXDimPreview();
  });
  xdimHueSlider.addEventListener("change", async () => {
    xdimCustomHue = parseInt(xdimHueSlider.value);
    await saveLocal({ xdim_customHue: xdimCustomHue });
  });

  HolsterPopup.register({
    privateWrites: true,
    id: "xdim", label: "X Dim", icon: "sun-moon", load: loadXDim,
    site: onX,
    state: ({ data, host, paused }) => !paused && onX(host) && data.xdim_enabled === true,
  });
})();
