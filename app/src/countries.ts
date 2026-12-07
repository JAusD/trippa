import { useEffect, useMemo, useRef, useState } from "react";
import {
  COUNTRIES, fetchAdvisories, loadCoder, tripCountries, tripMonths,
  type Advisory, type TripBundle, type TripCountry,
} from "@trippa/shared/browser";
import { dataMode } from "./data";

/**
 * Lokal (Entwicklungsserver) laufen die Abrufe über einen Proxy, weil die amtlichen Seiten
 * keine CORS-Freigabe versprechen. Mit Firestore wird direkt abgerufen; klappt das nicht,
 * zeigt die Länderseite den letzten bekannten Stand und sagt, dass der Abruf nicht ging.
 */
const PROXY = dataMode === "lokal"
  ? { aaUrl: "/api/advisory/aa", fcdoBase: "/api/advisory/fcdo" }
  : {};

const CACHE_KEY = "trippa.advisories";
const MAX_AGE_MS = 6 * 60 * 60 * 1000; // höchstens vier Abrufe am Tag

interface Cache {
  at: string;
  byCountry: Record<string, Advisory[]>;
  errors: string[];
}

function readCache(): Cache | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as Cache;
    return c && typeof c.at === "string" && c.byCountry ? c : null;
  } catch { return null; }
}

export interface AdvisoryState {
  byCountry: Record<string, Advisory[]>;
  /** Abruf läuft gerade (die Länderseite zeigt dann einen Hinweis). */
  loading: boolean;
  /** Zeitpunkt des letzten erfolgreichen Abrufs. */
  at?: string;
  errors: string[];
}

/**
 * Reisewarnungen beim Start der App im Hintergrund holen. Der Abruf verzögert den Start nicht:
 * Er beginnt erst, wenn die Länder feststehen, und die Seite zeigt währenddessen den
 * zwischengespeicherten Stand.
 */
export function useAdvisories(isoCodes: string[]): AdvisoryState {
  const [state, setState] = useState<AdvisoryState>(() => {
    const c = readCache();
    return { byCountry: c?.byCountry ?? {}, errors: [], at: c?.at, loading: false };
  });
  const done = useRef(false);
  const key = isoCodes.join(",");

  useEffect(() => {
    if (done.current || !isoCodes.length) return;
    const cache = readCache();
    const fresh = cache && Date.now() - new Date(cache.at).getTime() < MAX_AGE_MS
      && isoCodes.every((i) => i in cache.byCountry);
    if (fresh) { done.current = true; return; }
    done.current = true;
    let stop = false;
    setState((s) => ({ ...s, loading: true }));
    fetchAdvisories(isoCodes, PROXY).then(({ byCountry, errors }) => {
      if (stop) return;
      const merged = { ...(cache?.byCountry ?? {}), ...byCountry };
      const got = Object.keys(byCountry).length > 0;
      const at = got ? new Date().toISOString() : cache?.at;
      setState({ byCountry: merged, errors, at, loading: false });
      if (got) {
        try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: at!, byCountry: merged, errors })); } catch { /* Speicher voll */ }
      }
    }).catch((e) => {
      if (!stop) setState((s) => ({ ...s, loading: false, errors: [String(e instanceof Error ? e.message : e)] }));
    });
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return state;
}

/** Länder der Reise; country-coder wird dabei nachgeladen (rund 2 MB), der Start wartet nicht darauf. */
export function useTripCountries(bundle: TripBundle | null): { countries: TripCountry[]; loading: boolean } {
  const [countries, setCountries] = useState<TripCountry[]>([]);
  const [loading, setLoading] = useState(false);
  const tripId = bundle?.trip.id;
  const size = bundle ? `${bundle.stages.length}-${bundle.stays.length}-${bundle.pois.length}` : "";
  useEffect(() => {
    if (!bundle) { setCountries([]); return; }
    let stop = false;
    setLoading(true);
    loadCoder()
      .then((cc) => { if (!stop) setCountries(tripCountries(cc, bundle)); })
      .catch(() => { if (!stop) setCountries([]); })
      .finally(() => { if (!stop) setLoading(false); });
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, size]);
  return { countries, loading };
}

/**
 * Länder für die Liste: mit offener Reise nur deren Länder (soweit Trippa Hinweise hat), ohne Reise alle.
 * `others` sind die übrigen bekannten Länder, zum Hinzufügen.
 */
export function useCountryList(trip: TripCountry[], withTrip: boolean): { list: { id: string; trip?: TripCountry }[]; others: string[] } {
  return useMemo(() => {
    const inTrip = trip.filter((t) => COUNTRIES[t.id]);
    const rest = Object.keys(COUNTRIES).filter((id) => !inTrip.some((t) => t.id === id))
      .sort((a, b) => COUNTRIES[a]!.name.localeCompare(COUNTRIES[b]!.name, "de"));
    return withTrip
      ? { list: inTrip.map((t) => ({ id: t.id, trip: t })), others: rest }
      : { list: rest.map((id) => ({ id })), others: [] };
  }, [trip, withTrip]);
}

export { tripMonths };
