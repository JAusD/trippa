import type { Advisory } from "./countries.js";

/**
 * Amtliche Reisehinweise abrufen.
 *
 * - Auswärtiges Amt (OpenData): Warnstufen aller Länder in einer Antwort.
 *   Nutzungsbedingungen: Inhalte unverändert übernehmen, Herkunft nennen. Trippa zeigt deshalb
 *   nur den Status und verlinkt den Volltext, statt ihn zu kürzen.
 * - GOV.UK Content API (FCDO): je Land eine Seite, Lizenz Open Government Licence v3.0.
 */
export const AA_URL = "https://www.auswaertiges-amt.de/opendata/travelwarning";
export const FCDO_BASE = "https://www.gov.uk/api/content/foreign-travel-advice";
export const FCDO_WEB = "https://www.gov.uk/foreign-travel-advice";

/** Seitenname der FCDO-Reisehinweise je ISO-Code (nur die Länder, die Trippa kennt). */
export const FCDO_SLUG: Record<string, string> = {
  gb: "", // das eigene Land hat keine Seite
  fr: "france", nl: "netherlands", be: "belgium", de: "germany", dk: "denmark",
  no: "norway", se: "sweden", ie: "ireland", es: "spain", it: "italy", at: "austria",
  ch: "switzerland", pt: "portugal", lu: "luxembourg", pl: "poland", cz: "czechia",
};

type Fetcher = (url: string) => Promise<Response>;

const aaLevel = (e: { warning?: boolean; partialWarning?: boolean; situationWarning?: boolean; situationPartWarning?: boolean }): Advisory["level"] =>
  e.warning ? "warnung" : e.partialWarning ? "teilwarnung" : (e.situationWarning || e.situationPartWarning) ? "situation" : "keine";

/** Antwort des Auswärtigen Amts in Warnstufen je ISO-Code umwandeln. */
export function parseAa(data: unknown, fetchedAt: string): Record<string, Advisory> {
  const out: Record<string, Advisory> = {};
  const root = (data as { response?: Record<string, unknown> })?.response;
  if (!root || typeof root !== "object") return out;
  for (const [key, value] of Object.entries(root)) {
    if (key === "lastModified" || key === "contentList" || !value || typeof value !== "object") continue;
    const e = value as { countryCode?: string; lastModified?: number; warning?: boolean; partialWarning?: boolean; situationWarning?: boolean; situationPartWarning?: boolean };
    if (typeof e.countryCode !== "string" || !/^[A-Za-z]{2}$/.test(e.countryCode)) continue;
    out[e.countryCode.toLowerCase()] = {
      provider: "aa",
      level: aaLevel(e),
      sourceUpdatedAt: typeof e.lastModified === "number" ? new Date(e.lastModified * 1000).toISOString() : undefined,
      fetchedAt,
      url: `https://www.auswaertiges-amt.de/de/service/laender/${key}`,
    };
  }
  return out;
}

/** Eine FCDO-Seite in einen Warnstatus umwandeln. */
export function parseFcdo(data: unknown, slug: string, fetchedAt: string): Advisory | null {
  const d = data as { public_updated_at?: string; details?: { alert_status?: string[]; change_description?: string } } | null;
  if (!d || typeof d !== "object") return null;
  const alerts = d.details?.alert_status ?? [];
  return {
    provider: "fcdo",
    level: alerts.length ? "situation" : "keine",
    sourceUpdatedAt: typeof d.public_updated_at === "string" ? d.public_updated_at : undefined,
    fetchedAt,
    url: `${FCDO_WEB}/${slug}`,
    summary: d.details?.change_description?.trim() || undefined,
  };
}

export interface AdvisoryOptions {
  /** Basis für den AA-Abruf; lokal läuft er über den Entwicklungsserver (CORS). */
  aaUrl?: string;
  fcdoBase?: string;
  fetcher?: Fetcher;
  now?: () => string;
}

/**
 * Holt die Warnstufen für die angegebenen Länder. Fehler je Quelle werden gemeldet,
 * nicht geworfen: ein fehlgeschlagener Abruf darf die App nicht aufhalten.
 */
export async function fetchAdvisories(isoCodes: string[], opts: AdvisoryOptions = {}): Promise<{ byCountry: Record<string, Advisory[]>; errors: string[] }> {
  const f: Fetcher = opts.fetcher ?? ((u) => fetch(u));
  const now = opts.now ?? (() => new Date().toISOString());
  const byCountry: Record<string, Advisory[]> = {};
  const errors: string[] = [];
  const push = (iso: string, a: Advisory) => (byCountry[iso] ??= []).push(a);

  const aa = f(opts.aaUrl ?? AA_URL)
    .then(async (r) => {
      if (!r.ok) throw new Error(`Status ${r.status}`);
      const all = parseAa(await r.json(), now());
      for (const iso of isoCodes) if (all[iso]) push(iso, all[iso]);
    })
    .catch((e) => { errors.push(`Auswärtiges Amt: ${msg(e)}`); });

  const fcdo = isoCodes.map(async (iso) => {
    const slug = FCDO_SLUG[iso];
    if (!slug) return;
    try {
      const r = await f(`${opts.fcdoBase ?? FCDO_BASE}/${slug}`);
      if (!r.ok) throw new Error(`Status ${r.status}`);
      const a = parseFcdo(await r.json(), slug, now());
      if (a) push(iso, a);
    } catch (e) {
      errors.push(`GOV.UK (${slug}): ${msg(e)}`);
    }
  });

  await Promise.all([aa, ...fcdo]);
  return { byCountry, errors };
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
