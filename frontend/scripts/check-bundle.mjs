import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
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
const styles = [];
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
  if (entry.name.endsWith(".css")) styles.push(data.toString());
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
// Everything the browser must download before Home renders: the entry and
// every chunk reachable from it through static imports. `import()` is lazy.
const staticImport =
  /(?:^|[;}\s])(?:import|export)\s*(?:[\w*${}\s,]+from\s*)?["']([^"']+)["']/g;
const eager = new Map();
const pending = [join(directory, "main.js")];
while (pending.length) {
  const file = pending.pop();
  if (eager.has(file)) continue;
  const data = readFileSync(file);
  eager.set(file, gzipSync(data).length);
  for (const [, specifier] of data.toString().matchAll(staticImport)) {
    if (!specifier.startsWith(".")) continue;
    pending.push(resolve(dirname(file), specifier));
  }
}
const main = readFileSync(join(directory, "main.js"));
const compressed = eager.get(join(directory, "main.js"));
const eagerTotal = [...eager.values()].reduce((sum, size) => sum + size, 0);
const eagerList = [...eager]
  .map(([file, size]) => `${relative(directory, file)} ${size}`)
  .join(", ");
// The panel also downloads one language before it renders, and only one.
const languages = readdirSync(join(directory, "assets"))
  .filter((name) => /^(en|fr)-[\w-]+\.js$/.test(name))
  .map((name) => join(directory, "assets", name));
assert.equal(languages.length, 2, "Expected one chunk per language");
for (const file of languages)
  assert(
    !eager.has(file),
    `${relative(directory, file)} is in the initial load`,
  );
const language = Math.max(
  ...languages.map((file) => gzipSync(readFileSync(file)).length),
);
const firstRender = eagerTotal + language;
assert(
  firstRender <= 130_000,
  `Initial load exceeds 130 kB gzipped: ${firstRender} bytes with the larger language (${eagerList}, language ${language})`,
);
// A string each editor-only library ships in its JavaScript.
for (const [library, marker] of [
  ["@base-ui/react/drawer", "--drawer-swipe-movement-y"],
  ["cmdk", "cmdk-input"],
  ["@dnd-kit", "DndDescribedBy"],
]) {
  assert(
    scripts.some((script) => script.includes(marker)),
    `No chunk contains the ${library} marker "${marker}"`,
  );
  for (const file of eager.keys())
    assert(
      !readFileSync(file, "utf8").includes(marker),
      `${library} is in the initial load through ${relative(directory, file)}`,
    );
}
const fonts = styles.flatMap((script) =>
  [...script.matchAll(/url\(([^)]+)\)/g)]
    .map((match) => match[1].replaceAll(/["']/g, ""))
    .filter((url) => /\.woff2?$/.test(url)),
);
assert(fonts.length > 0);
assert(fonts.every((url) => url.startsWith("/clacamieu_static/assets/")));
console.log(
  `main.js: ${main.length} bytes, ${compressed} bytes gzipped; initial load: ${eagerTotal} bytes gzipped across ${eager.size} scripts (${eagerList}), ${firstRender} bytes with the larger language (${language}); checked ${scripts.length} scripts`,
);
