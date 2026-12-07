import { useEffect, useMemo, useState } from "react";
import {
  CACHE_DAYS, PROVIDER_INFO, applyChanges, computeRoute, dropPinchCheck, matchPinchCheck, pinchId, requestPinchCheck, sectionPoints, divergentSections, decodePolyline, encodePolyline, fromStageRoute, isStale,
  routePoints, stageVariants, stageVehicle, storeRoute, tripVariants, variantKey,
  sumTolls, type RouteToll,
  type Change, type OsmFinding, type PinchCheck, type RouteKeys, type RouteResult, type RouteVariant, type Stage, type TripBundle,
} from "@trippa/shared/browser";

/**
 * Routen in der App: Varianten (Anbieter × Gewicht) ein- und ausblenden, berechnen und parallel zeigen.
 * Stadia-Routen werden an der Etappe gespeichert, HERE- und Google-Routen nur hier im Browser (höchstens 30 Tage).
 */

export const ROUTE_KEYS: RouteKeys = {
  stadia: import.meta.env.VITE_STADIA_KEY as string | undefined,
  here: import.meta.env.VITE_HERE_KEY as string | undefined,
  // derselbe Schlüssel wie für die Karte; in der Google Cloud muss zusätzlich die Routes API freigeschaltet sein
  google: import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined,
};
/** Stadia antwortet auf localhost auch ohne Schlüssel; HERE und Google brauchen immer einen. */
export const providerReady = (p: RouteVariant["provider"]) => p === "stadia" || !!ROUTE_KEYS[p];

const COLOR = { stadia: "#c8102e", here: "#2a63a8", google: "#7b3fa0" } as const;
const de = (n: number) => n.toLocaleString("de-DE");

export interface VariantStyle { key: string; label: string; color: string; dashed: boolean; offset: number }

/**
 * Varianten der Reise (über alle genutzten Fahrzeugprofile). Mit einem Profil wie bisher:
 * je Anbieter Gesamtgewicht und Leichtgewicht. Gestrichelt: Leichtgewicht.
 */
export function variantStyles(b: TripBundle): (VariantStyle & RouteVariant)[] {
  const vs = tripVariants(b);
  return vs.map((v, i) => ({
    provider: v.provider, weightT: v.weightT,
    key: variantKey(v), label: v.weightT ? `${PROVIDER_INFO[v.provider].label} ${de(v.weightT)} t` : PROVIDER_INFO[v.provider].label,
    color: COLOR[v.provider], dashed: v.light,
    offset: (i - (vs.length - 1) / 2) * 3, // Linien nebeneinander statt übereinander
  }));
}

/** Schlüssel der Varianten, die zum Fahrzeugprofil einer Etappe gehören. */
const stageKeys = (b: TripBundle, st: Stage) => new Set(stageVariants(b, st).map(variantKey));

export interface RouteLine { day: number; key: string; color: string; dashed: boolean; offset: number; stale: boolean; coords: [number, number][] }
/** Abschnitt einer leichten Route, den die schwere Variante desselben Anbieters meidet. */
export interface DiffSection {
  /** ID des passenden Rechercheauftrags oder die ID, die ein neuer Auftrag bekäme. */
  id: string;
  day: number; provider: RouteVariant["provider"]; color: string; km: number; lightT: number; heavyT: number; coords: [number, number][];
  check?: PinchCheck;
}
/** Eintrag der Engstellen-Liste einer Etappe: ein Abschnitt (mit oder ohne Auftrag) oder ein Auftrag, dessen Route hier nicht geladen ist. */
export interface PinchItem { id: string; day: number; diff?: DiffSection; check?: PinchCheck }

export interface RouteRow { style: VariantStyle & RouteVariant; result?: RouteResult; stale: boolean; stored: boolean }

// ---------- Zwischenspeicher im Browser (HERE, Google) ----------
const CACHE = "trippa.hereRoutes";
type Cached = Omit<RouteResult, "coords"> & { polyline: string };
function loadCache(): Record<string, Cached> {
  try {
    const all = JSON.parse(localStorage.getItem(CACHE) ?? "{}") as Record<string, Cached>;
    const limit = Date.now() - CACHE_DAYS * 864e5;
    const fresh = Object.fromEntries(Object.entries(all).filter(([, v]) => Date.parse(v.computedAt) > limit));
    if (Object.keys(fresh).length !== Object.keys(all).length) localStorage.setItem(CACHE, JSON.stringify(fresh));
    return fresh;
  } catch { return {}; }
}
function saveCache(key: string, r: RouteResult) {
  const all = loadCache();
  const { coords, ...rest } = r;
  all[key] = { ...rest, polyline: encodePolyline(coords, 5) };
  try { localStorage.setItem(CACHE, JSON.stringify(all)); } catch { /* voll: nur im Speicher behalten */ }
}

const memKey = (tripId: string, stageId: string, vk: string) => `${tripId}/${stageId}/${vk}`;

export function useRoutes(bundle: TripBundle | null, onCommit: ((c: Change[]) => Promise<boolean>) | undefined, by: string) {
  // null = alle Varianten (Standard, bis die Auswahl geändert wird)
  const [shownRaw, setShownRaw] = useState<Set<string> | null>(() => {
    try { const s = localStorage.getItem("trippa.routeVariants"); if (s) return new Set(JSON.parse(s)); } catch { /* */ }
    return null;
  });
  const [sketch, setSketchRaw] = useState(() => localStorage.getItem("trippa.routeSketch") === "an");
  const [showDiffs, setShowDiffsRaw] = useState(() => localStorage.getItem("trippa.routeDiffs") !== "aus");
  const setShowDiffs = (v: boolean) => { setShowDiffsRaw(v); localStorage.setItem("trippa.routeDiffs", v ? "an" : "aus"); };
  // Varianten, die es beim letzten Ändern der Auswahl schon gab; neue (z. B. durch ein weiteres Fahrzeugprofil) sind sichtbar
  const [known, setKnown] = useState<Set<string> | null>(() => {
    try { const s = localStorage.getItem("trippa.routeVariantsKnown"); if (s) return new Set(JSON.parse(s)); } catch { /* */ }
    return null;
  });
  const setShown = (s: Set<string>) => {
    const k = new Set([...(known ?? []), ...styles.map((x) => x.key)]);
    setShownRaw(s); setKnown(k);
    localStorage.setItem("trippa.routeVariants", JSON.stringify([...s]));
    localStorage.setItem("trippa.routeVariantsKnown", JSON.stringify([...k]));
  };
  const setSketch = (v: boolean) => { setSketchRaw(v); localStorage.setItem("trippa.routeSketch", v ? "an" : "aus"); };

  // Ergebnisse dieser Sitzung (beide Anbieter) und HERE aus dem Browser-Zwischenspeicher
  const [mem, setMem] = useState<Map<string, RouteResult>>(new Map());
  useEffect(() => {
    const m = new Map<string, RouteResult>();
    for (const [k, v] of Object.entries(loadCache())) {
      const { polyline, ...rest } = v;
      // Einträge aus älteren Versionen haben noch keine Teilstrecken bzw. Hinweise
      m.set(k, { ...rest, legs: rest.legs ?? [], warnings: rest.warnings ?? [], coords: decodePolyline(polyline, 5) });
    }
    setMem(m);
  }, [bundle?.trip.id]);

  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  // neu berechnen, wenn sich Profile oder die Profilwahl der Etappen ändern
  const styleSig = bundle ? JSON.stringify([bundle.trip.vehicles, bundle.trip.defaultVehicleId, bundle.stages.map((s) => s.vehicleId ?? "")]) : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const styles = useMemo(() => (bundle ? variantStyles(bundle) : []), [styleSig]);
  const shown = useMemo(
    () => new Set(styles.map((s) => s.key).filter((k) => !shownRaw || shownRaw.has(k) || (known !== null && !known.has(k)))),
    [shownRaw, known, styles]);

  function rows(st: Stage): RouteRow[] {
    if (!bundle) return [];
    const keys = stageKeys(bundle, st);
    const heavyT = stageVehicle(bundle, st).weightT;
    // gestrichelt je Etappe: leichter als das Gesamtgewicht ihres Profils
    return styles.filter((s) => keys.has(s.key)).map((s) => ({ ...s, dashed: s.weightT > 0 && s.weightT < heavyT })).map((style) => {
      const r = mem.get(memKey(bundle.trip.id, st.id, style.key));
      const stored = st.routes.find((x) => variantKey(x) === style.key);
      const fromMem = r && !isStale(bundle, st, r) ? r : undefined;
      const result = fromMem ?? (stored ? fromStageRoute(stored) : r);
      return { style, result, stale: !!result && isStale(bundle, st, result), stored: !!stored && !fromMem };
    });
  }

  const lines = useMemo((): RouteLine[] => {
    if (!bundle) return [];
    const out: RouteLine[] = [];
    for (const st of bundle.stages) for (const row of rows(st)) {
      if (!shown.has(row.style.key) || !row.result) continue;
      out.push({ day: st.day, key: row.style.key, color: row.style.color, dashed: row.style.dashed, offset: row.style.offset, stale: row.stale, coords: row.result.coords });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle, mem, shown, styles]);

  /**
   * Engstellen: Abschnitte der leichten Route, die die schwere Route desselben Anbieters meidet.
   * Berechnet für jede Etappe, bei der beide Varianten vorliegen und die leichte sichtbar ist.
   */
  const diffs = useMemo((): DiffSection[] => {
    if (!bundle) return [];
    const out: DiffSection[] = [];
    for (const st of bundle.stages) {
      const rs = rows(st);
      for (const light of rs) {
        const heavy = rs.filter((x) => x.style.provider === light.style.provider && x.style.weightT > light.style.weightT)
          .sort((a, b) => b.style.weightT - a.style.weightT)[0];
        if (!heavy?.result || !light.result) continue;
        for (const d of divergentSections(light.result.coords, heavy.result.coords)) {
          const base = { day: st.day, provider: light.style.provider, color: light.style.color, km: d.km, lightT: light.style.weightT, heavyT: heavy.style.weightT, coords: d.coords };
          const check = matchPinchCheck(st.pinchChecks, base);
          out.push({ ...base, id: check?.id ?? pinchId(base.provider, base.lightT, sectionPoints(d.coords).mid), check });
        }
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle, mem, styles]);
  const shownDiffs = useMemo(
    () => (showDiffs ? diffs.filter((d) => shown.has(styles.find((s) => s.provider === d.provider && s.weightT === d.lightT)?.key ?? "")) : []),
    [diffs, showDiffs, shown, styles]);

  // ---------- Engstellen anklicken und recherchieren ----------
  const [active, setActive] = useState<{ day: number; id: string } | null>(null);
  useEffect(() => setActive(null), [bundle?.trip.id]);

  /** Engstellen einer Etappe: berechnete Abschnitte und Aufträge, deren Route in diesem Browser fehlt. */
  function pinchItems(day: number): PinchItem[] {
    const st = bundle?.stages.find((s) => s.day === day);
    if (!st) return [];
    const ds = diffs.filter((d) => d.day === day);
    const items: PinchItem[] = ds.map((d) => ({ id: d.id, day, diff: d, check: d.check }));
    for (const c of st.pinchChecks) if (!ds.some((d) => d.check?.id === c.id)) items.push({ id: c.id, day, check: c });
    return items;
  }
  const activeItem = active ? pinchItems(active.day).find((x) => x.id === active.id) : undefined;

  async function commitOne(c: Change): Promise<boolean> {
    return onCommit ? onCommit([c]) : false;
  }
  /** Rechercheauftrag anlegen oder erneuern. */
  async function requestCheck(d: DiffSection, extra: { roads?: string[]; osm?: OsmFinding[]; note?: string }): Promise<boolean> {
    if (!bundle) return false;
    const ch = requestPinchCheck(bundle, d.day, { provider: d.provider, lightT: d.lightT, heavyT: d.heavyT, km: d.km, coords: d.coords, ...extra }, by);
    const ok = await commitOne(ch);
    if (ok && ch.op === "put") setActive({ day: d.day, id: (ch.item as Stage).pinchChecks.find((c) => matchPinchCheck([c], d))?.id ?? d.id });
    return ok;
  }
  async function dropCheck(day: number, id: string): Promise<boolean> {
    if (!bundle) return false;
    return commitOne(dropPinchCheck(bundle, day, id, by));
  }

  /** Summe je Variante über alle Etappen mit aktueller Route (für die Reiseübersicht). */
  const totals = useMemo(() => {
    if (!bundle) return [];
    return styles.map((style) => {
      let km = 0, minutes = 0, n = 0, of = 0;
      const tolls: (RouteToll | undefined)[] = [];
      for (const st of bundle.stages) {
        if (!stageKeys(bundle, st).has(style.key)) continue;
        of++;
        const row = rows(st).find((x) => x.style.key === style.key);
        if (row?.result && !row.stale) { km += row.result.km; minutes += row.result.minutes; n++; tolls.push(row.result.toll); }
      }
      // Maut nur, wenn jede berechnete Etappe dieser Variante eine Mautangabe hat (sonst wäre die Summe zu niedrig)
      const toll = tolls.length && tolls.every(Boolean) ? sumTolls(tolls) : undefined;
      return { style, km, minutes, n, of, toll };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle, mem, styles]);

  /** Tage, deren Skizze gezeigt wird: immer, wenn gewünscht, sonst nur ohne berechnete Route. */
  const sketchDays = useMemo(() => {
    if (!bundle) return new Set<number>();
    const withRoute = new Set(lines.map((l) => l.day));
    return new Set(bundle.stages.filter((s) => sketch || !withRoute.has(s.day)).map((s) => s.day));
  }, [bundle, lines, sketch]);

  async function compute(stages: Stage[]) {
    if (!bundle || progress) return;
    const all = styles.filter((s) => shown.has(s.key) && providerReady(s.provider));
    if (!all.length) { setErrors(["Keine Variante ausgewählt, die berechnet werden kann."]); return; }
    const forStage = (st: Stage) => { const keys = stageKeys(bundle, st); return all.filter((s) => keys.has(s.key)); };
    const total = stages.reduce((n, st) => n + forStage(st).length, 0);
    if (!total) { setErrors(["Keine der ausgewählten Varianten passt zum Fahrzeug dieser Etappe."]); return; }
    let done = 0, b = bundle;
    const errs: string[] = [];
    setErrors([]);
    setProgress({ done, total });
    for (const st0 of stages) {
      const points = routePoints(b, st0);
      const vehicle = stageVehicle(b, st0);
      let changed = false;
      for (const v of forStage(st0)) {
        try {
          const r = await computeRoute({ provider: v.provider, points, vehicle, weightT: v.weightT, keys: ROUTE_KEYS });
          const k = memKey(b.trip.id, st0.id, v.key);
          setMem((m) => new Map(m).set(k, r));
          if (!PROVIDER_INFO[v.provider].storable) saveCache(k, r);
          if (PROVIDER_INFO[v.provider].storable && onCommit) {
            b = applyChanges(b, [storeRoute(b, st0.day, r, by)]);
            changed = true;
          }
        } catch (e) {
          errs.push(`Tag ${st0.day}, ${v.label}: ${e instanceof Error ? e.message : String(e)}`);
        }
        setProgress({ done: ++done, total });
      }
      if (changed && onCommit) {
        const item = b.stages.find((s) => s.id === st0.id)!;
        if (!(await onCommit([{ op: "put", kind: "stages", item }]))) errs.push(`Tag ${st0.day}: Route konnte nicht gespeichert werden.`);
      }
    }
    setErrors(errs);
    setProgress(null);
  }

  return { active, setActive, activeItem, pinchItems, requestCheck, dropCheck, canCommit: !!onCommit, totals, styles, shown, setShown, sketch, setSketch, showDiffs, setShowDiffs, diffs, shownDiffs, rows, lines, sketchDays, compute, progress, errors, clearErrors: () => setErrors([]) };
}

export type RoutesState = ReturnType<typeof useRoutes>;
