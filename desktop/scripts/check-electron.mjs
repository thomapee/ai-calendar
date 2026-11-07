// Fails fast when pnpm installed the electron package without downloading its binary.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const exe = path.join(root, "node_modules", "electron", "dist", "electron.exe");

if (!existsSync(exe)) {
  console.error(
    `The Electron binary is missing (${exe}).\n` +
      "pnpm does not always download it. Run: node node_modules/electron/install.js",
  );
  process.exit(1);
}
