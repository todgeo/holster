// Popup assembly: src/popup/shell.html + one panel per included feature, in
// feature order (each page carries data-group for the navigation rail), then
// the script tags. Elements carrying
// data-targets="chrome safari …" are kept only for the listed editions; this
// is the only per-edition mechanism for popup markup.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { JSDOM } from "jsdom";
import { FEATURES, POPUP_GROUPS, POPUP_HEAD_SCRIPTS, POPUP_TAIL_SCRIPTS, TARGETS } from "../features.mjs";

export function popupScripts(features) {
  return [
    ...POPUP_HEAD_SCRIPTS,
    ...features.filter((feature) => feature.popup).map((feature) => feature.popup.module),
    ...POPUP_TAIL_SCRIPTS,
  ];
}

export function applyTargets(document, target) {
  for (const element of document.querySelectorAll("[data-targets]")) {
    const targets = element.getAttribute("data-targets").trim().split(/\s+/);
    const unknown = targets.filter((name) => !TARGETS.includes(name));
    if (unknown.length) throw new Error(`Unknown data-targets value: ${unknown.join(", ")}`);
    if (targets.includes(target)) element.removeAttribute("data-targets");
    else element.remove();
  }
}

// Features of one popup group must be adjacent and the groups in POPUP_GROUPS
// order, so the rail can show them as sections without reordering.
export function checkPopupGroups(features) {
  const groups = features.filter((feature) => feature.popup).map((feature) => feature.popup.group);
  const order = Object.keys(POPUP_GROUPS);
  for (let index = 1; index < groups.length; index += 1) {
    if (order.indexOf(groups[index]) < order.indexOf(groups[index - 1])) {
      throw new Error(`Popup group "${groups[index]}" is out of order in the feature table`);
    }
  }
}

export async function assemblePopup({ srcDir, target, features }) {
  checkPopupGroups(features);
  const dom = new JSDOM(await readFile(resolve(srcDir, "popup/shell.html"), "utf8"));
  const { document } = dom.window;
  const pages = document.getElementById("pages");
  if (!pages) throw new Error("popup/shell.html has no #pages container");

  for (const feature of features.filter((item) => item.popup)) {
    const template = document.createElement("template");
    template.innerHTML = await readFile(resolve(srcDir, feature.popup.panel), "utf8");
    const elements = [...template.content.children];
    if (elements.length !== 1 || elements[0].id !== `page-${feature.id}` || !elements[0].classList.contains("page")) {
      throw new Error(`${feature.popup.panel} must contain exactly one <div class="page" id="page-${feature.id}">`);
    }
    elements[0].setAttribute("data-group", feature.popup.group);
    if (POPUP_GROUPS[feature.popup.group]) elements[0].setAttribute("data-group-label", POPUP_GROUPS[feature.popup.group]);
    pages.append("\n", elements[0]);
  }
  pages.append("\n  ");
  applyTargets(document, target);
  // Shell markup tied to one feature (the Welcome rows) stays only where it is included.
  const included = new Set(features.map((feature) => feature.id));
  for (const element of document.querySelectorAll("[data-feature]")) {
    const id = element.getAttribute("data-feature");
    if (!FEATURES.some((feature) => feature.id === id)) throw new Error(`Unknown data-feature value: ${id}`);
    if (!included.has(id)) element.remove();
  }

  for (const src of popupScripts(features)) {
    const script = document.createElement("script");
    script.src = src;
    document.body.append(script, "\n");
  }
  return dom.serialize();
}
