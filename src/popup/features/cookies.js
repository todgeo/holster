"use strict";

// Cookie Editor: view, edit, add, delete and export the active site's cookies.
//
// Every request names the cookie store of the active tab (Firefox/Zen
// containers: tab.cookieStoreId; Chrome private windows: the store that lists
// the tab), and every edit or delete reuses the cookie's own storeId,
// partitionKey and firstPartyDomain, so containers, partitioned (CHIPS) cookies
// and Firefox first-party isolation are handled. Engines that reject an option
// get the request again without it.
(() => {
  const { activeTab } = HolsterPopup;

  const cookieDomainEl = document.getElementById("cookieDomain");
  const cookieStoreEl = document.getElementById("cookieStore");
  const cookieCountEl = document.getElementById("cookieCount");
  const cookieListEl = document.getElementById("cookieList");
  const cookieStatusEl = document.getElementById("cookieStatus");

  const DEFAULT_STORES = new Set(["0", "firefox-default"]);
  const PRIVATE_STORES = new Set(["1", "firefox-private"]);
  const SAME_SITE = ["unspecified", "no_restriction", "lax", "strict"];

  const state = {
    url: "",
    domain: "",
    storeId: undefined, // undefined = the browser's default store
    cookies: [],
    partitionKeys: true, // false once the engine rejects `partitionKey`
    firstPartyIsolation: false, // true once Firefox demands `firstPartyDomain`
    firstPartyDomain: undefined, // this site's first-party domain under isolation
  };
  let loadSerial = 0;

  const messageOf = (error) => String(error?.message || error || "");

  function setStatus(text) {
    cookieStatusEl.textContent = text || "";
  }

  // Empty or unavailable list: what is missing, and what to do next.
  function showEmpty(text, hint = "") {
    const empty = document.createElement("div");
    empty.className = "empty";
    const title = document.createElement("strong");
    title.textContent = text;
    empty.append(HolsterPopup.icon("cookie"), title);
    if (hint) {
      const next = document.createElement("span");
      next.textContent = hint;
      empty.append(next);
    }
    cookieListEl.replaceChildren(empty);
    setToolbar(0);
  }

  // Export and Delete all only make sense with cookies to act on.
  function setToolbar(count) {
    cookieCountEl.hidden = count === 0;
    document.getElementById("btnExport").disabled = count === 0;
    document.getElementById("btnDeleteAll").disabled = count === 0;
  }

  /**
   * chrome.cookies[method](details) adapted to the engine:
   * - Firefox with first-party isolation rejects requests without
   *   `firstPartyDomain`: getAll retries with null (every first party), other
   *   calls with this site's first-party domain.
   * - Engines without partitioned cookies reject getAll's `partitionKey`.
   */
  async function callCookies(method, details) {
    let current = { ...details };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await chrome.cookies[method](current);
      } catch (error) {
        const message = messageOf(error);
        if (/firstPartyDomain/i.test(message) && !("firstPartyDomain" in current)) {
          state.firstPartyIsolation = true;
          if (method === "getAll") current = { ...current, firstPartyDomain: null };
          else if (typeof state.firstPartyDomain === "string") current = { ...current, firstPartyDomain: state.firstPartyDomain };
          else throw new Error("First-party isolation is on and this site has no cookies yet, so its first-party domain is unknown.");
          continue;
        }
        if (method === "getAll" && /partitionKey/i.test(message) && "partitionKey" in current) {
          state.partitionKeys = false;
          current = { ...current };
          delete current.partitionKey;
          continue;
        }
        throw error;
      }
    }
    throw new Error("The browser rejected the cookie request.");
  }

  // Cookie store of the tab: Firefox/Zen containers report it on the tab;
  // Chrome lists the tabs of each store (the private-window store is "1").
  async function storeIdFor(tab) {
    if (typeof tab.cookieStoreId === "string" && tab.cookieStoreId) return tab.cookieStoreId;
    if (typeof chrome.cookies.getAllCookieStores === "function") {
      try {
        const stores = await chrome.cookies.getAllCookieStores();
        const store = (stores || []).find((item) => Array.isArray(item.tabIds) && item.tabIds.includes(tab.id));
        if (store && typeof store.id === "string") return store.id;
      } catch {}
    }
    return undefined;
  }

  // Label for the cookie store, without extra permissions: nothing for the
  // default store, "Private" for private-browsing stores, "Container N" for
  // Firefox/Zen containers (firefox-container-N), otherwise the raw store id.
  function storeLabel(storeId) {
    if (!storeId || DEFAULT_STORES.has(storeId)) return "";
    if (PRIVATE_STORES.has(storeId)) return "Private";
    const container = /^firefox-container-(\d+)$/.exec(storeId);
    if (container) return `Container ${container[1]}`;
    return `Cookie store: ${storeId}`;
  }

  // Under first-party isolation: the cookie first-party domain that this host
  // belongs to (the longest one the host equals or is a subdomain of).
  function firstPartyDomainFor(host, cookies) {
    let best;
    for (const cookie of cookies) {
      const fpd = cookie.firstPartyDomain;
      if (typeof fpd !== "string" || !fpd) continue;
      if ((host === fpd || host.endsWith(`.${fpd}`)) && (!best || fpd.length > best.length)) best = fpd;
    }
    return best;
  }

  // Fields that select exactly this cookie: its store, partition and first party.
  function identity(cookie) {
    const details = {};
    if (typeof cookie.storeId === "string") details.storeId = cookie.storeId;
    else if (state.storeId) details.storeId = state.storeId;
    if (cookie.partitionKey && typeof cookie.partitionKey === "object") details.partitionKey = { ...cookie.partitionKey };
    if (typeof cookie.firstPartyDomain === "string") details.firstPartyDomain = cookie.firstPartyDomain;
    return details;
  }

  function cookieUrl(secure, domain, path) {
    return `${secure ? "https" : "http"}://${String(domain).replace(/^\./, "")}${path || "/"}`;
  }

  function removeDetails(cookie) {
    return { url: cookieUrl(cookie.secure, cookie.domain, cookie.path), name: cookie.name, ...identity(cookie) };
  }

  async function removeCookie(cookie) {
    await callCookies("remove", removeDetails(cookie));
  }

  async function loadCookies(requestPermission = false) {
    const serial = ++loadSerial;
    setStatus("");
    if (chrome.permissions) {
      // Chrome and Safari: `cookies` is optional and requested from the nav
      // click (the request starts before the first await, keeping the user
      // gesture). Zen: a required permission, only checked.
      const granted = await HolsterPopup.ensurePermission("cookies", requestPermission);
      if (serial !== loadSerial) return;
      if (!granted) {
        cookieDomainEl.textContent = "Cookie access not granted";
        cookieStoreEl.hidden = true;
        cookieCountEl.textContent = "0";
        state.cookies = [];
        showEmpty(requestPermission ? "Allow cookie access to use the editor." : "Click the Cookies tab again to allow access.");
        return;
      }
    }
    const tab = await activeTab();
    let url = null;
    try {
      url = new URL(tab?.url || "");
    } catch {}
    if (!tab || !url || (url.protocol !== "http:" && url.protocol !== "https:")) {
      cookieDomainEl.textContent = "No accessible page";
      cookieStoreEl.hidden = true;
      cookieCountEl.textContent = "0";
      state.cookies = [];
      showEmpty("Not available on this page", "Browser and extension pages have no site cookies.");
      return;
    }
    state.url = tab.url;
    state.domain = url.hostname;
    state.storeId = await storeIdFor(tab);
    cookieDomainEl.textContent = state.domain;
    const label = storeLabel(state.storeId);
    cookieStoreEl.textContent = label;
    cookieStoreEl.hidden = !label;

    const query = { url: state.url };
    if (state.storeId) query.storeId = state.storeId;
    if (state.partitionKeys) query.partitionKey = {}; // every partition, plus unpartitioned cookies
    if (state.firstPartyIsolation) query.firstPartyDomain = null;
    let cookies;
    try {
      cookies = (await callCookies("getAll", query)) || [];
    } catch (error) {
      if (serial !== loadSerial) return;
      cookieCountEl.textContent = "0";
      state.cookies = [];
      showEmpty("Could not read cookies", "Use Refresh to try again.");
      setStatus(messageOf(error));
      return;
    }
    if (serial !== loadSerial) return;
    cookies.sort((a, b) => a.name.localeCompare(b.name) || a.domain.localeCompare(b.domain) || a.path.localeCompare(b.path));
    state.cookies = cookies;
    state.firstPartyDomain = firstPartyDomainFor(state.domain, cookies);
    cookieCountEl.textContent = String(cookies.length);
    renderCookies(cookies);
  }

  // ---- Rendering (DOM nodes only; cookie data never becomes markup) ----------
  function element(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === "dataset") Object.assign(node.dataset, value);
      else if (key === "style" || key === "role") node.setAttribute(key, value);
      else node[key] = value;
    }
    node.append(...children);
    return node;
  }

  function field(labelText, input) {
    const id = `cookie-field-${field.counter = (field.counter || 0) + 1}`;
    input.id = id;
    return element("div", { className: "cookie-field" }, [element("label", { htmlFor: id, textContent: labelText }), input]);
  }

  // Short expiry for the collapsed row: "Session", "3 days", "6 months", "Expired".
  function expiresIn(cookie) {
    if (cookie.session || !cookie.expirationDate) return "Session";
    const days = (cookie.expirationDate * 1000 - Date.now()) / 86400000;
    if (days < 0) return "Expired";
    if (days < 1) return "Today";
    if (days < 60) return `${Math.round(days)} ${Math.round(days) === 1 ? "day" : "days"}`;
    if (days < 730) return `${Math.round(days / 30)} months`;
    return `${Math.round(days / 365)} years`;
  }

  function describe(cookie) {
    const parts = [`Secure: ${cookie.secure ? "Yes" : "No"}`, `HttpOnly: ${cookie.httpOnly ? "Yes" : "No"}`];
    parts.push(cookie.session || !cookie.expirationDate
      ? "Expires: end of session"
      : `Expires: ${new Date(cookie.expirationDate * 1000).toLocaleString()}`);
    if (cookie.partitionKey?.topLevelSite) parts.push(`Partitioned under ${cookie.partitionKey.topLevelSite}`);
    if (cookie.firstPartyDomain) parts.push(`First party: ${cookie.firstPartyDomain}`);
    return parts.join("; ");
  }

  function renderCookie(cookie, index) {
    const nameInput = element("input", { type: "text", value: cookie.name, dataset: { field: "name", i: String(index) } });
    const valueInput = element("input", { type: "password", value: cookie.value, dataset: { field: "value", i: String(index) } });
    const domainInput = element("input", { type: "text", value: cookie.domain, dataset: { field: "domain", i: String(index) } });
    const pathInput = element("input", { type: "text", value: cookie.path, dataset: { field: "path", i: String(index) } });
    const sameSiteSelect = element("select", { dataset: { field: "sameSite", i: String(index) } },
      [...new Set([cookie.sameSite || "unspecified", ...SAME_SITE])].map((value) => element("option", { value, textContent: value })));
    sameSiteSelect.value = cookie.sameSite || "unspecified";

    const reveal = element("button", { type: "button", className: "cookie-reveal", textContent: "Reveal" });
    reveal.addEventListener("click", () => {
      const revealing = valueInput.type === "password";
      valueInput.type = revealing ? "text" : "password";
      reveal.textContent = revealing ? "Hide" : "Reveal";
    });

    const advanced = element("div", { className: "advanced-fields", dataset: { advf: String(index) } }, [
      field("Domain", domainInput),
      field("Path", pathInput),
      field("SameSite", sameSiteSelect),
      element("p", { className: "cookie-meta", textContent: describe(cookie) }),
    ]);
    const advancedToggle = element("button", { type: "button", className: "advanced-toggle", textContent: "Show advanced", dataset: { adv: String(index) } });
    advancedToggle.setAttribute("aria-expanded", "false");
    advancedToggle.addEventListener("click", () => {
      const shown = advanced.classList.toggle("show");
      advancedToggle.textContent = shown ? "Hide advanced" : "Show advanced";
      advancedToggle.setAttribute("aria-expanded", String(shown));
    });

    const save = element("button", { type: "button", className: "btn btn-primary btn-sm btn-save", textContent: "Save", dataset: { saveidx: String(index) } });
    save.addEventListener("click", () => saveCookie(index, {
      name: nameInput.value,
      value: valueInput.value,
      domain: domainInput.value.trim(),
      path: pathInput.value.trim() || "/",
      sameSite: sameSiteSelect.value,
    }));
    const quickDelete = element("button", { type: "button", className: "cookie-del", title: "Delete", dataset: { delidx: String(index) } }, [HolsterPopup.icon("trash")]);
    quickDelete.setAttribute("aria-label", `Delete cookie ${cookie.name}`);
    quickDelete.addEventListener("click", () => deleteCookie(index));

    // Value: the label row carries the Reveal toggle.
    const valueField = field("Value", valueInput);
    const valueLabel = valueField.querySelector("label");
    const labelRow = element("div", { className: "field-label-row" }, [valueLabel, reveal]);
    valueField.prepend(labelRow);

    const badges = [];
    if (cookie.partitionKey?.topLevelSite) badges.push("partitioned");
    const label = element("span", { className: "cookie-name", textContent: cookie.name + (badges.length ? ` (${badges.join(", ")})` : "") });
    const meta = element("span", { className: "cookie-when", textContent: expiresIn(cookie) });
    // Two sibling controls: expand/collapse (name + chevron) and delete.
    const expand = element("button", { type: "button", className: "cookie-toggle" }, [
      element("span", { className: "cookie-chevron" }, [HolsterPopup.icon("chevron-down")]),
      label,
      meta,
    ]);
    expand.setAttribute("aria-expanded", "false");
    const row = element("div", { className: "cookie-row" }, [expand, quickDelete]);
    const item = element("div", { className: "cookie-item", dataset: { idx: String(index) } }, [
      row,
      element("div", { className: "cookie-details" }, [
        field("Name", nameInput),
        valueField,
        advancedToggle,
        advanced,
        element("div", { className: "cookie-actions" }, [save]),
      ]),
    ]);
    expand.addEventListener("click", () => expand.setAttribute("aria-expanded", String(item.classList.toggle("expanded"))));
    return item;
  }

  function renderCookies(cookies) {
    if (!cookies.length) {
      showEmpty("No cookies for this site", "Use Add to create one.");
      return;
    }
    cookieListEl.replaceChildren(...cookies.map(renderCookie));
    setToolbar(cookies.length);
  }

  // ---- Actions ---------------------------------------------------------------
  async function deleteCookie(index) {
    const cookie = state.cookies[index];
    if (!cookie) return;
    const confirmed = await HolsterPopup.confirm(`Delete the cookie "${cookie.name}" for ${cookie.domain}? This may sign you out.`, {
      confirmLabel: "Delete",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await removeCookie(cookie);
      await loadCookies();
      setStatus(`Deleted ${cookie.name}.`);
    } catch (error) {
      setStatus(`Could not delete ${cookie.name}: ${messageOf(error)}`);
    }
  }

  async function saveCookie(index, fields) {
    const original = state.cookies[index];
    if (!original) return;
    if (!fields.domain) {
      setStatus("Domain cannot be empty.");
      return;
    }
    const details = {
      url: cookieUrl(original.secure, fields.domain, fields.path),
      name: fields.name,
      value: fields.value,
      path: fields.path,
      secure: original.secure,
      httpOnly: original.httpOnly,
      ...identity(original),
    };
    if (SAME_SITE.includes(fields.sameSite) && fields.sameSite !== "unspecified") details.sameSite = fields.sameSite;
    // Host-only cookies stay host-only unless the domain was edited.
    if (!original.hostOnly || fields.domain !== original.domain) details.domain = fields.domain;
    if (!original.session && original.expirationDate) details.expirationDate = original.expirationDate;
    try {
      // Write the new cookie first; remove the old one only once that worked
      // and the edit changed which cookie this is.
      const written = await callCookies("set", details);
      if (written === null) throw new Error(chrome.runtime.lastError?.message || "The browser refused the cookie.");
      const moved = fields.name !== original.name || fields.domain !== original.domain || fields.path !== original.path;
      if (moved) await removeCookie(original);
      await loadCookies();
      setStatus(`Saved ${fields.name}.`);
    } catch (error) {
      setStatus(`Could not save ${fields.name}: ${messageOf(error)}`);
    }
  }

  document.getElementById("btnDeleteAll").addEventListener("click", async () => {
    const cookies = state.cookies;
    if (!cookies.length) return;
    const confirmed = await HolsterPopup.confirm(`Delete all ${cookies.length} cookies for ${state.domain}? This may sign you out.`, {
      confirmLabel: "Delete all",
      danger: true,
    });
    if (!confirmed) return;
    let failed = 0;
    for (const cookie of cookies) {
      try {
        await removeCookie(cookie);
      } catch (error) {
        failed += 1;
        globalThis.HolsterDiagnostics?.record("cookies:delete", error);
      }
    }
    await loadCookies();
    setStatus(failed ? `${failed} cookie(s) could not be deleted.` : "");
  });

  document.getElementById("btnRefresh").addEventListener("click", () => loadCookies());

  document.getElementById("btnExport").addEventListener("click", async () => {
    const cookies = state.cookies;
    if (!cookies.length) return;
    const confirmed = await HolsterPopup.confirm(`Export ${cookies.length} cookies for ${state.domain}? The file may contain active sign-in tokens.`, {
      confirmLabel: "Export",
    });
    if (!confirmed) return;
    const blob = new Blob([JSON.stringify(cookies, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `cookies-${state.domain}-${Date.now()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // ---- Add Cookie dialog -----------------------------------------------------
  const addModal = document.getElementById("addModal");
  const addOpener = document.getElementById("btnAdd");
  const newName = document.getElementById("newName");
  const newValue = document.getElementById("newValue");
  const newDomain = document.getElementById("newDomain");
  const newPath = document.getElementById("newPath");

  function closeAddModal() {
    addModal.classList.remove("show");
    addOpener.focus();
  }

  addOpener.addEventListener("click", () => {
    newDomain.value = state.domain;
    newPath.value = "/";
    newName.value = "";
    newValue.value = "";
    addModal.classList.add("show");
    newName.focus();
  });
  document.getElementById("modalCancel").addEventListener("click", closeAddModal);
  addModal.addEventListener("click", (event) => {
    if (event.target === addModal) closeAddModal();
  });
  addModal.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeAddModal();
    }
  });
  document.getElementById("modalSave").addEventListener("click", async () => {
    const name = newName.value.trim();
    if (!name) {
      newName.focus();
      return;
    }
    const domain = newDomain.value.trim() || state.domain;
    const path = newPath.value.trim() || "/";
    const secure = state.url.startsWith("https:");
    const details = { url: cookieUrl(secure, domain, path), name, value: newValue.value, path, secure };
    // "example.com" (the page's own host) makes a host-only cookie; ".example.com" a domain cookie.
    if (domain !== state.domain) details.domain = domain;
    if (state.storeId) details.storeId = state.storeId;
    if (state.firstPartyIsolation && typeof state.firstPartyDomain === "string") details.firstPartyDomain = state.firstPartyDomain;
    try {
      const written = await callCookies("set", details);
      if (written === null) throw new Error(chrome.runtime.lastError?.message || "The browser refused the cookie.");
      closeAddModal();
      await loadCookies();
      setStatus(`Added ${name}.`);
    } catch (error) {
      closeAddModal();
      setStatus(`Could not add ${name}: ${messageOf(error)}`);
    }
  });

  HolsterPopup.register({ id: "cookies", label: "Cookies", icon: "cookie", load: ({ userInitiated } = {}) => loadCookies(userInitiated) });
})();
