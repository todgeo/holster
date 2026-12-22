"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "src", "background", "pip-core.js"), "utf8");

function video({ paused = false, area = 10000, pixels = 10000, request } = {}) {
  const width = Math.sqrt(area);
  return {
    isConnected: true,
    ended: false,
    paused,
    videoWidth: Math.sqrt(pixels),
    videoHeight: Math.sqrt(pixels),
    getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: width }),
    requestPictureInPicture: request || (async () => {}),
  };
}

function load(videos, overrides = {}) {
  function HTMLVideoElement() {}
  for (const item of videos) Object.setPrototypeOf(item, HTMLVideoElement.prototype);
  const document = {
    pictureInPictureEnabled: true,
    pictureInPictureElement: null,
    querySelectorAll: () => videos,
    exitPictureInPicture: async () => {},
    ...overrides,
  };
  const context = vm.createContext({ document, HTMLVideoElement, innerWidth: 1000, innerHeight: 800 });
  vm.runInContext(source, context, { filename: "pip-core.js" });
  return context.HolsterPiP.toggleInPage;
}

test("Picture-in-Picture selects the visible playing video", async () => {
  let selected = "";
  const largePaused = video({ paused: true, area: 200000, request: async () => { selected = "paused"; } });
  const playing = video({ paused: false, area: 100000, request: async () => { selected = "playing"; } });
  const result = await load([largePaused, playing])();
  assert.equal(selected, "playing");
  assert.deepEqual({ ...result }, { action: "entered" });
});

test("Picture-in-Picture exits cleanly and reports unavailable pages", async () => {
  const exiting = await load([], { pictureInPictureElement: {}, exitPictureInPicture: async () => {} })();
  assert.deepEqual({ ...exiting }, { action: "exited" });
  const unavailable = await load([], { pictureInPictureEnabled: false })();
  assert.match(unavailable.error, /not available/i);
});

test("Picture-in-Picture explains lost Safari user activation", async () => {
  const failure = new Error("Request requires user activation");
  failure.name = "NotAllowedError";
  const result = await load([video({ request: async () => { throw failure; } })])();
  assert.match(result.error, /click permission/i);
});
