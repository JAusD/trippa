import { useEffect, useState } from "react";
import {
  GOOGLE_PARKING_PRICE, PARKING_FIT_LABEL, PARKING_RADIUS_M, PARKING_RADIUS_WIDE_M, PARKING_SOURCE_LABEL, defaultVehicle, fmtDistance,
  parkingSourceFor, searchParking, stageVehicle,
  type ParkingProvider, type ParkingResult, ParkingSource, type ParkingSpot, type Poi, type TripBundle,
} from "@trippa/shared/browser";
import { poiDay } from "./model";

/**
 * Ergebnisse dieser Sitzung je Ziel, Umkreis, Fahrzeug und Quelle (je Ziel nur eine Abfrage). Nur im Speicher:
 * Google erlaubt kein dauerhaftes Speichern der Places-Inhalte.
 */
const cache = new Map<string, ParkingResult>();

const googleKey = import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined;

/** Google-Abfragen dieses Monats in diesem Browser (nur die Zahl, für die Kostenanzeige). */
const monthKey = () => `trippa.googleParking.${new Date().toISOString().slice(0, 7)}`;
export const googleParkingCount = () => Number(localStorage.getItem(monthKey()) ?? 0) || 0;
const countGoogle = () => localStorage.setItem(monthKey(), String(googleParkingCount() + 1));

export interface ParkingState {
  poiId: string;
  /** Parkplätze anzeigen und beim Öffnen eines Ziels laden (gespeichert im Browser). */
  on: boolean;
  setOn: (on: boolean) => void;
  loading: boolean;
  spots?: ParkingSpot[];
  /** Woher die angezeigten Treffer stammen und warum ggf. Google einsprang. */
  source?: ParkingProvider;
  fallback?: string;
  /** Gewählte Quelle (Abschnitt oder Reise) und ob Google nutzbar ist. */
  setting: ParkingSource;
  /** Quelle der laufenden Suche (Einstellung oder einmalige Wahl). */
  asked: ParkingSource;
  googleReady: boolean;
  /** Dieses Ziel einmalig über die andere Quelle suchen. */
  searchWith: (src: ParkingProvider) => void;
  googleCount: number;
  error?: string;
  radiusM: number;
  vehicleName: string;
  widen: () => void;
  retry: () => void;
  /** Hervorgehobener Parkplatz (Klick in der Liste oder auf der Karte). */
  active: string | null;
  setActive: (id: string | null) => void;
  /** Ausschnitt auf Ziel und Parkplätze setzen (Zähler, damit derselbe Klick erneut wirkt). */
  fitTick: number;
  fit: () => void;
}

/**
 * Lädt die Parkplätze des gewählten Ziels bei Bedarf, für das Fahrzeug seiner Etappe. Quelle laut Abschnitt bzw.
 * Reise (parkingSourceFor): OpenStreetMap über Overpass, bei Ausfall oder auf Wunsch Google Places.
 */
export function useParking(bundle: TripBundle | null, poi: Poi | undefined): ParkingState | undefined {
  const [on, setOnRaw] = useState(() => localStorage.getItem("trippa.parking") !== "aus");
  const setOn = (x: boolean) => { setOnRaw(x); localStorage.setItem("trippa.parking", x ? "an" : "aus"); };
  const [radiusM, setRadius] = useState(PARKING_RADIUS_M);
  const [spots, setSpots] = useState<ParkingSpot[]>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [active, setActive] = useState<string | null>(null);
  const [fitTick, setFitTick] = useState(0);
  const [result, setResult] = useState<ParkingResult>();
  const [override, setOverride] = useState<ParkingProvider | null>(null);
  const [googleCount, setGoogleCount] = useState(googleParkingCount);

  const day = bundle && poi ? poiDay(bundle, poi) : undefined;
  const st = day !== undefined ? bundle?.stages.find((s) => s.day === day) : undefined;
  const vehicle = bundle ? (st ? stageVehicle(bundle, st) : defaultVehicle(bundle.trip)) : undefined;
  const vKey = vehicle ? `${vehicle.heightM}|${Math.max(vehicle.lengthM, vehicle.lengthWithRackM ?? 0)}` : "";
  const setting: ParkingSource = bundle ? parkingSourceFor(bundle.trip, st ?? (day !== undefined ? { day } : undefined)) : "auto";
  const source: ParkingSource = override ?? setting;

  // neues Ziel: Umkreis und einmalige Quellenwahl zurücksetzen
  useEffect(() => { setRadius(PARKING_RADIUS_M); setActive(null); setOverride(null); }, [poi?.id]);

  useEffect(() => {
    setError(undefined);
    if (!poi || !vehicle || !on) { setSpots(undefined); setResult(undefined); setLoading(false); return; }
    const key = `${poi.lat.toFixed(5)},${poi.lon.toFixed(5)}|${radiusM}|${vKey}|${source}`;
    const hit = cache.get(key);
    if (hit) { setSpots(hit.spots); setResult(hit); setLoading(false); return; }
    setSpots(undefined); setResult(undefined); setLoading(true);
    const ctl = new AbortController();
    searchParking({ lat: poi.lat, lon: poi.lon, vehicle, radiusM, source, googleKey, signal: ctl.signal })
      .then((res) => {
        if (res.source === "google") { countGoogle(); setGoogleCount(googleParkingCount()); }
        cache.set(key, res); setSpots(res.spots); setResult(res);
      })
      .catch((e) => { if (!ctl.signal.aborted) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!ctl.signal.aborted) setLoading(false); });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poi?.id, poi?.lat, poi?.lon, radiusM, vKey, on, attempt, source]);

  if (!poi || !vehicle) return undefined;
  return {
    poiId: poi.id, on, setOn, loading, spots, error, radiusM, vehicleName: vehicle.name,
    source: result?.source, fallback: result?.fallback, setting, asked: source, googleReady: !!googleKey, googleCount,
    searchWith: (src) => setOverride(src),
    widen: () => setRadius(PARKING_RADIUS_WIDE_M), retry: () => setAttempt((a) => a + 1),
    active, setActive, fitTick, fit: () => setFitTick((t) => t + 1),
  };
}

/** Höchstens so viele passende Parkplätze in der Liste; die übrigen hinter „weitere“. */
const SHOW = 6;

function SpotRow({ s, p }: { s: ParkingSpot; p: ParkingState }) {
  const facts = [s.fee === true ? "kostenpflichtig" : s.fee === false ? "kostenlos" : "", s.capacity ? (s.capacity === 1 ? "1 Stellplatz" : `${s.capacity} Stellplätze`) : "", ...s.notes].filter(Boolean);
  return (
    <li className={`park-row fit-${s.fit}${p.active === s.id ? " act" : ""}`}
      onClick={() => { p.setActive(s.id); p.fit(); }} title={`Klicken: auf der Karte zeigen${s.hours ? `\nÖffnungszeiten:\n${s.hours.join("\n")}` : ""}`}>
      <span className={`park-p fit-${s.fit}`}>P</span>
      <span className="park-main">
        <b>{s.name ?? (s.fit === "wohnmobil" ? PARKING_FIT_LABEL.wohnmobil : "Parkplatz")}</b> <span className="park-dist">{fmtDistance(s.distanceM)}</span>
        {(s.fit === "nein" || (s.name && s.fit === "wohnmobil")) && <span className="park-fit"> · {PARKING_FIT_LABEL[s.fit]}</span>}
        {facts.length > 0 && <span className="park-facts">{facts.join(" · ")}</span>}
      </span>
      <a href={s.link} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title={s.source === "google" ? "In Google Maps öffnen" : "In OpenStreetMap öffnen"}>{s.source === "google" ? "Google" : "OSM"}</a>
    </li>
  );
}

const usd = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " US-$";

/** Kosten einer Google-Abfrage und Stand dieses Monats, kurz. */
export function googleCostText(count: number): string {
  const { usd: one, freePerMonth } = GOOGLE_PARKING_PRICE;
  return `Google-Abfrage ca. ${usd(one)}, die ersten ${freePerMonth.toLocaleString("de-DE")} im Monat frei; diesen Monat ${count} in diesem Browser`;
}

/** Abschnitt „Parkplätze in der Nähe“ in der Ortskarte einer Sehenswürdigkeit. */
export function ParkingBlock({ p }: { p: ParkingState }) {
  const head = (
    <div className="park-head">
      <span className="pinch-label park-label">Parkplätze in der Nähe</span>
      <label className="park-toggle" title="Parkplätze beim Öffnen eines Ziels laden und auf der Karte zeigen">
        <input type="checkbox" checked={p.on} onChange={(e) => p.setOn(e.target.checked)} /> zeigen
      </label>
    </div>
  );
  if (!p.on) return <div className="park-block">{head}</div>;
  const fits = p.spots?.filter((s) => s.fit !== "nein") ?? [];
  const bad = p.spots?.filter((s) => s.fit === "nein") ?? [];
  const km = fmtDistance(p.radiusM);
  const fromName = p.source === "google" ? "Google" : "OpenStreetMap";
  const searching = p.setting === "google" ? "über Google" : p.setting === "osm" || !p.googleReady ? "in OpenStreetMap" : "in OpenStreetMap (bei Ausfall Google)";
  // Google als zweite Meinung: bei Fehler oder leerer Liste aus OSM
  const askGoogle = p.googleReady && p.asked !== "google" && p.source !== "google" && !p.loading && (!!p.error || !!p.spots);
  const googleBtn = askGoogle && (
    <button className="btn small ghost" onClick={() => p.searchWith("google")} title={googleCostText(p.googleCount)}>
      Bei Google suchen (ca. {usd(GOOGLE_PARKING_PRICE.usd)})
    </button>
  );
  const osmBtn = p.source === "google" && !p.loading &&
    <button className="btn small ghost" onClick={() => p.searchWith("osm")}>In OpenStreetMap suchen</button>;
  return (
    <div className="park-block">
      {head}
      {p.loading && <p className="muted">Suche Parkplätze im Umkreis von {km} {searching} …</p>}
      {p.error && <>
        <p className="warn-text">{p.error}</p>
        <div className="row park-actions"><button className="btn small ghost" onClick={p.retry}>Erneut suchen</button>{googleBtn}</div>
      </>}
      {p.spots && (
        <>
          {p.fallback && <p className="field-hint" title={p.fallback}>OpenStreetMap antwortet gerade nicht, deshalb Treffer von Google.</p>}
          {fits.length === 0
            ? <p className="muted">Kein passender Parkplatz im Umkreis von {km} bei {fromName}.</p>
            : <ul className="park-list">{fits.slice(0, SHOW).map((s) => <SpotRow key={s.id} s={s} p={p} />)}</ul>}
          {(fits.length > SHOW || bad.length > 0) && (
            <details className="pinch-more">
              <summary>{[fits.length > SHOW ? `${fits.length - SHOW} weitere` : "", bad.length ? `${bad.length} ungeeignet` : ""].filter(Boolean).join(", ")}</summary>
              <ul className="park-list">{[...fits.slice(SHOW), ...bad].map((s) => <SpotRow key={s.id} s={s} p={p} />)}</ul>
            </details>
          )}
          <div className="row park-actions wrap">
            {p.spots.length > 0 && <button className="btn small ghost" onClick={() => { p.setActive(null); p.fit(); }}>Auf der Karte zeigen</button>}
            {p.radiusM < PARKING_RADIUS_WIDE_M && <button className="btn small ghost" onClick={p.widen}>Weiter suchen ({fmtDistance(PARKING_RADIUS_WIDE_M)})</button>}
            {googleBtn}{osmBtn}
          </div>
          <p className="route-hint">
            {p.source === "google"
              ? <>Umkreis {km} Luftlinie, Daten von Google, bewertet für {p.vehicleName}. Google kennt keine Höhen- und Längenbegrenzung: blau heißt hier nur „kein Parkhaus“, vor Ort prüfen. {googleCostText(p.googleCount)}.</>
              : <>Umkreis {km} Luftlinie, aus OpenStreetMap, bewertet für {p.vehicleName}. Grün: für Wohnmobile ausgewiesen, blau: keine Beschränkung eingetragen.</>}
            {" "}Quelle: {PARKING_SOURCE_LABEL[p.setting]}{p.googleReady ? "" : " (ohne Google-Schlüssel nur OpenStreetMap)"}; einstellbar je Reise und Abschnitt.
          </p>
        </>
      )}
    </div>
  );
}
