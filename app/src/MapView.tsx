import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import { LngLatBounds, type GeoJSONSource, type Map as MlMap, type MapLayerMouseEvent } from "maplibre-gl";
import type { FeatureCollection } from "geojson";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { Poi, Stay, TripBundle } from "@trippa/shared/browser";
import { iconSvg } from "./icons";
import { PROVIDERS } from "./providers";
import { PRIO_RADIUS, type Selection, type Tab } from "./model";
import type { DiffSection, RouteLine } from "./routes";
import type { ParkingState } from "./parking";
import { PARKING_FIT_LABEL, fmtDistance } from "@trippa/shared/browser";

interface Props {
  bundle: TripBundle;
  /** Gezeigter Abschnitt ("" = gesamte Reise); ein Wechsel passt den Ausschnitt an. */
  scope?: string;
  pois: Poi[];
  stays: Stay[];
  tab: Tab;
  selection: Selection;
  providerId: string;
  onSelect: (s: Selection) => void;
  onProviderError: (msg: string) => void;
  /** Bearbeiten: Klick in die Karte setzt eine Position. */
  picking?: boolean;
  onMapClick?: (lon: number, lat: number) => void;
  /** Position des Eintrags, der gerade bearbeitet wird. */
  draftPos?: [number, number] | null;
  /** Berechnete Routen (alle sichtbaren Varianten) und Tage, deren Skizze gezeigt wird. */
  routeLines?: RouteLine[];
  /** Engstellen: Abschnitte der leichten Route, die die schwere meidet. */
  diffs?: DiffSection[];
  sketchDays?: Set<number>;
  /** Klick auf eine Engstelle; activeDiff hebt die geöffnete hervor. */
  onDiffClick?: (day: number, id: string) => void;
  activeDiff?: string | null;
  /** Parkplätze der gewählten Sehenswürdigkeit. */
  parking?: ParkingState;
}

// Vite bündelt maplibre-gl um; den Worker daher ausdrücklich angeben.
maplibregl.setWorkerUrl(workerUrl);

const ROUTE = "#c8102e";
const STAY_GREEN = "#1f6b3d";
const WARN = "#d97f00";

export function MapView({ bundle, scope = "", pois, stays, tab, selection, providerId, onSelect, onProviderError, picking, onMapClick, draftPos, routeLines, sketchDays, diffs, onDiffClick, activeDiff, parking }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const routeData = useRef<FeatureCollection>({ type: "FeatureCollection", features: [] });
  const roadData = useRef<FeatureCollection>({ type: "FeatureCollection", features: [] });
  const diffData = useRef<FeatureCollection>({ type: "FeatureCollection", features: [] });
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  const linesRef = useRef(routeLines);
  linesRef.current = routeLines;
  const diffClickRef = useRef(onDiffClick);
  diffClickRef.current = onDiffClick;
  const pickRef = useRef<{ on: boolean; cb?: (lon: number, lat: number) => void }>({ on: false });
  pickRef.current = { on: !!picking, cb: onMapClick };
  const draftMarker = useRef<maplibregl.Marker | null>(null);
  /** Auswahl kam aus einem Klick in die Karte: dann Zoom und Ausschnitt nicht verändern. */
  const fromMap = useRef(false);
  /** Zuletzt eingepasste Ansicht (Reise|Tab). */
  const lastView = useRef("");
  /** Ausschnitt vor dem Einpassen auf eine Etappe; beim Zurück zur Liste wird er wiederhergestellt. */
  const savedCam = useRef<{ center: maplibregl.LngLat; zoom: number; bearing: number; pitch: number } | null>(null);

  // Karte einmal anlegen
  useEffect(() => {
    const m = new maplibregl.Map({ container: box.current!, style: { version: 8, sources: {}, layers: [] }, center: [-4, 56.5], zoom: 5, attributionControl: { compact: true } });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");
    const zoomClass = () => {
      box.current?.classList.toggle("zlow", m.getZoom() < 7);
      // Parkplätze erst ab Ortsnähe, sonst liegen sie alle auf dem Ziel
      box.current?.classList.toggle("zfar", m.getZoom() < 11);
    };
    m.on("zoom", zoomClass);
    zoomClass();
    m.on("style.load", () => addRouteLayers(m, routeData.current, roadData.current, diffData.current));
    // Engstellen: Hinweis beim Überfahren
    const pop = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: "diff-pop", offset: 10 });
    for (const layer of ["diff-line", "diff-dot"]) {
      m.on("mouseenter", layer, (e: MapLayerMouseEvent) => {
        const p = e.features?.[0]?.properties;
        if (!p) return;
        m.getCanvas().style.cursor = "pointer";
        const prov = p.provider === "here" ? "HERE" : p.provider === "google" ? "Google" : "Stadia";
        pop.setLngLat(e.lngLat).setHTML(
          `<div class="dp-title">Engstelle Tag ${p.day} · ${p.km} km</div>` +
          `<div>Nur die ${p.lightT}-t-Route von ${prov} fährt hier, mit ${p.heavyT} t weicht sie aus.</div>` +
          (p.status ? `<div class="dp-status">Recherche: ${p.status}</div>` : "") +
          `<div class="dp-hint">Klicken: Ursache prüfen</div>`).addTo(m);
      });
      m.on("mouseleave", layer, () => { m.getCanvas().style.cursor = ""; pop.remove(); });
      m.on("click", layer, (e: MapLayerMouseEvent) => {
        if (pickRef.current.on) return;
        const p = e.features?.[0]?.properties;
        if (!p) return;
        e.preventDefault();
        pop.remove();
        fromMap.current = true;
        diffClickRef.current?.(Number(p.day), String(p.id));
      });
    }
    m.on("click", (e) => {
      if (pickRef.current.on) pickRef.current.cb?.(e.lngLat.lng, e.lngLat.lat);
    });
    for (const layer of ["route-line", "road-line"]) {
      m.on("click", layer, (e: MapLayerMouseEvent) => {
        if (pickRef.current.on) return;
        const day = e.features?.[0]?.properties?.day;
        if (day) { fromMap.current = true; selectRef.current({ kind: "stage", day: Number(day) }); }
      });
      m.on("mouseenter", layer, () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = ""));
    }
    map.current = m;
    // Neue Karte (auch beim doppelten Aufbau im StrictMode): Ausschnitt neu einpassen
    lastView.current = "";
    if (import.meta.env.DEV) (window as unknown as { trippaMap: MlMap }).trippaMap = m; // zum Testen
    return () => m.remove();
  }, []);

  // Kartenanbieter wechseln
  useEffect(() => {
    const p = PROVIDERS.find((x) => x.id === providerId);
    if (!p || !map.current) return;
    let stale = false;
    p.style().then((s) => { if (!stale) map.current!.setStyle(s); }).catch((e) => onProviderError(String(e.message ?? e)));
    return () => { stale = true; };
  }, [providerId, onProviderError]);

  // Route: gezeichnete Skizze (Wegpunkte) und berechnete Straßenrouten
  useEffect(() => {
    const selDay = selection?.kind === "stage" ? selection.day : 0;
    const roads = routeLines ?? [];
    // Neben berechneten Routen wird die Skizze grau und gepunktet
    const faint = roads.length > 0;
    routeData.current = {
      type: "FeatureCollection",
      features: bundle.stages.filter((s) => s.waypoints.length > 1 && (!sketchDays || sketchDays.has(s.day))).map((s) => ({
        type: "Feature",
        properties: { day: s.day, sel: selDay === s.day ? 1 : 0, dim: selDay && selDay !== s.day ? 1 : 0, optional: s.optional ? 1 : 0, faint: faint ? 1 : 0 },
        geometry: { type: "LineString", coordinates: s.waypoints.map(([la, lo]) => [lo, la]) },
      })),
    };
    roadData.current = {
      type: "FeatureCollection",
      features: roads.map((l) => ({
        type: "Feature",
        properties: { day: l.day, key: l.key, color: l.color, dashed: l.dashed ? 1 : 0, offset: l.offset, stale: l.stale ? 1 : 0, sel: selDay === l.day ? 1 : 0, dim: selDay && selDay !== l.day ? 1 : 0 },
        geometry: { type: "LineString", coordinates: l.coords.map(([la, lo]) => [lo, la]) },
      })),
    };
    (map.current?.getSource("route") as GeoJSONSource | undefined)?.setData(routeData.current);
    const fmt = (n: number) => n.toLocaleString("de-DE");
    diffData.current = {
      type: "FeatureCollection",
      features: (diffs ?? []).flatMap((d) => {
        const props = {
          id: d.id, day: d.day, provider: d.provider, km: fmt(d.km), lightT: fmt(d.lightT), heavyT: fmt(d.heavyT),
          dim: selDay && selDay !== d.day ? 1 : 0, act: activeDiff === d.id ? 1 : 0, status: d.check?.status ?? "",
        };
        const mid = d.coords[Math.floor(d.coords.length / 2)]!;
        return [
          { type: "Feature" as const, properties: props, geometry: { type: "LineString" as const, coordinates: d.coords.map(([la, lo]) => [lo, la]) } },
          { type: "Feature" as const, properties: props, geometry: { type: "Point" as const, coordinates: [mid[1], mid[0]] } },
        ];
      }),
    };
    (map.current?.getSource("road") as GeoJSONSource | undefined)?.setData(roadData.current);
    (map.current?.getSource("diff") as GeoJSONSource | undefined)?.setData(diffData.current);
  }, [bundle.stages, selection, routeLines, sketchDays, diffs, activeDiff]);

  // Marker
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    markers.current.forEach((mk) => mk.remove());
    markers.current = [];
    const cat = new Map(bundle.trip.poiCategories.map((c) => [c.key, c]));
    const typ = new Map(bundle.trip.stayTypes.map((c) => [c.key, c]));
    const selDay = selection?.kind === "stage" ? selection.day : 0;
    const add = (el: HTMLElement, lon: number, lat: number, sel: Selection, label?: string, z = 0) => {
      el.addEventListener("click", (e) => { e.stopPropagation(); fromMap.current = true; selectRef.current(sel); });
      // Eigener Hover-Text statt `title`: erscheint sofort, der Browser-Tooltip erst nach ca. 1 s.
      el.setAttribute("aria-label", el.dataset.tip ?? "");
      const l = document.createElement("span");
      l.className = label ? "mk-label" : "mk-label mk-tip";
      l.textContent = label ?? el.dataset.tip ?? "";
      el.appendChild(l);
      // MapLibre positioniert das äußere Element per `transform`. Gestaltung und Vergrößerung (scale)
      // gehören deshalb auf das innere Element, sonst verrutscht der Marker beim Zoomen und Verschieben.
      const outer = document.createElement("div");
      outer.className = "mk-anchor";
      outer.appendChild(el);
      outer.style.zIndex = String(z);
      markers.current.push(new maplibregl.Marker({ element: outer }).setLngLat([lon, lat]).addTo(m));
    };

    // Sehenswürdigkeiten: Kreis, Größe = Priorität, Farbe + Icon = erste Kategorie
    for (const p of pois) {
      const c = cat.get(p.categories[0]!) ?? { color: "#6d6d6d", icon: "map-pin" };
      const act = selection?.kind === "poi" && selection.id === p.id;
      const dayHit = !!selDay && (p.day === selDay || bundle.stages.find((s) => s.day === selDay)?.poiIds.includes(p.id));
      const r = PRIO_RADIUS[p.priority];
      const el = document.createElement("div");
      el.className = `mk mk-poi prio-${p.priority}${act ? " act" : ""}${tab === "sleep" ? " faded" : ""}`;
      el.style.setProperty("--c", c.color);
      el.style.width = el.style.height = `${r}px`;
      el.dataset.tip = `${p.name} · ${p.priority}`;
      el.innerHTML = iconSvg(c.icon, Math.round(r * 0.6), "#fff");
      add(el, p.lon, p.lat, { kind: "poi", id: p.id }, act || dayHit ? p.name : undefined, act ? 30 : p.priority === "Must" ? 12 : p.priority === "Should" ? 11 : 10);
    }

    // Übernachtungsplätze im Tab „Übernachten“: Raute, Farbe + Icon = Typ
    if (tab === "sleep") {
      for (const s of stays) {
        const t = typ.get(s.type) ?? { color: "#6d6d6d", icon: "map-pin" };
        const act = selection?.kind === "stay" && selection.id === s.id;
        const el = document.createElement("div");
        el.className = `mk mk-stay${(s.sourceRating ?? 0) >= 4.7 ? " top" : ""}${s.sizeWarning ? " warn" : ""}${act ? " act" : ""}`;
        el.style.setProperty("--c", t.color);
        el.dataset.tip = `${s.name} · ${s.type}${s.sourceRating ? ` · ★ ${s.sourceRating.toFixed(1)}` : ""}`;
        el.innerHTML = `<span class="dia"></span><span class="dia-ico">${iconSvg(t.icon, 16, "#fff")}</span>`;
        add(el, s.lon, s.lat, { kind: "stay", id: s.id }, act ? s.name : undefined, act ? 30 : 15);
      }
    }

    // Geplante Nächte: grünes Quadrat mit Tageszahl, orange bei Hinweis
    const nights = new Map<string, number[]>();
    for (const st of bundle.stages) if (st.stayId) nights.set(st.stayId, [...(nights.get(st.stayId) ?? []), st.day]);
    for (const [sid, days] of nights) {
      const s = bundle.stays.find((x) => x.id === sid);
      if (!s) continue;
      const on = !selDay || days.includes(selDay);
      const el = document.createElement("div");
      el.className = `mk mk-night${s.sizeWarning || s.membership ? " warn" : ""}${on ? "" : " dim"}`;
      el.dataset.tip = `${s.name} · Nacht ${days.join(", ")}`;
      const lbl = days.length > 1 ? `${days[0]}–${days.at(-1)}` : String(days[0]);
      el.innerHTML = `<b${lbl.length > 2 ? ' class="small"' : ""}>${lbl}</b>`;
      add(el, s.lon, s.lat, { kind: "stage", day: days[0]! }, selDay && days.includes(selDay) ? s.name : undefined, 20);
    }
  }, [bundle, pois, stays, tab, selection]);

  // Parkplätze der gewählten Sehenswürdigkeit: Quadrat mit „P“, Farbe = Eignung
  const parkMarkers = useRef<maplibregl.Marker[]>([]);
  const parkingRef = useRef(parking);
  parkingRef.current = parking;
  const spots = parking?.on ? parking.spots : undefined;
  useEffect(() => {
    const m = map.current;
    parkMarkers.current.forEach((mk) => mk.remove());
    parkMarkers.current = [];
    if (!m || !spots) return;
    for (const s of spots) {
      const act = parking?.active === s.osm;
      const el = document.createElement("div");
      el.className = `mk mk-park fit-${s.fit}${act ? " act" : ""}`;
      const tip = `${s.name ?? "Parkplatz"} · ${fmtDistance(s.distanceM)} · ${PARKING_FIT_LABEL[s.fit]}${s.fee === true ? " · kostenpflichtig" : s.fee === false ? " · kostenlos" : ""}`;
      el.setAttribute("aria-label", tip);
      el.innerHTML = "<b>P</b>";
      const l = document.createElement("span");
      l.className = act ? "mk-label" : "mk-label mk-tip";
      l.textContent = act ? `${s.name ?? "Parkplatz"} · ${fmtDistance(s.distanceM)}` : tip;
      el.appendChild(l);
      el.addEventListener("click", (e) => { e.stopPropagation(); parkingRef.current?.setActive(s.osm); });
      const outer = document.createElement("div");
      outer.className = "mk-anchor";
      outer.appendChild(el);
      outer.style.zIndex = act ? "28" : s.fit === "nein" ? "4" : "8";
      parkMarkers.current.push(new maplibregl.Marker({ element: outer }).setLngLat([s.lon, s.lat]).addTo(m));
    }
  }, [spots, parking?.active]);

  // „Auf der Karte zeigen“ bzw. Klick auf einen Parkplatz in der Liste
  useEffect(() => {
    const m = map.current, p = parkingRef.current;
    if (!m || !p?.fitTick || !p.spots) return;
    const poi = bundle.pois.find((x) => x.id === p.poiId);
    const one = p.spots.find((s) => s.osm === p.active);
    if (one) { m.flyTo({ center: [one.lon, one.lat], zoom: Math.max(m.getZoom(), 16), duration: 600 }); return; }
    const b = new LngLatBounds();
    if (poi) b.extend([poi.lon, poi.lat]);
    // passende Plätze, sonst alle
    const shown = p.spots.some((s) => s.fit !== "nein") ? p.spots.filter((s) => s.fit !== "nein") : p.spots;
    shown.slice(0, 12).forEach((s) => b.extend([s.lon, s.lat]));
    if (!b.isEmpty()) m.fitBounds(b, { padding: 60, maxZoom: 16, duration: 600 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parking?.fitTick]);

  // Bearbeiten: Klickmodus und Markierung der bearbeiteten Position
  useEffect(() => { box.current?.classList.toggle("picking", !!picking); }, [picking]);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!draftPos) { draftMarker.current?.remove(); draftMarker.current = null; return; }
    if (!draftMarker.current) {
      const el = document.createElement("div");
      el.className = "mk-anchor";
      el.innerHTML = '<div class="mk-draft"></div>';
      el.style.zIndex = "80";
      draftMarker.current = new maplibregl.Marker({ element: el }).setLngLat(draftPos).addTo(m);
    } else draftMarker.current.setLngLat(draftPos);
    const b = m.getBounds();
    if (!b.contains(draftPos)) m.easeTo({ center: draftPos, duration: 400 });
  }, [draftPos?.[0], draftPos?.[1]]);

  // Ausschnitt an Auswahl anpassen. Wird eine Etappe geschlossen (gleicher Tab, gleiche Reise), kehrt die Karte
  // zum Ausschnitt von vorher zurück; sonst bleibt der Ausschnitt.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const view = `${bundle.trip.id}|${scope}|${tab}`;
    const sameView = lastView.current === view;
    lastView.current = view;
    const clicked = fromMap.current;
    fromMap.current = false;
    if (!sameView) savedCam.current = null;
    if (sameView && !selection) {
      const cam = savedCam.current;
      savedCam.current = null;
      if (cam) m.easeTo({ ...cam, duration: 600 });
      return;
    }
    if (sameView && clicked) return;
    const b = new LngLatBounds();
    // Rand von 7 % der Kartengröße, damit Route und Ziele den Platz nutzen, ohne am Rand zu kleben
    const box = m.getContainer();
    const px = (n: number) => Math.max(24, Math.round(n * 0.07));
    const pad = { top: px(box.clientHeight), bottom: px(box.clientHeight), left: px(box.clientWidth), right: px(box.clientWidth) };
    const addLines = (day?: number) => (linesRef.current ?? []).filter((l) => day === undefined || l.day === day)
      .forEach((l) => l.coords.forEach(([la, lo]) => b.extend([lo, la])));
    if (selection?.kind === "stage") {
      // nur den ersten Ausschnitt merken (Tag 3 → Tag 4 → Liste führt zurück zum Ausschnitt vor Tag 3)
      if (sameView && !savedCam.current) savedCam.current = { center: m.getCenter(), zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch() };
      addLines(selection.day);
      const st = bundle.stages.find((s) => s.day === selection.day);
      st?.waypoints.forEach(([la, lo]) => b.extend([lo, la]));
      st?.poiIds.forEach((id) => { const p = bundle.pois.find((x) => x.id === id); if (p) b.extend([p.lon, p.lat]); });
      const s = bundle.stays.find((x) => x.id === st?.stayId);
      if (s) b.extend([s.lon, s.lat]);
    } else if (selection?.kind === "poi" || selection?.kind === "stay") {
      const it = selection.kind === "poi" ? bundle.pois.find((x) => x.id === selection.id) : bundle.stays.find((x) => x.id === selection.id);
      // Auswahl aus der Liste: nur verschieben, wenn der Ort außerhalb des Ausschnitts liegt; Zoom bleibt.
      if (it && !m.getBounds().contains([it.lon, it.lat])) m.easeTo({ center: [it.lon, it.lat], duration: 500 });
      return;
    } else {
      bundle.stages.forEach((s) => s.waypoints.forEach(([la, lo]) => b.extend([lo, la])));
      // Nachtplätze der Etappen (so bekommt auch ein Abschnitt ohne gezeichnete Wegpunkte seinen Ausschnitt)
      bundle.stages.forEach((st) => { const s = bundle.stays.find((x) => x.id === st.stayId); if (s) b.extend([s.lon, s.lat]); });
      addLines();
      if (tab === "pois") pois.forEach((p) => b.extend([p.lon, p.lat]));
      if (tab === "sleep") stays.forEach((s) => b.extend([s.lon, s.lat]));
    }
    // Neue Reise oder neuer Tab: ohne Animation springen. Eine Animation beim Start würde abgebrochen,
    // wenn sich die Kartengröße beim Aufbau noch ändert, und die Karte bliebe beim Standardausschnitt.
    if (!b.isEmpty()) m.fitBounds(b, { padding: pad, duration: sameView ? 600 : 0, maxZoom: 12 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, tab, bundle.trip.id, scope]);

  return <div className="mapbox" ref={box} />;
}

function addRouteLayers(m: MlMap, data: FeatureCollection, roads: FeatureCollection, diffs: FeatureCollection) {
  if (m.getSource("route")) return;
  m.addSource("route", { type: "geojson", data });
  m.addSource("road", { type: "geojson", data: roads });
  m.addSource("diff", { type: "geojson", data: diffs });
  m.addLayer({
    id: "route-casing", type: "line", source: "route",
    layout: { "line-cap": "round", "line-join": "round" },
    filter: ["!=", ["get", "faint"], 1],
    paint: { "line-color": "#ffffff", "line-width": ["case", ["==", ["get", "sel"], 1], 9, 6], "line-opacity": ["case", ["==", ["get", "dim"], 1], 0.3, 0.9] },
  });
  m.addLayer({
    id: "route-line", type: "line", source: "route",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": ["case", ["==", ["get", "faint"], 1], "#777777", ROUTE],
      "line-width": ["case", ["==", ["get", "faint"], 1], 2, ["==", ["get", "sel"], 1], 6, 3.5],
      "line-opacity": ["case", ["==", ["get", "dim"], 1], 0.3, ["==", ["get", "faint"], 1], 0.8, 1],
      "line-dasharray": ["case", ["==", ["get", "faint"], 1], ["literal", [0.5, 2]], ["==", ["get", "optional"], 1], ["literal", [2, 1.5]], ["literal", [1, 0]]],
    },
  });
  // Berechnete Routen: Farbe = Anbieter, gestrichelt = leichteres Gewicht, leicht versetzt nebeneinander
  // Engstellen: breiter oranger Schleier unter den Routen, Punkt in der Mitte
  m.addLayer({
    id: "diff-line", type: "line", source: "diff", filter: ["==", ["geometry-type"], "LineString"],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": ["case", ["==", ["get", "act"], 1], "#e05a00", "#ff8c00"], "line-width": ["case", ["==", ["get", "act"], 1], 22, 16],
      "line-opacity": ["case", ["==", ["get", "act"], 1], 0.7, ["==", ["get", "dim"], 1], 0.15, 0.45],
    },
  });
  m.addLayer({
    id: "road-casing", type: "line", source: "road",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": "#ffffff", "line-offset": ["get", "offset"],
      "line-width": ["case", ["==", ["get", "sel"], 1], 7, 5],
      "line-opacity": ["case", ["==", ["get", "dim"], 1], 0.25, 0.8],
    },
  });
  m.addLayer({
    id: "road-line", type: "line", source: "road",
    layout: { "line-cap": "butt", "line-join": "round" },
    paint: {
      "line-color": ["get", "color"], "line-offset": ["get", "offset"],
      "line-width": ["case", ["==", ["get", "sel"], 1], 4.5, 2.8],
      "line-opacity": ["case", ["==", ["get", "dim"], 1], 0.3, ["==", ["get", "stale"], 1], 0.5, 1],
      "line-dasharray": ["case", ["==", ["get", "dashed"], 1], ["literal", [2, 1.4]], ["literal", [1, 0]]],
    },
  });
  m.addLayer({
    id: "diff-dot", type: "circle", source: "diff", filter: ["==", ["geometry-type"], "Point"],
    paint: {
      "circle-radius": ["case", ["==", ["get", "act"], 1], 9, 7],
      "circle-color": ["match", ["get", "status"], "erledigt", "#1f6b3d", "offen", "#2a63a8", "#ff8c00"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2,
      "circle-opacity": ["case", ["==", ["get", "dim"], 1], 0.3, 1], "circle-stroke-opacity": ["case", ["==", ["get", "dim"], 1], 0.3, 1],
    },
  });
}

export const COLORS = { ROUTE, STAY_GREEN, WARN };
