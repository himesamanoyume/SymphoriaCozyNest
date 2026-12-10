import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const out = path.join(ROOT, "src", "version.ts");
const content = `// 由 scripts/sync-version.mjs 自动生成，请勿手改\nexport const APP_VERSION = "${pkg.version}";\n`;

let prev = "";
try {
  prev = fs.readFileSync(out, "utf8");
} catch {
  /* ignore */
}
if (prev !== content) {
  fs.writeFileSync(out, content, "utf8");
  console.log(`sync-version: ${pkg.version}`);
} else {
  console.log(`sync-version: ${pkg.version}（无变化）`);
}
