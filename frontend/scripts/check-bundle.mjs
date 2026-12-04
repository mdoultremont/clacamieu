import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { gzipSync } from "node:zlib";

const directory = fileURLToPath(
  new URL("../../custom_components/clacamieu/frontend/dist/", import.meta.url),
);
const envPath =
  process.env.CLACAMIEU_HA_ENV ??
  fileURLToPath(new URL("../../../homeassistant/.env", import.meta.url));
const secrets = [];
if (existsSync(envPath)) {
  const { HA_TOKEN, HA_URL } = parseEnv(readFileSync(envPath, "utf8"));
  assert(
    HA_TOKEN && HA_URL,
    "The local environment must contain both credentials.",
  );
  secrets.push(HA_TOKEN, HA_URL);
}
const scripts = [];
for (const entry of readdirSync(directory, {
  recursive: true,
  withFileTypes: true,
})) {
  if (!entry.isFile()) continue;
  const data = readFileSync(join(entry.parentPath, entry.name));
  assert(
    !secrets.some((value) => data.includes(value)),
    "Development credential in distribution",
  );
  if (entry.name.endsWith(".js")) {
    const script = data.toString();
    for (const marker of [
      "Blocked service call in development",
      "Blocked WebSocket call in development",
      "Blocked WebSocket subscription in development",
      "Unable to initialize the development connection",
    ]) {
      assert(!script.includes(marker), entry.name);
    }
    scripts.push(script);
  }
}
assert(scripts.length > 1, "Expected split route chunks");
const main = readFileSync(join(directory, "main.js"));
const compressed = gzipSync(main).length;
assert(
  compressed <= 160_000,
  `Entry exceeds 160 kB gzipped: ${compressed} bytes`,
);
const fonts = scripts.flatMap((script) =>
  [...script.matchAll(/url\(([^)]+)\)/g)]
    .map((match) => match[1].replaceAll(/["']/g, ""))
    .filter((url) => /\.woff2?$/.test(url)),
);
assert(fonts.length > 0);
assert(fonts.every((url) => url.startsWith("/clacamieu_static/assets/")));
console.log(
  `main.js: ${main.length} bytes, ${compressed} bytes gzipped; checked ${scripts.length} scripts`,
);
