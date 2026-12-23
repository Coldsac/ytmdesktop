import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electronVersion = require(path.join(root, "node_modules/electron/package.json")).version;
const nodePreGyp = require.resolve("@discordjs/node-pre-gyp/bin/node-pre-gyp");
const opusDirectory = path.join(root, "node_modules/@discordjs/opus");

await new Promise((resolve, reject) => {
  const child = spawn(
    process.execPath,
    [
      nodePreGyp,
      "rebuild",
      `--directory=${opusDirectory}`,
      "--runtime=electron",
      `--target=${electronVersion}`,
      "--dist-url=https://electronjs.org/headers",
      "--build-from-source"
    ],
    { cwd: root, stdio: "inherit" }
  );
  child.on("error", reject);
  child.on("exit", code => {
    if (code === 0) resolve();
    else reject(new Error(`native Opus rebuild failed with exit code ${code}`));
  });
});
