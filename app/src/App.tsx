import { useCallback, useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";
import { dataMode, useTripBundle, useTrips } from "./data";
import { login, logout, watchUser } from "./firebase";
import { MapView } from "./MapView";
import { Sidebar } from "./Sidebar";
import { PROVIDERS, defaultProvider } from "./providers";
import { initialPoiFilter, initialStayFilter, poiVisible, stayVisible, type PoiFilter, type Selection, type StayFilter, type Tab } from "./model";

const saved = (k: string) => localStorage.getItem(`trippa.${k}`) ?? undefined;
const de = (n: number) => n.toLocaleString("de-DE");
const save = (k: string, v: string) => localStorage.setItem(`trippa.${k}`, v);

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(dataMode === "lokal");
  useEffect(() => watchUser((u) => { setUser(u); setAuthReady(true); }), []);

  const { trips, error: tripsError } = useTrips(user?.email ?? null);
  const [tripId, setTripId] = useState<string | null>(saved("trip") ?? null);
  useEffect(() => {
    if (trips.length && !trips.some((t) => t.id === tripId)) setTripId(trips[0]!.id);
  }, [trips, tripId]);
  useEffect(() => { if (tripId) save("trip", tripId); }, [tripId]);

  const { bundle, error: bundleError } = useTripBundle(tripId);
  const [tab, setTab] = useState<Tab>("days");
  const [selection, setSelection] = useState<Selection>(null);
  const [poiFilter, setPoiFilter] = useState<PoiFilter | null>(null);
  const [stayFilter, setStayFilter] = useState<StayFilter | null>(null);
  const [providerId, setProviderId] = useState<string>(() => defaultProvider(saved("map")));
  const [notice, setNotice] = useState<string>();

  // Filter bei Reisewechsel zurücksetzen
  useEffect(() => {
    if (!bundle) return;
    setPoiFilter(initialPoiFilter(bundle));
    setStayFilter(initialStayFilter(bundle));
    setSelection(null);
    if (!saved("map")) setProviderId(defaultProvider(bundle.trip.defaultMap));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle?.trip.id]);

  const pois = useMemo(() => (bundle && poiFilter ? bundle.pois.filter((p) => poiVisible(bundle, poiFilter, p)) : []), [bundle, poiFilter]);
  const stays = useMemo(() => (bundle && stayFilter ? bundle.stays.filter((s) => stayVisible(stayFilter, s)) : []), [bundle, stayFilter]);

  const onProviderError = useCallback((msg: string) => {
    setNotice(`Karte konnte nicht geladen werden (${msg}). Es wird OpenStreetMap verwendet.`);
    setProviderId("osm");
  }, []);

  const changeTab = (t: Tab) => { setTab(t); setSelection(null); };
  const select = (s: Selection) => {
    setSelection(s);
    if (s?.kind === "stay" && tab !== "sleep" && !bundle?.stages.some((st) => st.stayId === s.id)) setTab("sleep");
  };

  const needsLogin = dataMode === "firestore" && authReady && !user;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">Trippa</div>
        {trips.length > 0 && (
          <select className="trip-select" value={tripId ?? ""} onChange={(e) => setTripId(e.target.value)} aria-label="Reise">
            {trips.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        {bundle && (
          <span className="vehicle" title="Fahrzeug">
            {de(bundle.trip.vehicle.lengthM)} m · {de(bundle.trip.vehicle.heightM)} m hoch · {de(bundle.trip.vehicle.weightT)} t{bundle.trip.vehicle.dog ? " · mit Hund" : ""}
          </span>
        )}
        <div className="spacer" />
        <select className="map-select" value={providerId} aria-label="Karte"
          onChange={(e) => { setProviderId(e.target.value); save("map", e.target.value); setNotice(undefined); }}>
          {PROVIDERS.filter((p) => p.available).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        {dataMode === "lokal" ? (
          <span className="mode" title="Daten aus dem Ordner data/ (ohne Firestore)">lokal</span>
        ) : user ? (
          <button className="btn ghost" onClick={() => logout()} title={user.email ?? ""}>Abmelden</button>
        ) : null}
      </header>

      {notice && <div className="notice" onClick={() => setNotice(undefined)}>{notice}</div>}

      {needsLogin ? (
        <div className="center-card">
          <h1>Trippa</h1>
          <p>Bitte mit dem Google-Konto anmelden, das in der Reise als Mitglied eingetragen ist.</p>
          <button className="btn" onClick={() => login().catch((e) => setNotice(String(e.message ?? e)))}>Mit Google anmelden</button>
        </div>
      ) : !bundle ? (
        <div className="center-card">
          {tripsError || bundleError ? <p className="err">Fehler: {tripsError ?? bundleError}</p>
            : authReady && trips.length === 0 ? <EmptyHint loggedIn={user?.email ?? null} />
            : <p>Lädt …</p>}
        </div>
      ) : (
        <main className="body">
          <Sidebar
            bundle={bundle} tab={tab} onTab={changeTab} selection={selection} onSelect={select}
            pois={pois} stays={stays}
            poiFilter={poiFilter!} onPoiFilter={setPoiFilter} stayFilter={stayFilter!} onStayFilter={setStayFilter}
          />
          <MapView bundle={bundle} pois={pois} stays={stays} tab={tab} selection={selection}
            providerId={providerId} onSelect={select} onProviderError={onProviderError} />
        </main>
      )}
    </div>
  );
}

function EmptyHint({ loggedIn }: { loggedIn: string | null }) {
  if (dataMode === "lokal") {
    return <p>Im Ordner <code>data/</code> liegt noch keine Reise. Import: <code>npm run import:schottland -- &lt;Datei&gt;</code> mit <code>TRIPPA_STORE=file</code>.</p>;
  }
  return <p>Für <b>{loggedIn}</b> ist noch keine Reise freigegeben. Die Adresse muss in der Reise unter <code>members</code> stehen (KI-Agent: <code>update_trip</code>).</p>;
}
