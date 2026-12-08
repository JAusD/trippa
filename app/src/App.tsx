import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { dataMode, useTripBundle, useTrips } from "./data";
import { login, logout, watchUser } from "./firebase";
import { MapView } from "./MapView";
import { DetailCard, Sidebar, type Props as SideProps } from "./Sidebar";
import { FilterOverlay } from "./Filters";
import { RouteOverlay, RouteSection } from "./RouteOverlay";
import { useRoutes } from "./routes";
import { InfoCard } from "./InfoCard";
import { useParking } from "./parking";
import { PROVIDERS, defaultProvider } from "./providers";
import type { Change } from "@trippa/shared/browser";
import { addStage, captureDraft, deleteChanges, draftToChanges, poiDraft, stageDraft, stayDraft, type Draft } from "./Editor";
import { useCaptures, type CaptureItem } from "./capture";
import { createTrip, deleteTrip, save as saveChanges } from "./write";
import { TripManager, type ManagerTab } from "./TripManager";
import { PORTAL_LABEL, findDuplicate, addTask, addTripCountry, dropCountryRequest, requestCountryResearch, chosenCountries, removeTripCountry, defaultVehicle, deleteTask, openTaskCount, prefsText, sectionDayText, sectionOf, sectionView, sectionsOf, setTaskStatus, tripNoteFilter, tripPets, tripTasks, type NoteFilter, type TaskItem, type Trip, type TripTask } from "@trippa/shared/browser";
import { initialPoiFilter, initialStayFilter, poiVisible, stayVisible, type PoiFilter, type Selection, type StayFilter, type Tab } from "./model";
import { CountryView, type TaskApi } from "./CountryView";
import { TasksView } from "./TasksView";
import { useAdvisories, useTripCountries } from "./countries";

const saved = (k: string) => localStorage.getItem(`trippa.${k}`) ?? undefined;
const de = (n: number) => n.toLocaleString("de-DE");
const save = (k: string, v: string) => localStorage.setItem(`trippa.${k}`, v);

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(dataMode === "lokal");
  useEffect(() => watchUser((u) => { setUser(u); setAuthReady(true); }), []);

  const { trips, error: tripsError, reload: reloadTrips } = useTrips(user?.email ?? null);
  const [manager, setManager] = useState<ManagerTab | null>(null);
  const [tripId, setTripId] = useState<string | null>(saved("trip") ?? null);
  // gerade angelegte Reise: nicht zurückspringen, bis sie in der Liste auftaucht
  const created = useRef<string | null>(null);
  useEffect(() => {
    if (created.current && trips.some((t) => t.id === created.current)) created.current = null;
    if (trips.length && !trips.some((t) => t.id === tripId) && (!created.current || tripId !== created.current)) setTripId(trips[0]!.id);
  }, [trips, tripId]);
  useEffect(() => { if (tripId) save("trip", tripId); }, [tripId]);

  const { bundle, error: bundleError, apply } = useTripBundle(tripId);
  const [tab, setTab] = useState<Tab>("days");
  const [selection, setSelection] = useState<Selection>(null);
  const [poiFilter, setPoiFilter] = useState<PoiFilter | null>(null);
  const [stayFilter, setStayFilter] = useState<StayFilter | null>(null);
  const [providerId, setProviderId] = useState<string>(() => defaultProvider(saved("map")));
  const [notice, setNotice] = useState<string>();
  // Landesinfo: eigener Bereich neben der Karte
  // Seiten neben der Karte: Landesinfo und Aufgaben der Reise
  const [page, setPage] = useState<"karte" | "laender" | "aufgaben">("karte");
  const [countryId, setCountryId] = useState<string | null>(null);
  const togglePage = (x: "laender" | "aufgaben") => setPage((cur) => (cur === x ? "karte" : x));
  const { countries: derivedCountries, loading: derivingCountries } = useTripCountries(bundle);
  // Abgeleitete Länder plus/minus Wahl von Hand (trip.countryChoice)
  const tripCountryList = useMemo(() => (bundle ? chosenCountries(derivedCountries, bundle.trip) : []), [bundle, derivedCountries]);
  const advisories = useAdvisories(useMemo(() => tripCountryList.map((c) => c.id), [tripCountryList]));
  const tripFilter = useMemo((): NoteFilter | undefined => {
    if (!bundle) return undefined;
    return tripNoteFilter(bundle.trip);
  }, [bundle]);
  const taskItems = useMemo(() => (bundle ? tripTasks(bundle.trip, tripCountryList, tripFilter) : []), [bundle, tripCountryList, tripFilter]);
  const openTasks = openTaskCount(taskItems);

  // Abschnitt der Reise, der gezeigt wird (null = gesamte Reise); je Reise gespeichert
  const [sectionRaw, setSectionRaw] = useState<string | null>(() => (tripId ? saved(`section.${tripId}`) ?? null : null));
  useEffect(() => { setSectionRaw(tripId ? saved(`section.${tripId}`) ?? null : null); }, [tripId]);
  const section = bundle ? sectionsOf(bundle.trip).find((x) => x.id === sectionRaw) ?? null : null;
  const setSection = (id: string | null) => {
    if (tripId) { if (id) save(`section.${tripId}`, id); else localStorage.removeItem(`trippa.section.${tripId}`); }
    setSectionRaw(id); setSelection(null); closeEditor();
  };
  /** Was Karte, Listen und Routen zeigen: die ganze Reise oder der Ausschnitt des Abschnitts. Bearbeitet wird immer `bundle`. */
  const view = useMemo(() => (bundle ? sectionView(bundle, section?.id) : null), [bundle, section?.id]);

  // Seitenleiste und Filter-Overlay: auf-/zuklappbar, Zustand bleibt gespeichert
  const [sideOpen, setSideOpenRaw] = useState(saved("side") !== "zu");
  const [filterOpen, setFilterOpenRaw] = useState(saved("filter") !== "zu");
  const [topOpen, setTopOpenRaw] = useState(saved("top") !== "zu");
  const setTopOpen = (o: boolean) => { setTopOpenRaw(o); save("top", o ? "auf" : "zu"); };
  const setSideOpen = (o: boolean) => { setSideOpenRaw(o); save("side", o ? "auf" : "zu"); };
  const setFilterOpen = (o: boolean) => { setFilterOpenRaw(o); save("filter", o ? "auf" : "zu"); };

  // Bearbeiten
  const [draft, setDraft] = useState<Draft | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editError, setEditError] = useState<string>();
  const by = dataMode === "firestore" ? (user?.email ?? "app") : "app"; // lokal setzt der Entwicklungsserver den Namen
  const canEdit = dataMode === "lokal" || !!user;

  // Filter bei Reisewechsel zurücksetzen
  useEffect(() => {
    if (!bundle) return;
    setPoiFilter(initialPoiFilter(bundle));
    setStayFilter(initialStayFilter(bundle));
    setSelection(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle?.trip.id]);

  // Karte: die des Abschnitts, sonst die zuletzt gewählte bzw. die Standardkarte der Reise
  useEffect(() => {
    if (!bundle) return;
    setProviderId(defaultProvider(section?.map ?? saved("map") ?? bundle.trip.defaultMap));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle?.trip.id, section?.id, section?.map]);

  // Routen: Varianten je Anbieter und Gewicht
  const routes = useRoutes(view, canEdit ? commit : undefined, by);

  // Parkplätze der gewählten Sehenswürdigkeit (bei Bedarf aus OpenStreetMap)
  const selPoi = selection?.kind === "poi" ? bundle?.pois.find((x) => x.id === selection.id) : undefined;
  const parking = useParking(bundle, selPoi);

  const pois = useMemo(() => (view && poiFilter ? view.pois.filter((p) => poiVisible(view, poiFilter, p)) : []), [view, poiFilter]);
  const stays = useMemo(() => (view && stayFilter ? view.stays.filter((s) => stayVisible(stayFilter, s)) : []), [view, stayFilter]);

  const onProviderError = useCallback((msg: string) => {
    setNotice(`Karte konnte nicht geladen werden (${msg}). Es wird OpenStreetMap verwendet.`);
    setProviderId("osm");
  }, []);

  const changeTab = (t: Tab) => { setTab(t); setSelection(null); closeEditor(); };

  function closeEditor() { setDraft(null); setPicking(false); setEditError(undefined); setImporting(null); }

  // Plätze aus Stellplatz-Portalen (Lesezeichen, Tampermonkey, Erweiterung): als vorausgefülltes Formular öffnen
  const captures = useCaptures();
  const pendingCapture = captures.items[0] ?? null;
  /** Das offene Formular stammt aus dieser Übernahme; `dupId`: vorhandener Platz, der ergänzt wird. */
  const [importing, setImporting] = useState<{ item: CaptureItem; dupId?: string } | null>(null);
  const openedCapture = useRef<string | null>(null);
  function openImport(item: CaptureItem, asNew = false) {
    if (!bundle) return;
    const dup = asNew ? undefined : findDuplicate(bundle, item.capture);
    openedCapture.current = item.key;
    setSelection(null);
    setPage("karte");
    setTab("sleep");
    setSideOpen(true);
    setEditError(undefined);
    setDraft(captureDraft(bundle, item.capture, dup));
    setImporting({ item, dupId: dup?.id });
    setPicking(item.capture.lat == null);
  }
  useEffect(() => {
    if (!pendingCapture || !bundle || bundle.trip.id !== tripId || !canEdit || draft || manager) return;
    if (openedCapture.current === pendingCapture.key) return;
    openImport(pendingCapture);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCapture?.key, bundle?.trip.id, tripId, canEdit, draft, manager]);
  async function discardImport(item: CaptureItem) {
    if (importing?.item.key === item.key) closeEditor();
    await captures.finish(item);
  }

  /** Änderungen speichern und sofort anzeigen. Gibt false zurück, wenn es nicht geklappt hat. */
  async function commit(changes: Change[]): Promise<boolean> {
    if (!tripId || !changes.length) return true;
    setBusy(true);
    setEditError(undefined);
    try {
      await saveChanges(tripId, changes);
      apply(changes);
      if (changes.some((c) => c.op === "trip")) reloadTrips();
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (draft) setEditError(msg); else setNotice(`Speichern fehlgeschlagen: ${msg}`);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onCreateTrip(t: Trip): Promise<boolean> {
    setBusy(true);
    try {
      await createTrip(t);
      created.current = t.id;
      reloadTrips();
      setTripId(t.id);
      setManager(null);
      return true;
    } catch (e) {
      setNotice(`Reise konnte nicht angelegt werden: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally { setBusy(false); }
  }

  async function onDeleteTrip(id: string): Promise<boolean> {
    setBusy(true);
    try {
      await deleteTrip(id);
      const next = trips.find((t) => t.id !== id);
      setTripId(next?.id ?? null);
      if (!next) localStorage.removeItem("trippa.trip");
      reloadTrips();
      return true;
    } catch (e) {
      setNotice(`Reise konnte nicht gelöscht werden: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally { setBusy(false); }
  }

  // Esc schließt den Dialog „Reisen & Fahrzeuge“
  useEffect(() => {
    if (!manager) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setManager(null); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [manager]);

  async function saveDraft() {
    if (!bundle || !draft) return;
    let changes: Change[];
    try { changes = draftToChanges(bundle, draft, by); } catch (e) { setEditError(e instanceof Error ? e.message : String(e)); return; }
    if (!(await commit(changes))) return;
    const main = changes[0]!;
    const id = main.op === "put" ? main.item.id : undefined;
    const imported = importing;
    closeEditor();
    if (imported) await captures.finish(imported.item);
    if (id && draft.kind === "pois") setSelection({ kind: "poi", id });
    if (id && draft.kind === "stays") setSelection({ kind: "stay", id });
    if (draft.kind === "stages") setSelection({ kind: "stage", day: bundle.stages.find((x) => x.id === draft.id)!.day });
  }

  async function deleteDraft() {
    if (!bundle || !draft) return;
    if (await commit(deleteChanges(bundle, draft, by))) { closeEditor(); setSelection(null); }
  }

  function startNew(kind: "pois" | "stays") {
    if (!bundle) return;
    setSelection(null);
    setEditError(undefined);
    setDraft(kind === "pois" ? poiDraft(bundle) : stayDraft(bundle));
    setPicking(true);
  }

  async function newStageAndEdit() {
    if (!bundle) return;
    const ch = addStage(bundle, by);
    if (await commit(ch)) {
      const st = (ch[0] as { item: import("@trippa/shared/browser").Stage }).item;
      // neue Etappe liegt außerhalb des gezeigten Abschnitts: zu ihrem Abschnitt wechseln
      if (section && sectionOf(bundle.trip, st)?.id !== section.id) setSection(sectionOf(bundle.trip, st)?.id ?? null);
      setSelection({ kind: "stage", day: st.day });
      setDraft(stageDraft(st));
    }
  }

  function startEdit() {
    if (!bundle || !selection) return;
    if (!sideOpen) setSideOpen(true); // Formulare brauchen den Platz der Seitenleiste
    setEditError(undefined);
    if (selection.kind === "poi") { const p = bundle.pois.find((x) => x.id === selection.id); if (p) setDraft(poiDraft(bundle, p)); }
    if (selection.kind === "stay") { const x = bundle.stays.find((y) => y.id === selection.id); if (x) setDraft(stayDraft(bundle, x)); }
    if (selection.kind === "stage") { const st = bundle.stages.find((y) => y.day === selection.day); if (st) setDraft(stageDraft(st)); }
  }

  function onMapClick(lon: number, lat: number) {
    if (!draft || draft.kind === "stages") return;
    const f = (n: number) => n.toFixed(6);
    setDraft({ ...draft, values: { ...draft.values, lat: f(lat), lon: f(lon) } } as Draft);
    setPicking(false);
  }

  // Esc schließt die Ortskarte: in der Seitenleiste „zurück zur Liste“, sonst die Infokarte über der Karte.
  // Nicht beim Bearbeiten (Formular) und nicht, während ein Eingabefeld den Fokus hat.
  useEffect(() => {
    if (!selection || picking || draft || manager) return;
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "Escape" || (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      setSelection(null);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [selection, picking, draft, manager]);

  // Esc bricht den Positionsmodus ab
  useEffect(() => {
    if (!picking) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setPicking(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [picking]);

  const draftPos = useMemo((): [number, number] | null => {
    if (!draft || draft.kind === "stages") return null;
    const la = Number(draft.values.lat.replace(",", ".")), lo = Number(draft.values.lon.replace(",", "."));
    return draft.values.lat && draft.values.lon && !isNaN(la) && !isNaN(lo) ? [lo, la] : null;
  }, [draft]);
  const select = (s: Selection) => {
    if (picking) return;
    if (draft) closeEditor();
    // Bei eingeklappter Seitenleiste erscheint die Ortskarte als kleine Infokarte über der Karte.
    setSelection(s);
    if (s?.kind === "stay" && tab !== "sleep" && !bundle?.stages.some((st) => st.stayId === s.id)) setTab("sleep");
  };

  // Aufgaben: abhaken, als „entfällt“ markieren, eigene anlegen und löschen (Bearbeitungsschritte in shared/src/edit.ts)
  function taskChange(f: () => Change): Promise<boolean> {
    let c: Change;
    try { c = f(); } catch (e) { setNotice(e instanceof Error ? e.message : String(e)); return Promise.resolve(false); }
    return commit([c]);
  }
  const onTaskStatus = (i: TaskItem, status: TripTask["status"]) => { if (bundle) void taskChange(() => setTaskStatus(bundle, i.task.id, status, by, i.suggested ? i.task : undefined)); };
  const onAddTask = (text: string, when: TripTask["when"]) => (bundle ? taskChange(() => addTask(bundle, { text, when }, by)) : Promise.resolve(false));
  const onDeleteTask = (i: TaskItem) => { if (bundle) void taskChange(() => deleteTask(bundle, i.task.id, by)); };
  const countryEdit = canEdit && bundle ? {
    busy,
    onAdd: (iso: string) => { void taskChange(() => addTripCountry(bundle, iso, by)); setCountryId(iso); },
    onRemove: (iso: string) => { void taskChange(() => removeTripCountry(bundle, iso, by, derivedCountries.some((c) => c.id === iso))); },
    onRequest: (iso: string, note?: string) => { void taskChange(() => requestCountryResearch(bundle, iso, note, by)); },
    onDropRequest: (iso: string) => { void taskChange(() => dropCountryRequest(bundle, iso, by)); },
  } : undefined;
  const taskApi: TaskApi | undefined = canEdit && bundle
    ? { byId: new Map(taskItems.map((i) => [i.task.id, i])), busy, onStatus: onTaskStatus }
    : undefined;

  const routeProps = view ? { bundle: view, routes, selectedDay: selection?.kind === "stage" ? selection.day : null, canSave: canEdit } : null;
  const sideProps: SideProps | null = view && poiFilter && stayFilter ? {
    bundle: view, tab, section, onSection: setSection, onTab: changeTab, selection, onSelect: select, pois, stays, parking,
    poiFilter, onPoiFilter: setPoiFilter, stayFilter, onStayFilter: setStayFilter,
    edit: canEdit ? {
      draft, picking, busy, error: editError, by,
      onChange: setDraft, onSave: saveDraft, onCancel: closeEditor, onDelete: deleteDraft,
      onPick: () => setPicking((x) => !x), onEdit: startEdit, onNew: startNew, onNewStage: newStageAndEdit, onCommit: commit,
    } : undefined,
  } : null;

  // Bausteine der Titelleiste; bei eingeklappter Leiste stehen sie im Filter-Overlay hinter dem Karten-Icon
  const tripSelect = trips.length > 0 && (
    <select className="trip-select" value={tripId ?? ""} aria-label="Reise"
      onChange={(e) => (e.target.value === "+neu" ? setManager("trips") : setTripId(e.target.value))}>
      {trips.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      {canEdit && <option value="+neu">+ Neue Reise …</option>}
    </select>
  );
  const sectionList = bundle ? sectionsOf(bundle.trip) : [];
  const sectionSelect = sectionList.length > 0 && bundle && (
    <select className="trip-select section-select" value={section?.id ?? ""} aria-label="Abschnitt"
      title="Gesamte Reise oder nur einen Abschnitt zeigen"
      onChange={(e) => (e.target.value === "+verwalten" ? setManager("sections") : setSection(e.target.value || null))}>
      <option value="">Gesamte Reise</option>
      {sectionList.map((x) => <option key={x.id} value={x.id}>{x.name} · {sectionDayText(bundle, x.id)}</option>)}
      {canEdit && <option value="+verwalten">Abschnitte bearbeiten …</option>}
    </select>
  );
  const manageBtn = (
    <button className="btn ghost manage-btn" onClick={() => setManager("trips")} title="Reisen anlegen, umbenennen, löschen; Abschnitte; Fahrzeugprofile; Haustiere">Reisen &amp; Fahrzeuge</button>
  );
  const defVeh = bundle ? defaultVehicle(bundle.trip) : null;
  const pets = bundle ? tripPets(bundle.trip) : [];
  const petText = pets.length === 0 ? "" : pets[0]!.implicit ? " · mit Hund" : ` · mit ${pets.map((x) => x.name).join(", ")}`;
  const mapSelect = (
    <select className="map-select" value={providerId} aria-label="Karte"
      onChange={(e) => { setProviderId(e.target.value); save("map", e.target.value); setNotice(undefined); }}>
      {PROVIDERS.filter((p) => p.available).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
    </select>
  );
  const account = dataMode === "lokal" ? (
    <span className="mode" title="Daten aus dem Ordner data/ (ohne Firestore)">lokal</span>
  ) : user ? (
    <button className="btn ghost" onClick={() => logout()} title={user.email ?? ""}>Abmelden</button>
  ) : null;
  const showTop = topOpen || !bundle;
  const settings = showTop ? undefined : (
    <>
      <label className="set-row"><span>Karte</span>{mapSelect}</label>
      {tripSelect && <label className="set-row"><span>Reise</span>{tripSelect}</label>}
      {sectionSelect && <label className="set-row"><span>Abschnitt</span>{sectionSelect}</label>}
      <div className="set-row"><span>Verwalten</span>{manageBtn}</div>
      <div className="set-row"><span>Landesinfo</span><button className="btn ghost" onClick={() => setPage("laender")}>Länder</button></div>
      <div className="set-row"><span>Reise</span><button className="btn ghost" onClick={() => setPage("aufgaben")}>Aufgaben{openTasks ? ` (${openTasks} offen)` : ""}</button></div>
      <div className="set-row"><span>Daten</span>{account}</div>
      <button className="link-btn" onClick={() => setTopOpen(true)}>Titelleiste wieder einblenden</button>
    </>
  );

  const needsLogin = dataMode === "firestore" && authReady && !user;

  return (
    <div className="app">
      {showTop && <header className="topbar">
        <div className="brand">Trippa</div>
        {tripSelect}
        {sectionSelect}
        {manageBtn}
        {defVeh && (
          <button className="vehicle" onClick={() => setManager("vehicles")}
            title={`Standardfahrzeug der Reise${prefsText(defVeh.prefs) ? `: ${prefsText(defVeh.prefs)}` : ""}${bundle!.trip.vehicles.length > 1 ? ` (${bundle!.trip.vehicles.length} Profile)` : ""}. Klicken zum Bearbeiten.`}>
            {defVeh.name}: {de(defVeh.lengthM)} m · {de(defVeh.heightM)} m hoch · {de(defVeh.weightT)} t{petText}
            {bundle!.trip.vehicles.length > 1 ? ` · +${bundle!.trip.vehicles.length - 1}` : ""}
          </button>
        )}
        {bundle && <button className={`btn ghost${page === "laender" ? " on" : ""}`} onClick={() => togglePage("laender")}
          title="Landesinfo: Notruf, Einreise, Verkehrsregeln, Maut, Fähren">Länder</button>}
        {bundle && <button className={`btn ghost${page === "aufgaben" ? " on" : ""}`} onClick={() => togglePage("aufgaben")}
          title="Aufgaben der Reise, teils aus der Landesinfo">Aufgaben{openTasks ? <span className="count-badge">{openTasks}</span> : null}</button>}
        <div className="spacer" />
        {mapSelect}
        {account}
        {bundle && <button className="top-toggle" onClick={() => setTopOpen(false)} title="Titelleiste einklappen (Karte und Reise dann im Filterfeld)" aria-label="Titelleiste einklappen">▴</button>}
      </header>}

      {picking && <div className="notice pick">In die Karte klicken, um die Position zu setzen. <button className="link-btn" onClick={() => setPicking(false)}>Abbrechen</button></div>}
      {notice && <div className="notice" onClick={() => setNotice(undefined)}>{notice}</div>}
      {captures.error && <div className="notice">{captures.error}</div>}
      {pendingCapture && (
        <div className="notice import-bar">
          {importing ? (
            <>
              <span>Platz aus {PORTAL_LABEL[importing.item.capture.portal]} übernehmen
                {importing.dupId ? <> · <b>schon in der Reise</b>, fehlende Angaben werden ergänzt</> : null}
                {importing.item.capture.lat == null ? " · keine Position gefunden, bitte in die Karte klicken" : null}
              </span>
              {trips.length > 1 && (
                <label>in
                  <select value={tripId ?? ""} aria-label="Zielreise" onChange={(e) => { closeEditor(); openedCapture.current = null; setTripId(e.target.value); }}>
                    {trips.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </label>
              )}
              {importing.dupId && <button className="link-btn" onClick={() => openImport(importing.item, true)}>Trotzdem als neuen Platz anlegen</button>}
              <button className="link-btn" onClick={() => void discardImport(importing.item)}>Verwerfen</button>
            </>
          ) : (
            <>
              <span>{captures.items.length === 1 ? "Ein Platz wartet" : `${captures.items.length} Plätze warten`} auf Übernahme: <b>{pendingCapture.capture.name}</b>
                {!canEdit ? " (bitte anmelden)" : null}</span>
              {canEdit && bundle && <button className="link-btn" onClick={() => openImport(pendingCapture)}>Formular öffnen</button>}
              <button className="link-btn" onClick={() => void discardImport(pendingCapture)}>Verwerfen</button>
            </>
          )}
          {captures.items.length > 1 && importing && <span className="muted">+{captures.items.length - 1} weitere</span>}
        </div>
      )}

      {manager && (
        <TripManager tab={manager} onTab={setManager} trips={trips} bundle={bundle} by={by} canEdit={canEdit} busy={busy}
          onClose={() => setManager(null)} onOpenTrip={(id) => { setTripId(id); setManager(null); }}
          onCreate={onCreateTrip} onDelete={onDeleteTrip} onCommit={commit} />
      )}

      {needsLogin ? (
        <div className="center-card">
          <h1>Trippa</h1>
          <p>Bitte mit dem Google-Konto anmelden, das in der Reise als Mitglied eingetragen ist.</p>
          <button className="btn" onClick={() => login().catch((e) => setNotice(String(e.message ?? e)))}>Mit Google anmelden</button>
        </div>
      ) : !bundle || !view || !sideProps ? (
        <div className="center-card">
          {tripsError || bundleError ? <p className="err">Fehler: {tripsError ?? bundleError}</p>
            : authReady && trips.length === 0 ? <><EmptyHint loggedIn={user?.email ?? null} />{canEdit && <button className="btn" onClick={() => setManager("trips")}>Neue Reise anlegen</button>}</>
            : <p>Lädt …</p>}
        </div>
      ) : page === "laender" ? (
        <main className="body">
          <CountryView bundle={bundle} tripCountries={tripCountryList} deriving={derivingCountries}
            advisories={advisories} tripFilter={tripFilter} country={countryId} onCountry={setCountryId}
            tasks={taskApi} countryEdit={countryEdit} onClose={() => setPage("karte")} />
        </main>
      ) : page === "aufgaben" ? (
        <main className="body">
          <TasksView bundle={bundle} items={taskItems} deriving={derivingCountries}
            edit={canEdit ? { busy, onStatus: onTaskStatus, onAdd: onAddTask, onDelete: onDeleteTask } : undefined}
            onOpenCountry={(iso) => { setCountryId(iso); setPage("laender"); }} onClose={() => setPage("karte")} />
        </main>
      ) : (
        <main className="body">
          <div className={`side-wrap${sideOpen ? "" : " closed"}`} aria-hidden={!sideOpen}>
          <Sidebar {...sideProps} routePanel={sideOpen && routeProps && <RouteSection {...routeProps} />} />
          </div>
          <div className="map-wrap">
          <button className="side-toggle" onClick={() => setSideOpen(!sideOpen)}
            title={sideOpen ? "Seitenleiste einklappen" : "Seitenleiste ausklappen"} aria-label={sideOpen ? "Seitenleiste einklappen" : "Seitenleiste ausklappen"}>
            {sideOpen ? "‹" : "›"}
          </button>
          <FilterOverlay bundle={view} tab={tab} onTab={changeTab} open={filterOpen} onOpen={setFilterOpen} showTabs={!sideOpen}
            poiFilter={poiFilter!} onPoiFilter={setPoiFilter} stayFilter={stayFilter!} onStayFilter={setStayFilter}
            poiCount={pois.length} stayCount={stays.length} settings={settings} />
          {!sideOpen && selection && !draft && (
            <InfoCard onClose={() => setSelection(null)}><DetailCard {...sideProps} /></InfoCard>
          )}
          {!sideOpen && routeProps && <RouteOverlay {...routeProps} />}
          <MapView bundle={view} scope={section?.id ?? ""} pois={pois} stays={stays} tab={tab} selection={selection}
            providerId={providerId} onSelect={select} onProviderError={onProviderError}
            picking={picking} onMapClick={onMapClick} draftPos={draftPos}
            routeLines={routes.lines} sketchDays={routes.sketchDays} diffs={routes.shownDiffs}
            parking={parking}
            activeDiff={routes.active?.id} onDiffClick={(day, id) => { select({ kind: "stage", day }); routes.setActive({ day, id }); }} />
          </div>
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
