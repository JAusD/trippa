import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { extensionCaptureJs, userscriptCode } from "@trippa/shared";

/**
 * Schreibt das Tampermonkey-Script und capture.js der Browser-Erweiterung aus shared/src/site-capture.ts.
 * Aufruf: npm run browser:build (nach Änderungen am Auslesen). Ein Test prüft, dass die Dateien aktuell sind.
 */
export const BROWSER_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "browser");

export function browserFiles(): Record<string, string> {
  return {
    "trippa.user.js": userscriptCode("http://localhost:5173"),
    "extension/capture.js": extensionCaptureJs(),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const [name, text] of Object.entries(browserFiles())) {
    await writeFile(join(BROWSER_DIR, name), text, "utf8");
    console.log(`geschrieben: tools/browser/${name}`);
  }
}
