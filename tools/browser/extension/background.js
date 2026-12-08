// Trippa-Erweiterung: Klick auf das Symbol liest den Platz im aktiven Tab aus (capture.js)
// und legt ihn im lokalen Eingangskorb von Trippa ab (POST /api/inbox mit Token).
// Die Erweiterung hat nur Zugriff auf den Tab, in dem man klickt (activeTab), und auf Trippa unter localhost.
importScripts("capture.js");

const DEFAULT_URL = "http://localhost:5173";

async function trippaUrl() {
  const { url } = await chrome.storage.sync.get({ url: DEFAULT_URL });
  return String(url || DEFAULT_URL).replace(/\/+$/, "");
}

async function badge(tabId, text, color) {
  await chrome.action.setBadgeBackgroundColor({ tabId, color });
  await chrome.action.setBadgeText({ tabId, text });
  setTimeout(() => chrome.action.setBadgeText({ tabId, text: "" }), 4000);
}

async function call(base, path, init) {
  let r;
  try {
    r = await fetch(base + path, init);
  } catch {
    throw new Error("Trippa nicht erreichbar. Läuft npm run app?");
  }
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && j.error) || `Fehler ${r.status}`);
  return j;
}

async function showInTab(tabId, text, bad) {
  await chrome.scripting.executeScript({
    target: { tabId },
    args: [text, bad],
    func: (t, b) => {
      const d = document.createElement("div");
      d.textContent = t;
      d.setAttribute("style", `position:fixed;z-index:2147483647;right:16px;bottom:16px;max-width:360px;background:${b ? "#a23b3b" : "#1f7a45"};color:#fff;padding:10px 14px;border-radius:8px;font:14px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.3)`);
      document.body.appendChild(d);
      setTimeout(() => d.remove(), b ? 7000 : 3500);
    },
  }).catch(() => {});
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: trippaCapture });
    const c = res && res.result;
    if (!c) throw new Error("Platz konnte nicht gelesen werden.");
    const base = await trippaUrl();
    const { token } = await call(base, "/api/inbox/token");
    await call(base, "/api/inbox", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Trippa-Token": token },
      body: JSON.stringify(c),
    });
    await badge(tab.id, "✓", "#1f7a45");
    await showInTab(tab.id, `An Trippa geschickt: ${c.name}${c.lat == null ? " (ohne Position, bitte in Trippa setzen)" : ""}`, false);
  } catch (e) {
    await badge(tab.id, "!", "#a23b3b");
    await showInTab(tab.id, `Trippa: ${e && e.message ? e.message : e}`, true);
  }
});
