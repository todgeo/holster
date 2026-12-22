// ═══════════════════════════════════
//  holster: JSON Formatter
//  Auto-detects pure JSON pages and formats with syntax highlighting
// ═══════════════════════════════════
(() => {
  if (HolsterContent.once("jsonformat")) return;

  const STYLE_ID = "sl-jsonformat";
  const MAX_JSON_CHARS = 1_000_000;
  const MAX_JSON_DEPTH = 100;
  let isJson = null;          // decided once, from the page as it was served
  let originalNodes = null;   // the page's own <body> children while formatted
  let showRaw = false;        // "Raw" was clicked: stay raw until the next enable

  function isJsonPage() {
    // Primary signal: content type
    const ct = document.contentType || "";
    if (ct.includes("json")) return true;

    // Fallback: single <pre> with valid JSON (APIs served as text/plain)
    const body = document.body;
    if (!body) return false;

    // Reject pages with real HTML structure
    const children = body.children;
    if (children.length !== 1) return false;
    if (children[0].tagName !== "PRE") return false;

    // Check if <pre> contains valid JSON
    const text = children[0].textContent.trim();
    if (!text) return false;
    if (text.length > MAX_JSON_CHARS) return false;
    // Quick check: must start with { or [
    if (text[0] !== "{" && text[0] !== "[") return false;
    try {
      JSON.parse(text);
      return true;
    } catch {
      return false;
    }
  }

  function span(className, text) {
    const node = document.createElement("span");
    node.className = className;
    node.textContent = text;
    return node;
  }

  function appendValue(parent, value, depth) {
    if (depth >= MAX_JSON_DEPTH) {
      parent.append(span("sl-jf-null", "[depth limit]"));
      return;
    }

    if (value === null || typeof value !== "object") {
      const text = JSON.stringify(value);
      const type = text === "null" ? "null" : typeof value === "boolean" ? "bool" : typeof value;
      parent.append(span("sl-jf-" + type, text));
      return;
    }

    const isArray = Array.isArray(value);
    const open = isArray ? "[" : "{";
    const close = isArray ? "]" : "}";
    const entries = isArray ? value : Object.keys(value);
    if (entries.length === 0) {
      parent.append(open + close);
      return;
    }

    const toggle = span("sl-jf-toggle", open);
    toggle.dataset.collapsed = "false";
    const block = span("sl-jf-collapsible", "\n");
    const ellipsis = span("sl-jf-ellipsis", "...");
    ellipsis.style.display = "none";
    const innerPad = "  ".repeat(depth + 1);

    entries.forEach((entry, index) => {
      block.append(innerPad);
      if (!isArray) block.append(span("sl-jf-key", '"' + entry + '"'), ": ");
      appendValue(block, isArray ? entry : value[entry], depth + 1);
      block.append(index < entries.length - 1 ? ",\n" : "\n");
    });

    parent.append(toggle, block, ellipsis, "  ".repeat(depth) + close);
  }

  function applyJsonFormat() {
    if (originalNodes || !document.body) return;
    // Get raw JSON text
    let raw = "";
    if (document.body.children.length === 1 && document.body.children[0].tagName === "PRE") {
      raw = document.body.children[0].textContent;
    } else if (document.body.querySelector("pre")) {
      raw = document.body.querySelector("pre").textContent;
    } else {
      raw = document.body.textContent;
    }

    let parsed;
    try {
      if (raw.length > MAX_JSON_CHARS) return;
      parsed = JSON.parse(raw.trim());
    } catch {
      return; // Can't parse — bail
    }

    // Inject styles
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      body {
        margin: 0; padding: 0;
        background: #1a1a2e !important;
        color: #e0e0e0 !important;
        font-family: 'SF Mono', 'Consolas', 'Monaco', 'Menlo', monospace !important;
        font-size: 13px !important;
        line-height: 1.5 !important;
      }
      .sl-jf-wrap {
        padding: 16px 20px;
        white-space: pre;
        overflow-x: auto;
        tab-size: 2;
      }
      .sl-jf-key { color: #e94560; }
      .sl-jf-string { color: #a8d8a8; }
      .sl-jf-number { color: #6ab0f3; }
      .sl-jf-bool { color: #f3d86a; }
      .sl-jf-null { color: #888; font-style: italic; }
      .sl-jf-toggle {
        cursor: pointer;
        user-select: none;
        position: relative;
      }
      .sl-jf-toggle:hover { text-decoration: underline; }
      .sl-jf-toggle::before {
        content: "▼";
        display: inline-block;
        width: 1em;
        margin-left: -1em;
        font-size: 10px;
        color: #666;
        transition: transform 0.15s;
      }
      .sl-jf-toggle[data-collapsed="true"]::before {
        transform: rotate(-90deg);
      }
      .sl-jf-ellipsis {
        color: #666;
        cursor: pointer;
      }
      .sl-jf-toolbar {
        position: fixed; top: 8px; right: 12px;
        display: flex; gap: 6px; z-index: 99999;
      }
      .sl-jf-toolbar button {
        padding: 5px 10px;
        background: #16213e;
        color: #aaa;
        border: 1px solid #2a2a4a;
        border-radius: 5px;
        font-size: 11px;
        font-family: -apple-system, sans-serif;
        cursor: pointer;
        transition: background 0.15s, color 0.15s;
      }
      .sl-jf-toolbar button:hover {
        background: #1b2a4a;
        color: #fff;
      }
    `;

    // Replace body content; the original nodes are kept so the page can be
    // restored when the formatter is turned off or the site is paused.
    (document.head || document.documentElement).appendChild(style);
    originalNodes = [...document.body.childNodes];

    // Toolbar
    const toolbar = document.createElement("div");
    toolbar.className = "sl-jf-toolbar";

    const copyBtn = document.createElement("button");
    copyBtn.textContent = "Copy";
    copyBtn.addEventListener("click", () => {
      navigator.clipboard.writeText(JSON.stringify(parsed, null, 2)).then(() => {
        copyBtn.textContent = "Copied!";
        setTimeout(() => { copyBtn.textContent = "Copy"; }, 1500);
      });
    });

    const rawBtn = document.createElement("button");
    rawBtn.textContent = "Raw";
    rawBtn.addEventListener("click", () => {
      showRaw = true;
      removeFormat();
    });

    const collapseBtn = document.createElement("button");
    collapseBtn.textContent = "Collapse All";
    collapseBtn.addEventListener("click", () => {
      const all = document.querySelectorAll(".sl-jf-toggle");
      const shouldCollapse = collapseBtn.textContent === "Collapse All";
      all.forEach((t) => {
        t.dataset.collapsed = shouldCollapse ? "true" : "false";
        const block = t.nextElementSibling;
        const ellipsis = block.nextElementSibling;
        if (block) block.style.display = shouldCollapse ? "none" : "";
        if (ellipsis) ellipsis.style.display = shouldCollapse ? "inline" : "none";
      });
      collapseBtn.textContent = shouldCollapse ? "Expand All" : "Collapse All";
    });

    toolbar.appendChild(copyBtn);
    toolbar.appendChild(collapseBtn);
    toolbar.appendChild(rawBtn);

    // Formatted JSON
    const wrap = document.createElement("div");
    wrap.className = "sl-jf-wrap";
    const formatted = document.createDocumentFragment();
    appendValue(formatted, parsed, 0);
    wrap.append(formatted);
    document.body.replaceChildren(toolbar, wrap);

    // Toggle click handler (event delegation)
    wrap.addEventListener("click", (e) => {
      const toggle = e.target.closest(".sl-jf-toggle");
      if (!toggle) return;
      const collapsed = toggle.dataset.collapsed === "true";
      toggle.dataset.collapsed = collapsed ? "false" : "true";
      const block = toggle.nextElementSibling;
      const ellipsis = block.nextElementSibling;
      if (block) block.style.display = collapsed ? "" : "none";
      if (ellipsis) ellipsis.style.display = collapsed ? "none" : "inline";
    });
  }

  function removeFormat() {
    document.getElementById(STYLE_ID)?.remove();
    if (!originalNodes) return;
    document.body?.replaceChildren(...originalNodes);
    originalNodes = null;
  }

  let enabled = false;
  function sync() {
    if (!enabled) {
      showRaw = false;
      removeFormat();
      return;
    }
    if (showRaw) return;
    if (!document.body) return; // injected at document_start: wait for the body
    isJson ??= isJsonPage();
    if (isJson) applyJsonFormat();
  }

  // Applied live on enable/disable and site pause.
  HolsterContent.watch(["jsonformat_enabled"], (data, { paused }) => {
    enabled = data.jsonformat_enabled !== false && !paused;
    sync();
  });
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", sync, { once: true });
  }
})();
