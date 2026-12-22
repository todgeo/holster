// Only the checkout root may supply private IDs. It is outside all packaged trees.
import { readFile } from "node:fs/promises";

export function buildIdentity(config) {
  const { zenId, safariId = "org.holsterbrowser.holster" } = config;
  if (zenId !== undefined && (typeof zenId !== "string" ||
      !/^(?:[\w.+-]+@[\w.-]+|\{[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\})$/i.test(zenId))) {
    throw new Error("Invalid local zenId");
  }
  if (typeof safariId !== "string" || !/^[a-z\d-]+(?:\.[a-z\d-]+){2,}$/i.test(safariId)) {
    throw new Error("Invalid local safariId");
  }
  return { zenId, safariId };
}

const config = await readFile(new URL("../../.holster-local.json", import.meta.url), "utf8")
  .catch(error => {
    if (error.code === "ENOENT") return "{}";
    throw error;
  });
export const { zenId, safariId } = buildIdentity(JSON.parse(config));
