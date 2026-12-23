import { createRequire } from "node:module";
import { rebuild } from "@electron/rebuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electronVersion = require(path.join(root, "node_modules/electron/package.json")).version;

await rebuild({
  buildPath: root,
  electronVersion,
  force: true,
  buildFromSource: true,
  onlyModules: ["@discordjs/opus"]
});
