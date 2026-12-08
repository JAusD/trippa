import { useCallback, useEffect, useRef, useState } from "react";
import { CAPTURE_HASH, captureFromHash, type SiteCapture } from "@trippa/shared/browser";

/**
 * Plätze, die aus einem Stellplatz-Portal ankommen (siehe shared/src/site-capture.ts):
 * über den Adress-Anker `#uebernehmen=…` (Lesezeichen, wenn die Seite den direkten Weg verbietet)
 * oder über den lokalen Eingangskorb `/api/inbox` (Lesezeichen, Tampermonkey, Erweiterung).
 */
export interface CaptureItem {
  key: string;
  capture: SiteCapture;
  /** gesetzt, wenn der Platz im Eingangskorb liegt */
  inboxId?: string;
}

const STORE = "trippa.captures";
const POLL_MS = 3000;

function stored(): CaptureItem[] {
  try { return JSON.parse(sessionStorage.getItem(STORE) ?? "[]") as CaptureItem[]; } catch { return []; }
}

export function useCaptures(): { items: CaptureItem[]; error?: string; finish: (i: CaptureItem) => Promise<void>; inboxReady: boolean } {
  const [hashItems, setHashItems] = useState<CaptureItem[]>(stored);
  const [inbox, setInbox] = useState<CaptureItem[]>([]);
  const [inboxReady, setInboxReady] = useState(false);
  const [error, setError] = useState<string>();
  const dropped = useRef(new Set<string>());

  // Adress-Anker lesen, merken (übersteht eine Anmeldung) und aus der Adresse entfernen
  useEffect(() => {
    const read = () => {
      if (!location.hash.startsWith(`#${CAPTURE_HASH}=`)) return;
      try {
        const c = captureFromHash(location.hash);
        if (c) setHashItems((xs) => {
          const next = [...xs.filter((x) => x.capture.url !== c.url), { key: `h-${Date.now()}`, capture: c }];
          sessionStorage.setItem(STORE, JSON.stringify(next));
          return next;
        });
      } catch (e) {
        setError(`Übernommener Platz ist unlesbar: ${e instanceof Error ? e.message : String(e)}`);
      }
      history.replaceState(null, "", location.pathname + location.search);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  // Eingangskorb abfragen (nur der lokale Entwicklungsserver hat ihn; fehlt er, wird nicht weiter gefragt)
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const r = await fetch("/api/inbox", { cache: "no-store" });
        if (r.status === 404 || !(r.headers.get("content-type") ?? "").includes("json")) return; // kein Korb
        if (r.ok) {
          const list = (await r.json()) as { id: string; capture: SiteCapture }[];
          if (!stop) {
            setInboxReady(true);
            setInbox(list.filter((e) => !dropped.current.has(e.id)).map((e) => ({ key: `i-${e.id}`, capture: e.capture, inboxId: e.id })));
          }
        }
      } catch { /* Server kurz weg */ }
      if (!stop) timer = setTimeout(poll, document.hidden ? POLL_MS * 5 : POLL_MS);
    };
    void poll();
    const wake = () => { if (!document.hidden) { clearTimeout(timer); void poll(); } };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => { stop = true; clearTimeout(timer); document.removeEventListener("visibilitychange", wake); window.removeEventListener("focus", wake); };
  }, []);

  /** Platz erledigt (gespeichert oder verworfen). */
  const finish = useCallback(async (i: CaptureItem) => {
    if (i.inboxId) {
      dropped.current.add(i.inboxId);
      setInbox((xs) => xs.filter((x) => x.key !== i.key));
      await fetch(`/api/inbox/${i.inboxId}`, { method: "DELETE" }).catch(() => {});
      return;
    }
    setHashItems((xs) => {
      const next = xs.filter((x) => x.key !== i.key);
      sessionStorage.setItem(STORE, JSON.stringify(next));
      return next;
    });
  }, []);

  return { items: [...hashItems, ...inbox], error, finish, inboxReady };
}

/** Token des Eingangskorbs (für Lesezeichen und Tampermonkey-Script mit eingebautem Token). */
export function useInboxToken(): string | undefined {
  const [t, setT] = useState<string>();
  useEffect(() => {
    fetch("/api/inbox/token").then((r) => (r.ok ? r.json() : null)).then((j) => setT(j?.token)).catch(() => {});
  }, []);
  return t;
}
