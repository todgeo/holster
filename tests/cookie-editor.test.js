"use strict";

// Cookie editor: cookie stores (containers / private windows), partitioned
// cookies, Firefox first-party isolation, the optional permission (Chrome, Safari) and
// confirmation of destructive actions.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPopup, settle, readDist } = require("./helpers/extension.js");

async function flush() {
  for (let i = 0; i < 6; i += 1) await settle();
}

async function click(popup, selector) {
  const node = popup.document.querySelector(selector);
  assert.ok(node, `missing ${selector}`);
  node.click();
  await flush();
}

const plain = (value) => JSON.parse(JSON.stringify(value));

// Records every cookies.* call; `getAll` answers with `cookies` (or runs `onGetAll`).
function cookieApi(cookies, { onGetAll, onSet } = {}) {
  const calls = { getAll: [], remove: [], set: [] };
  return {
    calls,
    api: {
      getAll: async (details) => {
        calls.getAll.push(plain(details));
        if (onGetAll) return onGetAll(details, calls.getAll.length);
        return cookies.map((cookie) => ({ ...cookie }));
      },
      remove: async (details) => {
        calls.remove.push(plain(details));
        return { name: details.name };
      },
      set: async (details) => {
        calls.set.push(plain(details));
        if (onSet) return onSet(details);
        return { ...details };
      },
    },
  };
}

async function openCookies(t, target, { tab, cookies = [], getAll, set, extra } = {}) {
  const popup = await loadPopup(target, {}, { tabs: [tab || { id: 7, url: "https://example.com/page" }] });
  t.after(() => popup.window.close());
  const mock = cookieApi(cookies, { onGetAll: getAll, onSet: set });
  popup.chrome.cookies = mock.api;
  extra?.(popup.chrome);
  await click(popup, '#nav button[data-page="cookies"]');
  return { popup, calls: mock.calls };
}

const container = {
  name: "sid", value: "secret", domain: "example.com", hostOnly: true, path: "/", secure: true, httpOnly: true,
  sameSite: "lax", session: false, expirationDate: 2000000000, storeId: "firefox-container-2", firstPartyDomain: "",
};

test("Zen: requests use the tab's container store and label it without extra permissions", async (t) => {
  const { popup, calls } = await openCookies(t, "zen", {
    tab: { id: 7, url: "https://example.com/page", cookieStoreId: "firefox-container-2" },
    cookies: [container],
  });
  assert.deepEqual(calls.getAll[0], { url: "https://example.com/page", storeId: "firefox-container-2", partitionKey: {} });
  assert.equal(popup.document.getElementById("cookieStore").textContent, "Container 2");
  assert.equal(popup.document.getElementById("cookieStore").hidden, false);
  assert.equal(popup.document.getElementById("cookieCount").textContent, "1");

  // Delete one: confirmation first, then removal in the cookie's own store.
  await click(popup, '.cookie-del[data-delidx="0"]');
  assert.match(popup.document.querySelector(".confirm-dialog").textContent, /Delete the cookie "sid"/);
  await click(popup, ".confirm-dialog .btn-cancel");
  assert.deepEqual(calls.remove, []);
  await click(popup, '.cookie-del[data-delidx="0"]');
  await click(popup, ".confirm-dialog .confirm-danger");
  assert.deepEqual(calls.remove, [{ url: "https://example.com/", name: "sid", storeId: "firefox-container-2", firstPartyDomain: "" }]);
});

test("store labels: containers by number, private stores, raw ids otherwise; default store shows nothing", async (t) => {
  for (const [storeId, label] of [["firefox-container-5", "Container 5"], ["firefox-private", "Private"], ["custom-store", "Cookie store: custom-store"]]) {
    const opened = await openCookies(t, "zen", { tab: { id: 7, url: "https://example.com/", cookieStoreId: storeId } });
    assert.equal(opened.popup.document.getElementById("cookieStore").textContent, label, storeId);
    assert.equal(opened.popup.document.getElementById("cookieStore").hidden, false, storeId);
  }
  const plainStore = await openCookies(t, "zen", { tab: { id: 7, url: "https://example.com/", cookieStoreId: "firefox-default" } });
  assert.equal(plainStore.popup.document.getElementById("cookieStore").hidden, true);
  // The Zen build asks for no container permission.
  assert.equal(JSON.parse(readDist("zen", "manifest.json")).permissions.includes("contextualIdentities"), false);
});

test("Chrome finds the private-window cookie store from getAllCookieStores", async (t) => {
  const { popup, calls } = await openCookies(t, "chrome", {
    extra: (chrome) => {
      chrome.cookies.getAllCookieStores = async () => [{ id: "0", tabIds: [1, 2] }, { id: "1", tabIds: [7] }];
    },
  });
  assert.equal(calls.getAll[0].storeId, "1");
  assert.equal(popup.document.getElementById("cookieStore").textContent, "Private");
});

test("partitioned cookies keep their partitionKey when edited or deleted", async (t) => {
  const partitioned = {
    name: "chip", value: "1", domain: ".example.com", hostOnly: false, path: "/", secure: true, httpOnly: false,
    sameSite: "no_restriction", session: true, storeId: "0", partitionKey: { topLevelSite: "https://news.example" },
  };
  const { popup, calls } = await openCookies(t, "chrome", { cookies: [partitioned] });
  assert.deepEqual(calls.getAll[0], { url: "https://example.com/page", partitionKey: {} });
  assert.match(popup.document.querySelector(".cookie-name").textContent, /partitioned/);

  // Value-only edit: one set with the same identity, no removal.
  popup.document.querySelector('[data-field="value"][data-i="0"]').value = "2";
  await click(popup, '[data-saveidx="0"]');
  assert.deepEqual(calls.set, [{
    url: "https://example.com/", name: "chip", value: "2", path: "/", secure: true, httpOnly: false,
    storeId: "0", partitionKey: { topLevelSite: "https://news.example" }, sameSite: "no_restriction", domain: ".example.com",
  }]);
  assert.deepEqual(calls.remove, []);

  // Renaming writes the new cookie first, then removes the old one in its partition.
  popup.document.querySelector('[data-field="name"][data-i="0"]').value = "chip2";
  await click(popup, '[data-saveidx="0"]');
  assert.equal(calls.set.at(-1).name, "chip2");
  assert.deepEqual(calls.remove, [{ url: "https://example.com/", name: "chip", storeId: "0", partitionKey: { topLevelSite: "https://news.example" } }]);
});

test("a failed edit never deletes the original cookie", async (t) => {
  const { popup, calls } = await openCookies(t, "chrome", {
    cookies: [{ name: "a", value: "1", domain: "example.com", hostOnly: true, path: "/", secure: true, httpOnly: false, sameSite: "lax", session: true, storeId: "0" }],
    set: () => { throw new Error("Failed to parse or set cookie named \"b\"."); },
  });
  popup.document.querySelector('[data-field="name"][data-i="0"]').value = "b";
  await click(popup, '[data-saveidx="0"]');
  assert.equal(calls.set.length, 1);
  assert.equal("domain" in calls.set[0], false, "host-only cookies stay host-only");
  assert.deepEqual(calls.remove, []);
  assert.match(popup.document.getElementById("cookieStatus").textContent, /Could not save b/);
});

test("Firefox first-party isolation: getAll retries with firstPartyDomain null and edits carry it", async (t) => {
  const isolated = {
    name: "fpi", value: "1", domain: "www.example.com", hostOnly: true, path: "/", secure: true, httpOnly: false,
    sameSite: "lax", session: true, storeId: "firefox-default", firstPartyDomain: "example.com",
  };
  const { popup, calls } = await openCookies(t, "zen", {
    tab: { id: 7, url: "https://www.example.com/", cookieStoreId: "firefox-default" },
    getAll: (details) => {
      if (!("firstPartyDomain" in details)) {
        throw new Error("First-Party Isolation is enabled, but the required 'firstPartyDomain' attribute was not set.");
      }
      return [{ ...isolated }];
    },
  });
  assert.equal(calls.getAll.length, 2);
  assert.equal(calls.getAll[1].firstPartyDomain, null);
  assert.equal(calls.getAll[1].storeId, "firefox-default");
  assert.equal(popup.document.getElementById("cookieCount").textContent, "1");

  await click(popup, "#btnDeleteAll");
  await click(popup, ".confirm-dialog .confirm-danger");
  assert.deepEqual(calls.remove, [{ url: "https://www.example.com/", name: "fpi", storeId: "firefox-default", firstPartyDomain: "example.com" }]);

  // Add Cookie uses the site's first-party domain learned from its cookies.
  await click(popup, "#btnAdd");
  popup.document.getElementById("newName").value = "added";
  await click(popup, "#modalSave");
  const added = calls.set.at(-1);
  assert.equal(added.firstPartyDomain, "example.com");
  assert.equal(added.storeId, "firefox-default");
  assert.equal("domain" in added, false, "the page's own host makes a host-only cookie");
});

test("engines that reject partitionKey are queried again without it", async (t) => {
  const { popup, calls } = await openCookies(t, "safari", {
    cookies: [],
    getAll: (details) => {
      if ("partitionKey" in details) throw new TypeError("Unexpected property \"partitionKey\".");
      return [{ name: "a", value: "1", domain: "example.com", hostOnly: true, path: "/", secure: true, httpOnly: false, session: true }];
    },
  });
  assert.equal(calls.getAll.length, 2);
  assert.deepEqual(calls.getAll[1], { url: "https://example.com/page" });
  assert.equal(popup.document.getElementById("cookieCount").textContent, "1");
  // Later loads skip the rejected option.
  await click(popup, "#btnRefresh");
  assert.deepEqual(calls.getAll.at(-1), { url: "https://example.com/page" });
});

for (const target of ["chrome", "safari"]) test(`${target} asks for the optional cookies permission from the nav click`, async (t) => {
  const requests = [];
  const popup = await loadPopup(target, {}, { permissionsAllowed: false });
  t.after(() => popup.window.close());
  popup.chrome.runtime.getManifest = () => JSON.parse(readDist(target, "manifest.json"));
  popup.chrome.permissions.request = async (details) => {
    requests.push(plain(details));
    return false;
  };
  let reads = 0;
  popup.chrome.cookies.getAll = async () => { reads += 1; return []; };
  await click(popup, '#nav button[data-page="cookies"]');
  assert.deepEqual(requests, [{ permissions: ["cookies"] }]);
  assert.equal(reads, 0);
  assert.match(popup.document.getElementById("cookieList").textContent, /Allow cookie access/);
});

test("Zen only checks the required cookies permission, never requests it", async (t) => {
  for (const target of ["zen"]) {
    const popup = await loadPopup(target);
    t.after(() => popup.window.close());
    popup.chrome.runtime.getManifest = () => JSON.parse(readDist(target, "manifest.json"));
    let requested = 0;
    popup.chrome.permissions.request = async () => {
      requested += 1;
      throw new Error("Cannot request permission cookies since it was not declared in optional_permissions");
    };
    await click(popup, '#nav button[data-page="cookies"]');
    assert.equal(requested, 0, target);
    assert.equal(popup.document.getElementById("cookieDomain").textContent, "example.com", target);
    assert.equal(popup.window.HolsterDiagnostics.snapshot().length, 0, target);
  }
});

test("export and delete-all both ask first; cancelling does nothing", async (t) => {
  const { popup, calls } = await openCookies(t, "chrome", {
    cookies: [{ name: "a", value: "1", domain: "example.com", hostOnly: true, path: "/", secure: true, httpOnly: false, session: true, storeId: "0" }],
  });
  let downloads = 0;
  popup.window.URL.createObjectURL = () => "blob:test";
  popup.window.URL.revokeObjectURL = () => {};
  popup.window.HTMLAnchorElement.prototype.click = function () { downloads += 1; };
  await click(popup, "#btnExport");
  assert.match(popup.document.querySelector(".confirm-dialog").textContent, /active sign-in tokens/);
  await click(popup, ".confirm-dialog .btn-cancel");
  assert.equal(downloads, 0);
  await click(popup, "#btnExport");
  await click(popup, ".confirm-dialog .btn-save");
  assert.equal(downloads, 1);

  await click(popup, "#btnDeleteAll");
  await click(popup, ".confirm-dialog .btn-cancel");
  assert.deepEqual(calls.remove, []);
});

test("non-web pages are not queried", async (t) => {
  const { popup, calls } = await openCookies(t, "zen", { tab: { id: 7, url: "about:addons" } });
  assert.equal(calls.getAll.length, 0);
  assert.equal(popup.document.getElementById("cookieDomain").textContent, "No accessible page");
});

test("cookie names and values are rendered as text, never markup", async (t) => {
  const { popup } = await openCookies(t, "chrome", {
    cookies: [{ name: "<img src=x onerror=alert(1)>", value: "\"><b>x</b>", domain: "example.com", hostOnly: true, path: "/", secure: true, httpOnly: false, session: true }],
  });
  assert.equal(popup.document.querySelector("#cookieList img"), null);
  assert.equal(popup.document.querySelector("#cookieList b"), null);
  assert.equal(popup.document.querySelector('[data-field="value"][data-i="0"]').value, "\"><b>x</b>");
});
