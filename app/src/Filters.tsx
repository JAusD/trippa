import { useEffect, useRef, useState } from "react";
import type { TripBundle } from "@trippa/shared/browser";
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
}

/** Kleines Overlay oben links über der Karte: Filter für Sehenswürdigkeiten bzw. Plätze, einklappbar. */
export function FilterOverlay(p: Props) {
  const { bundle, tab } = p;
  const filterable = tab === "pois" || tab === "sleep";
  const active = tab === "pois" ? activePoiFilters(bundle, p.poiFilter) : tab === "sleep" ? activeStayFilters(bundle, p.stayFilter) : 0;
  const { ref, pos, onGrip, reset } = useDraggable("trippa.filterPos", filterable || p.showTabs);
  if (!filterable && !p.showTabs) return null;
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
        {filterable && (
          <button className="ov-toggle" onClick={() => p.onOpen(!p.open)} aria-expanded={p.open}>
            <span>Filter</span>
            {active > 0 && <span className="badge">{active}</span>}
            <span className="count">{tab === "pois" ? p.poiCount : p.stayCount}</span>
            <span className="chev">{p.open ? "▴" : "▾"}</span>
          </button>
        )}
      </div>
      {p.open && tab === "pois" && <PoiFilters {...p} />}
      {p.open && tab === "sleep" && <StayFilters {...p} />}
    </div>
  );
}

/**
 * Verschieben per Griff. Die Position bleibt im Browser gespeichert und wird im Kartenbereich gehalten,
 * auch wenn das Fenster kleiner wird oder die Seitenleiste auf- und zuklappt.
 */
export function useDraggable(key: string, visible: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() => {
    try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; }
  });
  const clamp = (x: number, y: number) => {
    const el = ref.current, parent = el?.parentElement;
    if (!el || !parent) return { x, y };
    const maxX = parent.clientWidth - el.offsetWidth - 4, maxY = parent.clientHeight - 40;
    return { x: Math.round(Math.max(4, Math.min(x, maxX))), y: Math.round(Math.max(4, Math.min(y, maxY))) };
  };
  useEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    const ro = new ResizeObserver(() => setPos((p) => (p ? clamp(p.x, p.y) : p)));
    ro.observe(parent);
    return () => ro.disconnect();
  }, [visible]);
  const onGrip = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX - el.offsetLeft, startY = e.clientY - el.offsetTop;
    let last = { x: el.offsetLeft, y: el.offsetTop };
    const move = (ev: PointerEvent) => { last = clamp(ev.clientX - startX, ev.clientY - startY); setPos(last); };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("dragging");
      localStorage.setItem(key, JSON.stringify(last));
    };
    document.body.classList.add("dragging");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const reset = () => { localStorage.removeItem(key); setPos(null); };
  return { ref, pos, onGrip, reset };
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
        <Chip on={f.fitsOnly} onClick={() => set({ ...f, fitsOnly: !f.fitsOnly })} title="ohne Größenhinweis">passt ({bundle.trip.vehicle.lengthM.toLocaleString("de-DE")} m)</Chip>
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
