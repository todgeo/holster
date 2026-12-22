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

  // The page's own tokens, so numbers keep every digit ("1.10", 19-digit IDs)
  // and repeated keys stay visible: JSON.parse would change both. Only called
  // with text JSON.parse has accepted.
  const TOKEN = /[{}[\],:]|"[^"\\]*(?:\\.[^"\\]*)*"|[^\s{}[\],:"]+/g;
  const tokenText = (token) => (token[0] === '"' && token.includes("\\") ? JSON.stringify(JSON.parse(token)) : token);
  const typeOf = (token) => {
    if (token[0] === '"') return "string";
    if (token === "null") return "null";
    return token === "true" || token === "false" ? "bool" : "number";
  };

  // Nested { open, entries: [{ key, value }] } nodes with token strings as
  // leaves; containers past the depth limit become null.
  function tokenTree(tokens) {
    const root = { open: "[", entries: [] };
    const stack = [root];
    let key = null;
    let skipping = 0; // open containers below the depth limit
    const add = (value) => {
      stack[stack.length - 1].entries.push({ key, value });
      key = null;
    };
    for (const token of tokens) {
      if (token === "{" || token === "[") {
        if (skipping || stack.length > MAX_JSON_DEPTH) {
          if (!skipping) add(null);
          skipping += 1;
          continue;
        }
        const node = { open: token, entries: [] };
        add(node);
        stack.push(node);
      } else if (token === "}" || token === "]") {
        if (skipping) skipping -= 1;
        else stack.pop();
      } else if (!skipping && token !== "," && token !== ":") {
        if (stack[stack.length - 1].open === "{" && key === null) key = tokenText(token);
        else add(token);
      }
    }
    return root.entries[0].value;
  }

  // Indented like JSON.stringify(value, null, 2). Past the depth limit lines stop
  // moving right: 40 KB of nested brackets would otherwise become 800 MB of spaces.
  function prettyPrint(tokens) {
    const out = [];
    let depth = 0;
    const newline = () => out.push("\n", "  ".repeat(Math.min(depth, MAX_JSON_DEPTH)));
    tokens.forEach((token, index) => {
      if (token === "{" || token === "[") {
        out.push(token);
        depth += 1;
        if (!"}]".includes(tokens[index + 1])) newline();
      } else if (token === "}" || token === "]") {
        depth -= 1;
        if (!"{[".includes(tokens[index - 1])) newline();
        out.push(token);
      } else if (token === ",") {
        out.push(token);
        newline();
      } else out.push(token === ":" ? ": " : tokenText(token));
    });
    return out.join("");
  }

  function setCollapsed(toggle, collapsed) {
    const block = toggle.nextElementSibling;
    toggle.dataset.collapsed = String(collapsed);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    block.style.display = collapsed ? "none" : "";
    block.nextElementSibling.style.display = collapsed ? "inline" : "none";
  }

  function appendValue(parent, value, depth) {
    if (value === null) {
      parent.append(span("sl-jf-null", "[depth limit]"));
      return;
    }
    if (typeof value === "string") {
      parent.append(span("sl-jf-" + typeOf(value), tokenText(value)));
      return;
    }

    const { open, entries } = value;
    const isArray = open === "[";
    const close = isArray ? "]" : "}";
    if (entries.length === 0) {
      parent.append(open + close);
      return;
    }

    const toggle = span("sl-jf-toggle", open);
    toggle.tabIndex = 0;
    toggle.setAttribute("role", "button");
    toggle.setAttribute("aria-label", `${isArray ? "Array" : "Object"}, ${entries.length} ${entries.length === 1 ? "entry" : "entries"}`);
    const block = span("sl-jf-collapsible", "\n");
    const ellipsis = span("sl-jf-ellipsis", "...");
    const innerPad = "  ".repeat(depth + 1);

    entries.forEach((entry, index) => {
      block.append(innerPad);
      if (!isArray) block.append(span("sl-jf-key", entry.key), ": ");
      appendValue(block, entry.value, depth + 1);
      block.append(index < entries.length - 1 ? ",\n" : "\n");
    });

    parent.append(toggle, block, ellipsis, "  ".repeat(depth) + close);
    setCollapsed(toggle, false);
  }

  // navigator.clipboard is missing on plain http pages.
  async function copyText(text) {
    if (navigator.clipboard) return navigator.clipboard.writeText(text);
    const area = document.createElement("textarea");
    area.value = text;
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    if (!copied) throw new Error("copy failed");
    return undefined;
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

    if (raw.length > MAX_JSON_CHARS) return;
    try {
      JSON.parse(raw);
    } catch {
      return; // Can't parse — bail
    }
    const tokens = raw.match(TOKEN);

    // Inject styles
    const style = document.createElement("style");
    style.id = STYLE_ID;
    // Colours are the DESIGN.md tokens.
    style.textContent = `
      :root {
        color-scheme: light dark;
        --sl-jf-surface: #FFFFFF; --sl-jf-hover: #F0ECE4; --sl-jf-border: #CFC7B9;
        --sl-jf-text: #1F1C17; --sl-jf-muted: #6B6357; --sl-jf-accent: #A8501C;
        --sl-jf-code: #3E5F2A; --sl-jf-info: #2F6DB5; --sl-jf-warning: #9A6A00;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --sl-jf-surface: #1E1C19; --sl-jf-hover: #282521; --sl-jf-border: #48423A;
          --sl-jf-text: #EDE8DF; --sl-jf-muted: #A39A8C; --sl-jf-accent: #E08A4F;
          --sl-jf-code: #B5D39A; --sl-jf-info: #7FB0EC; --sl-jf-warning: #E3B341;
        }
      }
      body {
        margin: 0; padding: 0;
        background: var(--sl-jf-surface) !important;
        color: var(--sl-jf-text) !important;
        font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace !important;
        font-size: 13px !important;
        line-height: 1.5 !important;
      }
      .sl-jf-wrap {
        padding: 16px 24px;
        white-space: pre;
        overflow-x: auto;
        tab-size: 2;
      }
      .sl-jf-key { color: var(--sl-jf-accent); }
      .sl-jf-string { color: var(--sl-jf-code); }
      .sl-jf-number { color: var(--sl-jf-info); }
      .sl-jf-bool { color: var(--sl-jf-warning); }
      .sl-jf-null { color: var(--sl-jf-muted); font-style: italic; }
      .sl-jf-toggle {
        cursor: pointer;
        user-select: none;
        position: relative;
        border-radius: 4px;
      }
      .sl-jf-toggle:hover { background: var(--sl-jf-hover); }
      .sl-jf-toggle::before {
        content: "▼";
        display: inline-block;
        width: 7px;
        margin-left: -7px;
        font-size: 8px;
        vertical-align: 1px;
        color: var(--sl-jf-muted);
      }
      .sl-jf-toggle[data-collapsed="true"]::before { transform: rotate(-90deg); }
      .sl-jf-ellipsis { color: var(--sl-jf-muted); cursor: pointer; }
      .sl-jf-toolbar {
        position: fixed; top: 8px; right: 12px;
        display: flex; gap: 8px; z-index: 99999;
      }
      .sl-jf-toolbar button {
        height: 28px; padding: 0 12px;
        background: var(--sl-jf-surface);
        color: var(--sl-jf-text);
        border: 1px solid var(--sl-jf-border);
        border-radius: 6px;
        font: 500 12px system-ui, -apple-system, sans-serif;
        cursor: pointer;
      }
      .sl-jf-toolbar button:hover { background: var(--sl-jf-hover); }
      .sl-jf-toggle:focus-visible, .sl-jf-toolbar button:focus-visible {
        outline: 2px solid var(--sl-jf-accent);
        outline-offset: 2px;
      }
      @media (prefers-reduced-motion: no-preference) {
        .sl-jf-toggle::before { transition: transform 120ms; }
        .sl-jf-toolbar button { transition: background-color 120ms; }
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
      copyText(prettyPrint(tokens)).then(() => "Copied", () => "Copy failed").then((label) => {
        copyBtn.textContent = label;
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
    collapseBtn.textContent = "Collapse all";
    let allCollapsed = false;
    collapseBtn.addEventListener("click", () => {
      allCollapsed = !allCollapsed;
      for (const toggle of document.querySelectorAll(".sl-jf-toggle")) setCollapsed(toggle, allCollapsed);
      collapseBtn.textContent = allCollapsed ? "Expand all" : "Collapse all";
    });

    toolbar.appendChild(copyBtn);
    toolbar.appendChild(collapseBtn);
    toolbar.appendChild(rawBtn);

    // Formatted JSON
    const wrap = document.createElement("div");
    wrap.className = "sl-jf-wrap";
    const formatted = document.createDocumentFragment();
    appendValue(formatted, tokenTree(tokens), 0);
    wrap.append(formatted);
    document.body.replaceChildren(toolbar, wrap);

    // One handler for every bracket and its "..."
    const flip = (toggle) => setCollapsed(toggle, toggle.dataset.collapsed !== "true");
    wrap.addEventListener("click", (e) => {
      const toggle = e.target.closest(".sl-jf-toggle") ||
        e.target.closest(".sl-jf-ellipsis")?.previousElementSibling.previousElementSibling;
      if (toggle) flip(toggle);
    });
    wrap.addEventListener("keydown", (e) => {
      if ((e.key !== "Enter" && e.key !== " ") || !e.target.matches(".sl-jf-toggle")) return;
      e.preventDefault();
      flip(e.target);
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
