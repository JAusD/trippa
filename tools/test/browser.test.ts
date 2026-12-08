import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { BROWSER_DIR, browserFiles } from "../src/build-browser.js";

test("Tampermonkey-Script und Erweiterung sind aus dem aktuellen Auslesecode erzeugt (sonst: npm run browser:build)", async () => {
  for (const [name, text] of Object.entries(browserFiles())) {
    assert.equal(await readFile(join(BROWSER_DIR, name), "utf8"), text, `tools/browser/${name} ist veraltet`);
  }
});

test("Erweiterung: capture.js liefert eine eigenständige Funktion, Manifest ist gültiges JSON", async () => {
  const js = browserFiles()["extension/capture.js"]!;
  const f = new Function(`${js}; return trippaCapture;`)();
  assert.equal(typeof f, "function");
  const m = JSON.parse(await readFile(join(BROWSER_DIR, "extension", "manifest.json"), "utf8"));
  assert.equal(m.manifest_version, 3);
  assert.ok(m.host_permissions.includes("http://localhost:5173/*"));
  new Function(browserFiles()["trippa.user.js"]!.replace(/GM_\w+/g, "(()=>{})")); // Syntax
});
