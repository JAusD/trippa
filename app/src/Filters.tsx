import { useState } from "react";
import { useDraggable } from "./drag";
import { defaultVehicle, type TripBundle } from "@trippa/shared/browser";
import { Icon } from "./icons";
import { AMENITIES, PRIOS, initialPoiFilter, initialStayFilter, toggleExclusive, type PoiFilter, type StayFilter, type Tab } from "./model";

function Chip({ on, onClick, color, icon, children, title }: { on: boolean; onClick: () => void; color?: string; icon?: string; children: React.ReactNode; title?: string }) {
  return (
    <button className={`chip${on ? " on" : ""}`} onClick={onClick} title={title} style={color ? ({ "--c": color } as React.CSSProperties) : undefined}>
      {icon && <Icon name={icon} size={13} />}{children}
    </button>
  );
}

/** Anzahl der eingeschränkten Filtergruppen (für die Anzeige im eingeklappten Zustand). */
export function activePoiFilters(b: TripBundle, f: PoiFilter) {
  return Number(f.prio.size < PRIOS.length) + Number(f.cats.size < b.trip.poiCategories.length) + Number(f.route !== "alle");
}
export function activeStayFilters(b: TripBundle, f: StayFilter) {
  return Number(f.types.size < b.trip.stayTypes.length) + f.amenities.size + Number(f.dogsOnly) + Number(f.fitsOnly) + Number(f.hideClosed) + Number(f.minStars > 0);
}

interface Props {
  bundle: TripBundle;
  tab: Tab;
  onTab: (t: Tab) => void;
  open: boolean;
  onOpen: (o: boolean) => void;
  showTabs: boolean;
  poiFilter: PoiFilter;
  onPoiFilter: (f: PoiFilter) => void;
  stayFilter: StayFilter;
  onStayFilter: (f: StayFilter) => void;
  poiCount: number;
  stayCount: number;
  /** Bei eingeklappter Titelleiste: Reise, Kartenanbieter usw. hinter dem Karten-Icon. */
  settings?: React.ReactNode;
}

/** Kleines Overlay oben links über der Karte: Filter für Sehenswürdigkeiten bzw. Plätze, einklappbar. */
export function FilterOverlay(p: Props) {
  const { bundle, tab } = p;
  const filterable = tab === "pois" || tab === "sleep";
  const active = tab === "pois" ? activePoiFilters(bundle, p.poiFilter) : tab === "sleep" ? activeStayFilters(bundle, p.stayFilter) : 0;
  const visible = filterable || p.showTabs || !!p.settings;
  const { ref, pos, onGrip, reset } = useDraggable("trippa.filterPos", visible);
  const [settingsOpen, setSettingsOpen] = useState(false);
  if (!visible) return null;
  return (
    <div ref={ref} className={`overlay filter-overlay${p.open && filterable ? " open" : ""}`} style={pos ? { left: pos.x, top: pos.y, maxHeight: `calc(100% - ${pos.y + 10}px)` } : undefined}>
      <div className="ov-head">
        <span className="grip" onPointerDown={onGrip} onDoubleClick={reset} title="Ziehen zum Verschieben, Doppelklick setzt zurück" aria-label="Filter verschieben">⠿</span>
        {p.showTabs && (
          <div className="seg ov-tabs">
            {([["days", "Etappen"], ["pois", "Sehenswert"], ["sleep", "Übernachten"]] as const).map(([t, l]) => (
              <button key={t} className={tab === t ? "on" : ""} onClick={() => p.onTab(t)}>{l}</button>
            ))}
          </div>
        )}
        {/* Immer gleich breit: Zähler auch bei 0 und auch im Tab Etappen (dort ohne Filter), damit die Kopfzeile nicht umbricht */}
        <button className="ov-toggle" onClick={() => filterable && p.onOpen(!p.open)} aria-expanded={filterable && p.open} disabled={!filterable}
          title={filterable ? "Filter ein-/ausklappen" : "Im Tab Etappen gibt es keine Filter"}>
          <span>Filter</span>
          <span className={`badge${active ? "" : " zero"}`}>{active}</span>
          {filterable && <span className="count">{tab === "pois" ? p.poiCount : p.stayCount}</span>}
          <span className="chev">{filterable ? (p.open ? "▴" : "▾") : ""}</span>
        </button>
        {p.settings && (
          <button className={`ov-icon${settingsOpen ? " on" : ""}`} onClick={() => setSettingsOpen(!settingsOpen)}
            title="Reise und Karte" aria-label="Reise und Karte" aria-expanded={settingsOpen}>
            <Icon name="layers" size={17} />
          </button>
        )}
      </div>
      {p.settings && settingsOpen && <div className="ov-body ov-settings">{p.settings}</div>}
      {p.open && tab === "pois" && <PoiFilters {...p} />}
      {p.open && tab === "sleep" && <StayFilters {...p} />}
    </div>
  );
}

function PoiFilters({ bundle, poiFilter: f, onPoiFilter: set }: Props) {
  const allCats = bundle.trip.poiCategories.map((c) => c.key);
  return (
    <div className="ov-body">
      <div className="chips">
        {PRIOS.map((pr) => (
          <Chip key={pr} on={f.prio.has(pr)} onClick={() => set({ ...f, prio: toggleExclusive(f.prio, [...PRIOS], pr) })}>
            <span className={`dot prio-${pr}`} />{pr}
          </Chip>
        ))}
      </div>
      <div className="chips">
        {bundle.trip.poiCategories.map((c) => (
          <Chip key={c.key} on={f.cats.has(c.key)} color={c.color} icon={c.icon}
            onClick={() => set({ ...f, cats: toggleExclusive(f.cats, allCats, c.key) })}>{c.label}</Chip>
        ))}
      </div>
      <div className="chips">
        {(["alle", "route", "abseits"] as const).map((r) => (
          <Chip key={r} on={f.route === r} onClick={() => set({ ...f, route: r })}>
            {r === "alle" ? "Alle" : r === "route" ? "Auf der Route" : "Abseits"}
          </Chip>
        ))}
      </div>
      {activePoiFilters(bundle, f) > 0 && <button className="link-btn" onClick={() => set(initialPoiFilter(bundle))}>Filter zurücksetzen</button>}
    </div>
  );
}

function StayFilters({ bundle, stayFilter: f, onStayFilter: set }: Props) {
  const allTypes = bundle.trip.stayTypes.map((c) => c.key);
  return (
    <div className="ov-body">
      <div className="chips">
        {bundle.trip.stayTypes.map((c) => (
          <Chip key={c.key} on={f.types.has(c.key)} color={c.color} icon={c.icon}
            onClick={() => set({ ...f, types: toggleExclusive(f.types, allTypes, c.key) })}>{c.label}</Chip>
        ))}
      </div>
      <div className="chips">
        {AMENITIES.map(([k, label, icon]) => (
          <Chip key={k} on={f.amenities.has(k)} icon={icon} title={`nur mit ${label}`}
            onClick={() => { const a = new Set(f.amenities); a.has(k) ? a.delete(k) : a.add(k); set({ ...f, amenities: a }); }}>{label}</Chip>
        ))}
      </div>
      <div className="chips">
        <Chip on={f.dogsOnly} icon="dog" onClick={() => set({ ...f, dogsOnly: !f.dogsOnly })}>Hund erlaubt</Chip>
        <Chip on={f.fitsOnly} onClick={() => set({ ...f, fitsOnly: !f.fitsOnly })} title="ohne Größenhinweis">passt ({defaultVehicle(bundle.trip).lengthM.toLocaleString("de-DE")} m)</Chip>
        <Chip on={f.hideClosed} onClick={() => set({ ...f, hideClosed: !f.hideClosed })}>ohne geschlossene</Chip>
      </div>
      <div className="chips">
        {[0, 4, 4.5].map((s) => (
          <Chip key={s} on={f.minStars === s} onClick={() => set({ ...f, minStars: s })}>{s ? `★ ${s.toLocaleString("de-DE")}+` : "alle ★"}</Chip>
        ))}
      </div>
      {activeStayFilters(bundle, f) > 0 && <button className="link-btn" onClick={() => set(initialStayFilter(bundle))}>Filter zurücksetzen</button>}
    </div>
  );
}
