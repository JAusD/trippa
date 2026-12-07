import { DEFAULT_ROUTE_PREFS, type RoutePrefs, type Stage, type StageRoute, type Trip, type TripBundle, type Vehicle, type VehicleProfile } from "./schema.js";
import { normalizeTrip } from "./store.js";
import { sectionOf } from "./sections.js";

/**
 * Routing für Wohnmobile: echte Straßenrouten unter Beachtung von Höhe, Länge, Breite und Gewicht.
 * Läuft im Browser (App) und in Node (MCP-Server); `fetch` kann für Tests ersetzt werden.
 *
 * Anbieter:
 * - Stadia Maps: gehostetes Valhalla mit Lkw-Profil auf OpenStreetMap-Daten. Ergebnisse dürfen gespeichert werden.
 * - HERE Routing v8: kommerzielle Lkw-Daten. Laut HERE-Bedingungen (Abschnitt 8) nur bis zu 30 Tage
 *   zwischenspeichern, deshalb nie in Firestore oder data/ ablegen.
 * - Google Routes API: nur Pkw (keine Fahrzeugmaße), als Vergleich. Laut Google-Bedingungen (EEA, B.20.2)
 *   dürfen nur Koordinaten bis 30 Tage zwischengespeichert werden; deshalb wie HERE nur im Browser.
 *   Wegbeschreibungen (steps) werden nicht abgefragt.
 */

export const ROUTE_PROVIDERS = ["stadia", "here", "google"] as const;
export type RouteProviderId = (typeof ROUTE_PROVIDERS)[number];

export const PROVIDER_INFO: Record<RouteProviderId, { label: string; storable: boolean }> = {
  stadia: { label: "Stadia (OSM)", storable: true },
  here: { label: "HERE", storable: false },
  google: { label: "Google Pkw", storable: false },
};

/** Anbieter ohne Fahrzeugmaße: rechnen nur eine Variante (Gewicht 0 = „ohne Maße“). */
export const NO_DIMENSIONS: readonly RouteProviderId[] = ["google"];

/** Höchstens so lange darf ein HERE- oder Google-Ergebnis zwischengespeichert werden. */
export const CACHE_DAYS = 30;
/** @deprecated CACHE_DAYS verwenden. */
export const HERE_CACHE_DAYS = CACHE_DAYS;

/** Bis zu diesem Gewicht gilt ein Wohnmobil als leicht (Führerschein B, keine Lkw-Verbote). */
export const LIGHT_LIMIT_T = 3.5;

/**
 * Strafzeit (Sekunden) für Straßen mit „hgv=no“. Das Schild meint in GB und DE meist Fahrzeuge über 7,5 t
 * bzw. Lkw über 3,5 t; ein Verbot für das Wohnmobil ergibt sich daraus nicht sicher. Deshalb nur meiden,
 * nicht sperren. Echte Grenzen (maxheight, maxweight, maxlength) bleiben hart.
 */
export const hgvNoPenalty = (weightT: number) => (weightT <= LIGHT_LIMIT_T ? 0 : 1800);

export interface RoutePoint { lat: number; lon: number; label: string }

export interface RouteVariant { provider: RouteProviderId; weightT: number }

export interface RouteLeg { km: number; minutes: number; /** Maut dieser Teilstrecke in Euro ohne Vignetten (nur HERE). */ tollEur?: number }

/**
 * Maut einer Route (nur HERE, `return=tolls`). Vignetten zählen nicht in `eur`, weil sie einmal je Reise
 * gekauft werden; sie stehen getrennt in `vignettes`. Je Mautstelle zählt der günstigste Tarif.
 */
export interface RouteToll {
  eur: number;
  /** Mautsysteme und Länder (ISO-3), z. B. „ASFINAG“, „AUT“. */
  systems: string[];
  countries: string[];
  vignettes: { name: string; country: string; eur?: number }[];
  /** Mindestens ein Tarif ließ sich nicht in Euro umrechnen; die Summe ist dann zu niedrig. */
  incomplete?: boolean;
}

export interface RouteResult extends RouteVariant {
  /** Linie als [lat, lon]. */
  coords: [number, number][];
  km: number;
  minutes: number;
  /** Teilstrecken zwischen den Routenpunkten (Start → Ziel 1 → … → Nachtplatz). */
  legs: RouteLeg[];
  warnings: string[];
  fingerprint: string;
  computedAt: string;
  /** Maut (nur HERE). */
  toll?: RouteToll;
}

export interface RouteKeys { stadia?: string; here?: string; google?: string }

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<any>; text(): Promise<string> }>;

export const variantKey = (v: RouteVariant) => `${v.provider}-${v.weightT}`;

/** Gewichte, mit denen gerechnet wird: zulässiges Gesamtgewicht und das Gewicht bei wenig Beladung. */
export function routeWeights(v: Vehicle): number[] {
  return [...new Set([v.weightT, v.lightWeightT ?? LIGHT_LIMIT_T])].sort((a, b) => b - a);
}

export function routeVariants(v: Vehicle, providers: readonly RouteProviderId[] = ROUTE_PROVIDERS): RouteVariant[] {
  return providers.flatMap((provider) => (NO_DIMENSIONS.includes(provider) ? [0] : routeWeights(v)).map((weightT) => ({ provider, weightT })));
}

// ---------- Fahrzeugprofile ----------

/** Standardprofil der Reise (auch für alte Reisen mit nur `vehicle`). */
export function defaultVehicle(trip: Trip): VehicleProfile {
  const t = normalizeTrip(trip);
  return t.vehicles.find((v) => v.id === t.defaultVehicleId) ?? t.vehicles[0]!;
}

/** Fahrzeugprofil einer Etappe: eigene Wahl, sonst das Standardprofil der Reise. */
export function stageVehicle(b: TripBundle, st: Pick<Stage, "vehicleId">): VehicleProfile {
  const t = normalizeTrip(b.trip);
  return (st.vehicleId ? t.vehicles.find((v) => v.id === st.vehicleId) : undefined) ?? defaultVehicle(t);
}

/** Routing-Anbieter einer Etappe: die ihres Abschnitts, sonst alle. */
export function stageProviders(b: TripBundle, st: { day?: number; date?: string }): readonly RouteProviderId[] {
  const own = st.day !== undefined ? sectionOf(b.trip, { day: st.day, date: st.date })?.routeProviders : undefined;
  return own?.length ? ROUTE_PROVIDERS.filter((p) => own.includes(p)) : ROUTE_PROVIDERS;
}

/** Varianten (Anbieter × Gewicht) einer Etappe, aus ihrem Fahrzeugprofil und den Anbietern ihres Abschnitts. */
export function stageVariants(b: TripBundle, st: Pick<Stage, "vehicleId"> & { day?: number; date?: string }, providers: readonly RouteProviderId[] = stageProviders(b, st)): RouteVariant[] {
  return routeVariants(stageVehicle(b, st), providers);
}

/**
 * Alle Varianten der Reise: Vereinigung über die Profile, die Etappen nutzen (mindestens das Standardprofil).
 * Mit nur einem Profil sind das genau dessen Varianten. `light` = Leichtgewicht mindestens eines Profils (für die Chips; je Etappe entscheidet ihr Profil).
 */
export function tripVariants(b: TripBundle, providers?: readonly RouteProviderId[]): (RouteVariant & { light: boolean })[] {
  // Profil × Anbieter, wie die Etappen sie nutzen (Anbieter je Abschnitt); das Standardprofil immer
  const used = new Map<string, { v: VehicleProfile; p: readonly RouteProviderId[] }>();
  const add = (v: VehicleProfile, p: readonly RouteProviderId[]) => used.set(`${v.id}|${p.join(",")}`, { v, p });
  add(defaultVehicle(b.trip), providers ?? (b.stages[0] ? stageProviders(b, b.stages[0]) : ROUTE_PROVIDERS));
  for (const st of b.stages) add(stageVehicle(b, st), providers ?? stageProviders(b, st));
  const seen = new Map<string, RouteVariant & { light: boolean }>();
  for (const { v, p } of used.values()) for (const rv of routeVariants(v, p)) {
    const k = variantKey(rv);
    const light = rv.weightT > 0 && rv.weightT < v.weightT;
    seen.set(k, { ...rv, light: light || !!seen.get(k)?.light });
  }
  const order = (p: RouteProviderId) => ROUTE_PROVIDERS.indexOf(p);
  return [...seen.values()].sort((a, c) => order(a.provider) - order(c.provider) || c.weightT - a.weightT);
}

/** Sind die Routing-Wünsche alle auf Standard? */
export const prefsAreDefault = (p?: Partial<RoutePrefs>) =>
  !p || (Object.keys(DEFAULT_ROUTE_PREFS) as (keyof RoutePrefs)[]).every((k) => (p[k] ?? DEFAULT_ROUTE_PREFS[k]) === DEFAULT_ROUTE_PREFS[k]);

/** Kurzer Text zu den Wünschen, z. B. „Autobahn bevorzugen · Pisten nutzen“. */
export function prefsText(p?: Partial<RoutePrefs>): string {
  const q = { ...DEFAULT_ROUTE_PREFS, ...(p ?? {}) };
  const out: string[] = [];
  if (q.highways !== "normal") out.push(`Autobahn ${q.highways}`);
  if (q.unpaved === "meiden") out.push("unbefestigte Wege meiden");
  if (q.unpaved === "nutzen") out.push("auch Pisten/Offroad");
  if (q.avoidTolls) out.push("Maut meiden");
  if (q.avoidFerries) out.push("Fähren meiden");
  return out.join(" · ");
}

/**
 * Punkte einer Etappe: Start ist der Nachtplatz des Vortags (sonst der erste Wegpunkt), dann die
 * eingeplanten Sehenswürdigkeiten in ihrer Reihenfolge, Ziel ist der eigene Nachtplatz (sonst der letzte Wegpunkt).
 * Die gezeichneten Wegpunkte selbst sind nur grobe Skizzen und werden nicht angefahren.
 */
export function routePoints(b: TripBundle, st: Stage): RoutePoint[] {
  const stay = (id?: string) => b.stays.find((s) => s.id === id);
  // im Ausschnitt eines Abschnitts fehlt die Etappe davor in `stages`; dann gilt `before`
  const prev = [...b.stages, ...(b.before ? [b.before] : [])].filter((s) => s.day < st.day).sort((a, c) => c.day - a.day)[0];
  const out: RoutePoint[] = [];
  const startStay = stay(prev?.stayId);
  const first = st.waypoints[0], last = st.waypoints.at(-1);
  if (startStay) out.push({ lat: startStay.lat, lon: startStay.lon, label: startStay.name });
  else if (first) out.push({ lat: first[0], lon: first[1], label: "Start" });
  for (const id of st.poiIds) {
    const p = b.pois.find((x) => x.id === id);
    if (p) out.push({ lat: p.lat, lon: p.lon, label: p.name });
  }
  const end = stay(st.stayId);
  if (end) out.push({ lat: end.lat, lon: end.lon, label: end.name });
  else if (last && st.waypoints.length > 1) out.push({ lat: last[0], lon: last[1], label: "Ziel" });
  // gleiche Punkte direkt hintereinander zusammenfassen
  return out.filter((p, i) => i === 0 || Math.abs(p.lat - out[i - 1]!.lat) > 1e-5 || Math.abs(p.lon - out[i - 1]!.lon) > 1e-5);
}

/** Fahrzeug fürs Routing: Maße, optional mit Routing-Wünschen (Profil). */
export type RouteVehicle = Vehicle & { prefs?: Partial<RoutePrefs> };

/**
 * Fingerabdruck aus Punkten, Fahrzeugmaßen, Gewicht und Routing-Wünschen (FNV-1a, hex).
 * Wünsche zählen nur, wenn sie vom Standard abweichen; so bleiben Routen von vor den Profilen aktuell.
 */
export function routeFingerprint(points: RoutePoint[], v: RouteVehicle, weightT: number): string {
  const dims = vehicleDims(v);
  const parts: unknown[] = [points.map((p) => [p.lat.toFixed(5), p.lon.toFixed(5)]), dims.heightM, dims.lengthM, dims.widthM ?? 0, weightT];
  if (!prefsAreDefault(v.prefs)) { const q = { ...DEFAULT_ROUTE_PREFS, ...v.prefs }; parts.push([q.highways, q.unpaved, q.avoidTolls, q.avoidFerries]); }
  const s = JSON.stringify(parts);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/** Maße für das Routing; mit Fahrradträger zählt die längere Länge. */
export function vehicleDims(v: Vehicle) {
  return { heightM: v.heightM, lengthM: Math.max(v.lengthM, v.lengthWithRackM ?? 0), widthM: v.widthM };
}

/** Ist eine gespeicherte oder zwischengespeicherte Route noch aktuell? */
export function isStale(b: TripBundle, st: Stage, r: { fingerprint: string; weightT: number }): boolean {
  return routeFingerprint(routePoints(b, st), stageVehicle(b, st), r.weightT) !== r.fingerprint;
}

/** Berechnet eine Route. Wirft mit einer deutschen Fehlermeldung, wenn der Anbieter keine Route liefert. */
export async function computeRoute(o: {
  provider: RouteProviderId; points: RoutePoint[]; vehicle: RouteVehicle; weightT: number; keys: RouteKeys; fetch?: Fetch; now?: () => Date;
}): Promise<RouteResult> {
  if (o.points.length < 2) throw new Error("Für eine Route braucht die Etappe mindestens Start und Ziel (Nachtplätze oder Wegpunkte).");
  const f: Fetch = o.fetch ?? ((u, i) => fetch(u, i));
  const r = o.provider === "stadia" ? await stadia(o.points, o.vehicle, o.weightT, o.keys.stadia, f)
    : o.provider === "here" ? await here(o.points, o.vehicle, o.weightT, o.keys.here, f)
    : await google(o.points, o.vehicle, o.keys.google, f);
  return {
    provider: o.provider, weightT: o.weightT, ...r,
    km: Math.round(r.km * 10) / 10, minutes: Math.round(r.minutes),
    legs: r.legs.map((l) => ({ km: Math.round(l.km * 10) / 10, minutes: Math.round(l.minutes), ...(l.tollEur !== undefined ? { tollEur: Math.round(l.tollEur * 100) / 100 } : {}) })),
    fingerprint: routeFingerprint(o.points, o.vehicle, o.weightT),
    computedAt: (o.now?.() ?? new Date()).toISOString(),
  };
}

type Raw = { coords: [number, number][]; km: number; minutes: number; warnings: string[]; legs: RouteLeg[]; toll?: RouteToll };

async function stadia(points: RoutePoint[], v: RouteVehicle, weightT: number, key: string | undefined, f: Fetch): Promise<Raw> {
  const d = vehicleDims(v);
  const body = {
    locations: points.map((p) => ({ lat: p.lat, lon: p.lon, type: "break" })),
    costing: "truck",
    costing_options: {
      truck: {
        height: d.heightM, length: d.lengthM, weight: weightT, ...(d.widthM ? { width: d.widthM } : {}),
        hgv_no_access_penalty: hgvNoPenalty(weightT),
        ...valhallaPrefs(v.prefs),
      },
    },
    units: "kilometers",
    directions_type: "none",
    language: "de-DE",
  };
  const url = `https://api.stadiamaps.com/route/v1${key ? `?api_key=${encodeURIComponent(key)}` : ""}`;
  const res = await f(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Stadia Maps: ${res.status} ${await errText(res)}`);
  const j = await res.json();
  const trip = j.trip;
  if (!trip?.legs?.length) throw new Error(`Stadia Maps: keine Route gefunden${j.error ? ` (${j.error})` : ""}.`);
  const coords: [number, number][] = [];
  const legs: RouteLeg[] = [];
  for (const leg of trip.legs) {
    const c = decodePolyline(leg.shape, 6);
    coords.push(...(coords.length ? c.slice(1) : c));
    legs.push({ km: leg.summary?.length ?? 0, minutes: (leg.summary?.time ?? 0) / 60 });
  }
  const warnings = (trip.warnings ?? j.warnings ?? []).map((w: { text?: string; description?: string }) => w.text ?? w.description ?? String(w));
  return { coords, km: trip.summary.length, minutes: trip.summary.time / 60, warnings, legs };
}

async function here(points: RoutePoint[], v: RouteVehicle, weightT: number, key: string | undefined, f: Fetch): Promise<Raw> {
  if (!key) throw new Error("HERE: kein API-Schlüssel hinterlegt (App: VITE_HERE_KEY, MCP: TRIPPA_HERE_KEY).");
  const d = vehicleDims(v);
  const ll = (p: RoutePoint) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
  const q = new URLSearchParams();
  // Bis 3,5 t rechtlich wie ein Pkw: Auto-Profil, aber mit Maßen (Höhen- und Gewichtsgrenzen gelten weiter).
  q.set("transportMode", weightT <= LIGHT_LIMIT_T ? "car" : "truck");
  q.set("origin", ll(points[0]!));
  q.set("destination", ll(points.at(-1)!));
  for (const p of points.slice(1, -1)) q.append("via", ll(p));
  q.set("return", "polyline,summary,tolls");
  q.set("currency", "EUR");
  q.set("lang", "de-DE");
  q.set("vehicle[height]", String(Math.round(d.heightM * 100)));
  q.set("vehicle[length]", String(Math.round(d.lengthM * 100)));
  if (d.widthM) q.set("vehicle[width]", String(Math.round(d.widthM * 100)));
  q.set("vehicle[grossWeight]", String(Math.round(weightT * 1000)));
  const avoid = hereAvoid(v.prefs);
  if (avoid.length) q.set("avoid[features]", avoid.join(","));
  q.set("apiKey", key);
  const res = await f(`https://router.hereapi.com/v8/routes?${q.toString()}`);
  if (!res.ok) throw new Error(`HERE: ${res.status} ${await errText(res)}`);
  const j = await res.json();
  const route = j.routes?.[0];
  if (!route) {
    const why = (j.notices ?? []).map((n: { title?: string }) => n.title).filter(Boolean).join("; ");
    throw new Error(`HERE: keine Route gefunden${why ? ` (${why})` : ""}.`);
  }
  const coords: [number, number][] = [];
  let m = 0, s = 0;
  const warnings: string[] = [];
  const legs: RouteLeg[] = [];
  const toll: RouteToll = { eur: 0, systems: [], countries: [], vignettes: [] };
  for (const sec of route.sections ?? []) {
    const c = decodeFlexiblePolyline(sec.polyline);
    coords.push(...(coords.length ? c.slice(1) : c));
    m += sec.summary?.length ?? 0;
    s += sec.summary?.duration ?? 0;
    const secToll = hereTolls(sec.tolls ?? [], toll);
    legs.push({ km: (sec.summary?.length ?? 0) / 1000, minutes: (sec.summary?.duration ?? 0) / 60, tollEur: secToll });
    for (const n of sec.notices ?? []) if (n.title) warnings.push(n.title);
  }
  for (const n of j.notices ?? []) if (n.code === "currencyUnsupported") toll.incomplete = true;
  toll.eur = Math.round(toll.eur * 100) / 100;
  return { coords, km: m / 1000, minutes: s / 60, warnings: [...new Set(warnings)], legs, toll };
}

type HerePrice = { type?: string; currency?: string; value?: number; minimum?: number };
type HereToll = { countryCode?: string; tollSystem?: string; fares?: { name?: string; price?: HerePrice; convertedPrice?: HerePrice }[] };

/** Euro-Betrag eines Tarifs (umgerechneter Preis bevorzugt; bei Preisspannen der kleinste Wert). */
function fareEur(f: { price?: HerePrice; convertedPrice?: HerePrice }): number | undefined {
  for (const p of [f.convertedPrice, f.price]) {
    if (p?.currency !== "EUR") continue;
    const v = p.value ?? p.minimum;
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return undefined;
}

/**
 * Wertet die Mautstellen eines HERE-Abschnitts aus und ergänzt `acc` (Systeme, Länder, Vignetten).
 * Liefert die Maut des Abschnitts in Euro ohne Vignetten.
 */
export function hereTolls(tolls: HereToll[], acc: RouteToll): number {
  let sum = 0;
  for (const t of tolls) {
    const system = t.tollSystem ?? t.fares?.[0]?.name ?? "Maut";
    const country = t.countryCode ?? "";
    if (country && !acc.countries.includes(country)) acc.countries.push(country);
    const prices = (t.fares ?? []).map(fareEur).filter((x): x is number => x !== undefined);
    if ((t.fares ?? []).length && !prices.length) acc.incomplete = true;
    const cheapest = prices.length ? Math.min(...prices) : undefined;
    if (/vignet/i.test(system) || (t.fares ?? []).some((f) => /vignet/i.test(f.name ?? ""))) {
      if (!acc.vignettes.some((x) => x.name === system)) acc.vignettes.push({ name: system, country, ...(cheapest !== undefined ? { eur: cheapest } : {}) });
      continue;
    }
    if (!acc.systems.includes(system)) acc.systems.push(system);
    if (cheapest !== undefined) { sum += cheapest; acc.eur += cheapest; }
  }
  return Math.round(sum * 100) / 100;
}

/** Summe der Maut mehrerer Routen; Vignetten je Name nur einmal. */
export function sumTolls(list: (RouteToll | undefined)[]): RouteToll | undefined {
  const have = list.filter((x): x is RouteToll => !!x);
  if (!have.length) return undefined;
  const out: RouteToll = { eur: 0, systems: [], countries: [], vignettes: [] };
  for (const t of have) {
    out.eur += t.eur;
    for (const x of t.systems) if (!out.systems.includes(x)) out.systems.push(x);
    for (const x of t.countries) if (!out.countries.includes(x)) out.countries.push(x);
    for (const v of t.vignettes) if (!out.vignettes.some((y) => y.name === v.name)) out.vignettes.push(v);
    if (t.incomplete) out.incomplete = true;
  }
  out.eur = Math.round(out.eur * 100) / 100;
  return out;
}

export const fmtEur = (n: number) => n.toLocaleString("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });

/** Google Routes API: Pkw-Route ohne Fahrzeugmaße (nur zum Vergleich). */
async function google(points: RoutePoint[], v: RouteVehicle, key: string | undefined, f: Fetch): Promise<Raw> {
  if (!key) throw new Error("Google: kein API-Schlüssel hinterlegt (App: VITE_GOOGLE_MAPS_KEY mit freigeschalteter Routes API, MCP: TRIPPA_GOOGLE_KEY).");
  const ll = (p: RoutePoint) => ({ location: { latLng: { latitude: p.lat, longitude: p.lon } } });
  const body = {
    origin: ll(points[0]!), destination: ll(points.at(-1)!), intermediates: points.slice(1, -1).map(ll),
    travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE", languageCode: "de-DE", units: "METRIC",
    ...(googleModifiers(v.prefs) ? { routeModifiers: googleModifiers(v.prefs) } : {}),
  };
  const res = await f("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json", "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.legs.distanceMeters,routes.legs.duration,routes.warnings",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Google: ${res.status} ${await errText(res)}`);
  const j = await res.json();
  const route = j.routes?.[0];
  if (!route) throw new Error("Google: keine Route gefunden.");
  const sec = (d?: string) => Number(String(d ?? "0s").replace(/s$/, "")) || 0;
  return {
    coords: decodePolyline(route.polyline?.encodedPolyline ?? "", 5),
    km: (route.distanceMeters ?? 0) / 1000, minutes: sec(route.duration) / 60,
    warnings: route.warnings ?? [],
    legs: (route.legs ?? []).map((l: { distanceMeters?: number; duration?: string }) => ({ km: (l.distanceMeters ?? 0) / 1000, minutes: sec(l.duration) / 60 })),
  };
}

// ---------- Routing-Wünsche je Anbieter ----------

/**
 * Valhalla (Stadia): use_highways/use_tolls/use_ferry 0…1 (0,5 = keine Vorgabe), exclude_unpaved schließt
 * unbefestigte Wege aus, use_tracks erlaubt Feld- und Waldwege. Standardwünsche ergeben keine Optionen.
 */
export function valhallaPrefs(p?: Partial<RoutePrefs>): Record<string, number | boolean> {
  const q = { ...DEFAULT_ROUTE_PREFS, ...(p ?? {}) };
  const o: Record<string, number | boolean> = {};
  if (q.highways === "bevorzugen") o.use_highways = 1;
  if (q.highways === "meiden") o.use_highways = 0.1;
  if (q.unpaved === "meiden") o.exclude_unpaved = true;
  if (q.unpaved === "nutzen") o.use_tracks = 1;
  if (q.avoidTolls) o.use_tolls = 0;
  if (q.avoidFerries) o.use_ferry = 0;
  return o;
}

/** HERE v8 kennt nur „meiden“ (avoid[features]); „bevorzugen“ und „nutzen“ haben dort keine Entsprechung. */
export function hereAvoid(p?: Partial<RoutePrefs>): string[] {
  const q = { ...DEFAULT_ROUTE_PREFS, ...(p ?? {}) };
  return [
    ...(q.highways === "meiden" ? ["controlledAccessHighway"] : []),
    ...(q.unpaved === "meiden" ? ["dirtRoad"] : []),
    ...(q.avoidTolls ? ["tollRoad"] : []),
    ...(q.avoidFerries ? ["ferry"] : []),
  ];
}

/** Google Routes: routeModifiers zum Meiden. */
export function googleModifiers(p?: Partial<RoutePrefs>): Record<string, boolean> | undefined {
  const q = { ...DEFAULT_ROUTE_PREFS, ...(p ?? {}) };
  const m: Record<string, boolean> = {};
  if (q.highways === "meiden") m.avoidHighways = true;
  if (q.avoidTolls) m.avoidTolls = true;
  if (q.avoidFerries) m.avoidFerries = true;
  return Object.keys(m).length ? m : undefined;
}

async function errText(res: { text(): Promise<string> }): Promise<string> {
  const t = await res.text().catch(() => "");
  try {
    const j = JSON.parse(t);
    return (typeof j.error === "object" ? j.error?.message : j.error) ?? j.title ?? j.message ?? t.slice(0, 200);
  } catch { return t.slice(0, 200); }
}

/** Ergebnis in die speicherbare Form bringen (nur Stadia). */
export function toStageRoute(r: RouteResult): StageRoute {
  if (!PROVIDER_INFO[r.provider].storable) throw new Error(`${PROVIDER_INFO[r.provider].label}-Routen dürfen nicht dauerhaft gespeichert werden.`);
  return {
    provider: "stadia", weightT: r.weightT, polyline: encodePolyline(r.coords, 5), km: r.km, minutes: r.minutes,
    fingerprint: r.fingerprint, computedAt: r.computedAt, warnings: r.warnings, legs: r.legs,
  };
}

export function fromStageRoute(r: StageRoute): RouteResult {
  return { ...r, legs: r.legs ?? [], coords: decodePolyline(r.polyline, 5) };
}

/** Fahrzeit als „h:mm“ wie in den importierten Etappen. */
export const fmtDriveTime = (minutes: number) => `${Math.floor(minutes / 60)}:${String(Math.round(minutes % 60)).padStart(2, "0")}`;

// ---------- Polylines ----------

/** Google-Polyline (auch Valhalla, dort mit Genauigkeit 6) in [lat, lon]. */
export function decodePolyline(s: string, precision = 5): [number, number][] {
  const f = 10 ** precision, out: [number, number][] = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let res = 0, shift = 1, b: number;
    do { b = s.charCodeAt(i++) - 63; res += (b & 0x1f) * shift; shift *= 32; } while (b >= 0x20);
    return res % 2 ? -(res + 1) / 2 : res / 2;
  };
  while (i < s.length) { lat += next(); lon += next(); out.push([lat / f, lon / f]); }
  return out;
}

export function encodePolyline(coords: [number, number][], precision = 5): string {
  const f = 10 ** precision;
  let out = "", pLat = 0, pLon = 0;
  const enc = (v: number) => {
    let n = v < 0 ? -2 * v - 1 : 2 * v;
    while (n >= 0x20) { out += String.fromCharCode((0x20 | (n % 32)) + 63); n = Math.floor(n / 32); }
    out += String.fromCharCode(n + 63);
  };
  for (const [la, lo] of coords) {
    const a = Math.round(la * f), b = Math.round(lo * f);
    enc(a - pLat); enc(b - pLon);
    pLat = a; pLon = b;
  }
  return out;
}

const FLEX = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** HERE Flexible Polyline in [lat, lon] (eine dritte Dimension wird übersprungen). */
export function decodeFlexiblePolyline(s: string): [number, number][] {
  let i = 0;
  const uint = () => {
    let res = 0, shift = 1, v: number;
    do {
      v = FLEX.indexOf(s[i++] ?? "");
      if (v < 0) throw new Error("Ungültige Flexible Polyline");
      res += (v & 0x1f) * shift; shift *= 32;
    } while (v & 0x20);
    return res;
  };
  const sint = () => { const u = uint(); return u % 2 ? -(u + 1) / 2 : u / 2; };
  const version = uint();
  if (version !== 1) throw new Error(`Flexible Polyline: unbekannte Version ${version}`);
  const header = uint();
  const f = 10 ** (header & 15), third = Math.floor(header / 16) & 7;
  const out: [number, number][] = [];
  let lat = 0, lon = 0;
  while (i < s.length) {
    lat += sint(); lon += sint();
    if (third) sint();
    out.push([lat / f, lon / f]);
  }
  return out;
}

// ---------- Abweichungen zwischen leichter und schwerer Variante ----------

export interface DivergentSection {
  /** Abschnitt der leichten Route, den die schwere Route meidet. */
  coords: [number, number][];
  km: number;
}

const toRad = (d: number) => (d * Math.PI) / 180;
function meters(a: [number, number], b: [number, number]): number {
  const x = toRad(b[1] - a[1]) * Math.cos(toRad((a[0] + b[0]) / 2)), y = toRad(b[0] - a[0]);
  return Math.sqrt(x * x + y * y) * 6371000;
}

/**
 * Abschnitte der leichten Route (z. B. 3,5 t), die die schwere Route (z. B. 4,4 t) meidet.
 * Dort liegt meist eine Beschränkung für das höhere Gewicht (oder eine „hgv=no“-Straße, die die
 * schwere Variante nur meidet). Ein Punkt gilt als abweichend, wenn die schwere Route weiter als
 * `thresholdM` entfernt ist; kürzere Abschnitte als `minKm` werden ignoriert.
 */
export function divergentSections(light: [number, number][], heavy: [number, number][], thresholdM = 250, minKm = 0.5): DivergentSection[] {
  if (light.length < 2 || heavy.length < 2) return [];
  // schwere Route verdichten (höchstens 50 m Abstand) und in ein Raster einsortieren
  const cell = 0.01, grid = new Map<string, [number, number][]>();
  const put = (p: [number, number]) => {
    const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(p);
  };
  for (let i = 0; i < heavy.length - 1; i++) {
    const a = heavy[i]!, b = heavy[i + 1]!, n = Math.max(1, Math.ceil(meters(a, b) / 50));
    for (let j = 0; j < n; j++) put([a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n]);
  }
  put(heavy.at(-1)!);
  const near = (p: [number, number]) => {
    const r = Math.floor(p[0] / cell), c = Math.floor(p[1] / cell);
    for (let dr = -1; dr <= 1; dr++) for (let dc = -2; dc <= 2; dc++) {
      for (const q of grid.get(`${r + dr},${c + dc}`) ?? []) if (meters(p, q) <= thresholdM) return true;
    }
    return false;
  };
  const out: DivergentSection[] = [];
  let cur: [number, number][] = [];
  const flush = () => {
    if (cur.length > 1) {
      let km = 0;
      for (let i = 1; i < cur.length; i++) km += meters(cur[i - 1]!, cur[i]!) / 1000;
      if (km >= minKm) out.push({ coords: cur, km: Math.round(km * 10) / 10 });
    }
    cur = [];
  };
  for (let i = 0; i < light.length; i++) {
    const p = light[i]!;
    if (!near(p)) {
      // letzten gemeinsamen Punkt mitnehmen, damit der Abschnitt an der Route anschließt
      if (!cur.length && i > 0) cur.push(light[i - 1]!);
      cur.push(p);
    } else if (cur.length) { cur.push(p); flush(); }
  }
  flush();
  return out;
}
