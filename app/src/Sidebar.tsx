import {
  SOURCE_LABEL, dayInSection, dayInSectionText, defaultVehicle, planPoi, prefsText, sectionDayText, sectionOf, sectionsOf, setNight, setStageVehicle, stageVehicle,
  type Change, type Poi, type Stage, type Stay, type TripBundle, type TripSection,
} from "@trippa/shared/browser";
import { Editor, type Draft } from "./Editor";
import { Icon } from "./icons";
import { ParkingBlock, type ParkingState } from "./parking";
import {
  AMENITIES, DOG_TEXT, fmtDate, groupBy, poiDay,
  type PoiFilter, type Selection, type StayFilter, type Tab,
} from "./model";

type Cat = { key: string; label: string; color: string; icon: string };
const FALLBACK: Cat = { key: "?", label: "?", color: "#6d6d6d", icon: "map-pin" };

export interface Props {
  bundle: TripBundle;
  tab: Tab;
  onTab: (t: Tab) => void;
  selection: Selection;
  onSelect: (s: Selection) => void;
  pois: Poi[];
  stays: Stay[];
  poiFilter: PoiFilter;
  onPoiFilter: (f: PoiFilter) => void;
  stayFilter: StayFilter;
  onStayFilter: (f: StayFilter) => void;
  /** Fehlt, wenn nicht bearbeitet werden darf (Firestore ohne Anmeldung). */
  edit?: EditApi;
  /** Routen-Einstellungen; erscheinen im Tab „Etappen“ (bei geschlossener Leiste als Overlay). */
  routePanel?: React.ReactNode;
  /** Gezeigter Abschnitt (null = gesamte Reise); `bundle` ist dann nur sein Ausschnitt. */
  section?: TripSection | null;
  onSection?: (id: string | null) => void;
  /** Parkplätze der gewählten Sehenswürdigkeit. */
  parking?: ParkingState;
}

export interface EditApi {
  draft: Draft | null;
  picking: boolean;
  busy: boolean;
  error?: string;
  by: string;
  onChange: (d: Draft) => void;
  onSave: () => void;
  onCancel: () => void;
  onDelete: () => void;
  onPick: () => void;
  onEdit: () => void;
  onNew: (kind: "pois" | "stays") => void;
  onNewStage: () => void;
  onCommit: (c: Change[]) => Promise<boolean>;
}

export function Sidebar(p: Props) {
  const { bundle, tab, selection } = p;
  const cats = new Map(bundle.trip.poiCategories.map((c) => [c.key, c as Cat]));
  const types = new Map(bundle.trip.stayTypes.map((c) => [c.key, c as Cat]));

  let detail: React.ReactNode = null;
  const ed = p.edit;
  if (ed?.draft) {
    detail = <Editor bundle={bundle} draft={ed.draft} onChange={ed.onChange} onSave={ed.onSave} onCancel={ed.onCancel}
      onDelete={ed.onDelete} onPick={ed.onPick} picking={ed.picking} busy={ed.busy} error={ed.error} />;
  } else if (selection) {
    detail = <DetailCard {...p} />;
  }

  return (
    <aside className="side">
      <div className="trip-head">
        <h1>{bundle.trip.name}</h1>
        {p.section ? (
          <div className="sub">
            <b>{p.section.name}</b>{p.section.countries.length > 0 ? ` (${p.section.countries.join(", ")})` : ""} · {sectionDayText(bundle, p.section.id)}
            {p.onSection && <> · <button className="link-btn" onClick={() => p.onSection!(null)}>ganze Reise zeigen</button></>}
          </div>
        ) : (
          <div className="sub">
            {fmtDate(bundle.trip.startDate)} – {fmtDate(bundle.trip.endDate)} · {bundle.stages.length} Etappen
            {sectionsOf(bundle.trip).length > 0 ? ` · ${sectionsOf(bundle.trip).length} Abschnitt${sectionsOf(bundle.trip).length === 1 ? "" : "e"}` : ""}
          </div>
        )}
      </div>
      <nav className="tabs">
        <TabBtn t="days" cur={tab} onTab={p.onTab} label="Etappen" n={bundle.stages.length} />
        <TabBtn t="pois" cur={tab} onTab={p.onTab} label="Sehenswert" n={p.pois.length} />
        <TabBtn t="sleep" cur={tab} onTab={p.onTab} label="Übernachten" n={p.stays.length} />
      </nav>
      <div className="side-scroll">
        {detail ? (
          <>
            {!ed?.draft && <button className="back" onClick={() => p.onSelect(null)} title="Esc">← Zur Liste <span className="kbd">Esc</span></button>}
            {detail}
            {!ed?.draft && selection?.kind === "stage" && p.routePanel}
          </>
        ) : tab === "days" ? (
          <>
            {p.routePanel}
            <DayList bundle={bundle} onSelect={p.onSelect} onSection={p.section ? undefined : p.onSection} viewId={p.section?.id} />
            {ed && <button className="btn ghost add-btn" onClick={ed.onNewStage} disabled={ed.busy}>+ Etappe anhängen</button>}
          </>
        ) : tab === "pois" ? (
          <PoiList {...p} cats={cats} />
        ) : (
          <StayList {...p} types={types} />
        )}
      </div>
    </aside>
  );
}

/** Ortskarte zur Auswahl (Etappe, Sehenswürdigkeit oder Platz); auch für die Infokarte über der Karte. */
export function DetailCard(p: Props) {
  const { bundle, selection } = p;
  const cats = new Map(bundle.trip.poiCategories.map((c) => [c.key, c as Cat]));
  const types = new Map(bundle.trip.stayTypes.map((c) => [c.key, c as Cat]));
  if (selection?.kind === "stage") {
    const st = bundle.stages.find((s) => s.day === selection.day);
    return st ? <StageCard {...p} stage={st} cats={cats} types={types} /> : null;
  }
  if (selection?.kind === "poi") {
    const poi = bundle.pois.find((x) => x.id === selection.id);
    return poi ? <PoiCard bundle={bundle} poi={poi} cats={cats} onSelect={p.onSelect} edit={p.edit} parking={p.parking?.poiId === poi.id ? p.parking : undefined} /> : null;
  }
  if (selection?.kind === "stay") {
    const s = bundle.stays.find((x) => x.id === selection.id);
    return s ? <StayCard bundle={bundle} stay={s} type={types.get(s.type) ?? FALLBACK} onSelect={p.onSelect} edit={p.edit} /> : null;
  }
  return null;
}

function TabBtn({ t, cur, onTab, label, n }: { t: Tab; cur: Tab; onTab: (t: Tab) => void; label: string; n: number }) {
  return <button className={`tab${t === cur ? " on" : ""}`} onClick={() => onTab(t)}>{label} <span className="count">{n}</span></button>;
}

/* ---------- Listen ---------- */

function DayList({ bundle, onSelect, onSection, viewId }: { bundle: TripBundle; onSelect: (s: Selection) => void; onSection?: (id: string | null) => void; viewId?: string }) {
  /** In der Gesamtansicht: Überschrift vor der ersten Etappe jedes Abschnitts; ein Klick zeigt nur ihn. */
  const hasSections = sectionsOf(bundle.trip).length > 0;
  const head = (st: Stage, i: number) => {
    if (!onSection || !hasSections) return null;
    const sec = sectionOf(bundle.trip, st);
    const prev = i > 0 ? sectionOf(bundle.trip, bundle.stages[i - 1]!) : undefined;
    if (i > 0 && sec?.id === prev?.id) return null;
    if (!sec) {
      return <li key={`ohne-${st.id}`} className="section-head none" title="Diese Tage liegen in keinem Abschnitt (Reisen & Fahrzeuge → Abschnitte)">
        <span className="grow">Ohne Abschnitt</span>
      </li>;
    }
    return (
      <li key={`abschnitt-${sec.id}`} className="section-head" onClick={() => onSection(sec.id)} title="Nur diesen Abschnitt zeigen">
        <span className="grow">{sec.name}{sec.countries.length > 0 ? ` (${sec.countries.join(", ")})` : ""}</span>
        <span className="meta">{sectionDayText(bundle, sec.id)} ›</span>
      </li>
    );
  };
  return (
    <ol className="list days">
      {bundle.stages.flatMap((st, i) => {
        const stay = bundle.stays.find((s) => s.id === st.stayId);
        return [head(st, i),
          <li key={st.id} className={st.optional ? "optional" : ""} onClick={() => onSelect({ kind: "stage", day: st.day })}>
            <span className={`daynum${stay?.sizeWarning || stay?.membership ? " warn" : ""}`}>{st.day}</span>
            <div className="grow">
              <div className="title">{st.title}</div>
              <div className="meta">
                {fmtDate(st.date)}{hasSections && dayInSection(bundle.trip, st) ? ` · ${dayInSectionText(bundle.trip, st, viewId)}` : ""}{st.km != null ? ` · ${st.km} km` : ""}{st.driveTime ? ` · ${st.driveTime}` : ""}
                {st.poiIds.length ? ` · ${st.poiIds.length} Ziele` : ""}{st.optional ? " · optional" : ""}
              </div>
              {stay && <div className="meta stay-line"><Icon name="tent" size={12} /> {stay.name}</div>}
            </div>
          </li>,
        ];
      })}
    </ol>
  );
}

function PoiList(p: Props & { cats: Map<string, Cat> }) {
  const { bundle, cats } = p;
  const groups = groupBy([...p.pois].sort(byPrioName), (x) => x.region ?? "Ohne Region");
  return (
    <>
      {p.edit && <button className="btn add-btn" onClick={() => p.edit!.onNew("pois")}>+ Neue Sehenswürdigkeit</button>}
      {groups.map(([region, items]) => (
        <section key={region}>
          <h3 className="group">{region} <span className="count">{items.length}</span></h3>
          <ul className="list">
            {items.map((x) => {
              const c = cats.get(x.categories[0]!) ?? FALLBACK;
              const d = poiDay(bundle, x);
              return (
                <li key={x.id} onClick={() => p.onSelect({ kind: "poi", id: x.id })}>
                  <span className={`pin prio-${x.priority}`} style={{ background: c.color }}><Icon name={c.icon} size={13} color="#fff" /></span>
                  <div className="grow">
                    <div className="title">{x.name}</div>
                    <div className="meta">{x.priority} · {x.categories.map((k) => cats.get(k)?.label ?? k).join(", ")}{d ? ` · Tag ${d}` : ""}</div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {p.pois.length === 0 && <p className="empty">Keine Sehenswürdigkeit passt zum Filter.</p>}
    </>
  );
}

function StayList(p: Props & { types: Map<string, Cat> }) {
  const { bundle, types } = p;
  const planned = new Set(bundle.stages.map((s) => s.stayId).filter(Boolean));
  const groups = groupBy([...p.stays].sort((a, b) => (b.sourceRating ?? 0) - (a.sourceRating ?? 0)), (x) => x.region ?? "Ohne Region");
  return (
    <>
      {p.edit && <button className="btn add-btn" onClick={() => p.edit!.onNew("stays")}>+ Neuer Platz</button>}
      {groups.map(([region, items]) => (
        <section key={region}>
          <h3 className="group">{region} <span className="count">{items.length}</span></h3>
          <ul className="list">
            {items.map((s) => {
              const t = types.get(s.type) ?? FALLBACK;
              return (
                <li key={s.id} onClick={() => p.onSelect({ kind: "stay", id: s.id })}>
                  <span className="dia-pin" style={{ background: t.color }}><Icon name={t.icon} size={12} color="#fff" /></span>
                  <div className="grow">
                    <div className="title">{s.name}{planned.has(s.id) && <span className="tag">geplant</span>}</div>
                    <div className="meta">
                      {s.type}{s.sourceRating ? ` · ★ ${s.sourceRating.toFixed(1)}` : ""}{s.sourceReviewCount ? ` (${s.sourceReviewCount})` : ""}
                      {s.price ? ` · ${s.price}` : ""}
                    </div>
                    <AmenityRow stay={s} small />
                    {s.sizeWarningShort && <div className="warn-line">{s.sizeWarningShort}</div>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {p.stays.length === 0 && <p className="empty">Kein Platz passt zum Filter.</p>}
    </>
  );
}

/* ---------- Ortskarten ---------- */

function StageCard(p: Props & { stage: Stage; cats: Map<string, Cat>; types: Map<string, Cat> }) {
  const { bundle, stage: st, cats } = p;
  const stay = bundle.stays.find((s) => s.id === st.stayId);
  const stops = st.poiIds.map((id) => bundle.pois.find((x) => x.id === id)).filter((x): x is Poi => !!x);
  const idx = bundle.stages.findIndex((s) => s.id === st.id);
  const prev = bundle.stages[idx - 1];
  const next = bundle.stages[idx + 1];
  return (
    <article className="card">
      <CardHead edit={p.edit}>Tag {st.day}{(() => { const d = dayInSection(bundle.trip, st); if (!d) return ""; if (d.handover && p.section?.id === d.handover.from.id) return ` (${d.handover.from.name}: Übergabetag → ${d.handover.to.name})`; return ` (${d.section.name}: Tag ${d.n} von ${d.of}${d.handover ? `, Übergabetag von ${d.handover.from.name}` : ""})`; })()} · {fmtDate(st.date)}{st.optional ? " · optional" : ""}</CardHead>
      <h2>{st.title}</h2>
      <div className="facts">
        {st.km != null && <span>{st.km} km</span>}
        {st.driveTime && <span>{st.driveTime} Fahrt</span>}
      </div>
      <VehicleLine {...p} stage={st} />
      {st.note && <p className="note">{st.note}</p>}
      {stops.length > 0 && (
        <>
          <h4>Unterwegs</h4>
          <ul className="list compact">
            {stops.map((x) => {
              const c = cats.get(x.categories[0]!) ?? FALLBACK;
              return (
                <li key={x.id} onClick={() => p.onSelect({ kind: "poi", id: x.id })}>
                  <span className={`pin prio-${x.priority}`} style={{ background: c.color }}><Icon name={c.icon} size={12} color="#fff" /></span>
                  <div className="grow"><div className="title">{x.name}</div><div className="meta">{x.priority}</div></div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {stay && (
        <>
          <h4>Übernachtung</h4>
          <div className="stay-mini" onClick={() => p.onSelect({ kind: "stay", id: stay.id })}>
            <span className="daynum small">{st.day}</span>
            <div className="grow">
              <div className="title">{stay.name}</div>
              <div className="meta">{stay.type}{stay.sourceRating ? ` · ★ ${stay.sourceRating.toFixed(1)}` : ""}</div>
              <AmenityRow stay={stay} small />
              {stay.sizeWarning && <div className="warn-line">{stay.sizeWarning}</div>}
              {stay.membership && <div className="warn-line">{stay.membership}</div>}
            </div>
          </div>
        </>
      )}
      <div className="pager">
        <button className="btn ghost" disabled={!prev} onClick={() => prev && p.onSelect({ kind: "stage", day: prev.day })}>← Tag {prev?.day ?? ""}</button>
        <button className="btn ghost" disabled={!next} onClick={() => next && p.onSelect({ kind: "stage", day: next.day })}>Tag {next?.day ?? ""} →</button>
      </div>
      <Changed item={st} />
    </article>
  );
}

function PoiCard({ bundle, poi, cats, onSelect, edit, parking }: { bundle: TripBundle; poi: Poi; cats: Map<string, Cat>; onSelect: (s: Selection) => void; edit?: EditApi; parking?: ParkingState }) {
  const d = poiDay(bundle, poi);
  return (
    <article className="card">
      <CardHead edit={edit}>{poi.region ?? ""}{d ? ` · Tag ${d}` : poi.routeRelation ? ` · ${poi.routeRelation}` : ""}</CardHead>
      <h2>{poi.name}</h2>
      <div className="chips static">
        <span className={`chip on prio prio-${poi.priority}`}><span className={`dot prio-${poi.priority}`} />{poi.priority}</span>
        {poi.categories.map((k) => {
          const c = cats.get(k) ?? { ...FALLBACK, label: k };
          return <span key={k} className="chip on" style={{ "--c": c.color } as React.CSSProperties}><Icon name={c.icon} size={13} />{c.label}</span>;
        })}
        <DogChip v={poi.dogs} />
      </div>
      {poi.openingHours && <p className="facts"><span>Öffnungszeiten: {poi.openingHours}</span></p>}
      {poi.routeRelation && d && poi.routeRelation !== `Tag ${d}` && <p className="meta">{poi.routeRelation}</p>}
      {poi.note && <p className="note">{poi.note}</p>}
      <Links links={poi.links} lat={poi.lat} lon={poi.lon} />
      {parking && <ParkingBlock p={parking} />}
      {edit && bundle.stages.length > 0 && (
        <div className="quick">
          <span>Einplanen:</span>
          <select value={d ?? ""} disabled={edit.busy}
            onChange={(e) => edit.onCommit(planPoi(bundle, poi.id, e.target.value ? Number(e.target.value) : null, edit.by))}>
            <option value="">nicht eingeplant</option>
            {bundle.stages.map((st) => <option key={st.id} value={st.day}>Tag {st.day} – {st.title}</option>)}
          </select>
        </div>
      )}
      {d && <button className="btn ghost" onClick={() => onSelect({ kind: "stage", day: d })}>Zu Tag {d}</button>}
      <Changed item={poi} />
    </article>
  );
}

function StayCard({ bundle, stay: s, type, onSelect, edit }: { bundle: TripBundle; stay: Stay; type: Cat; onSelect: (s: Selection) => void; edit?: EditApi }) {
  const nights = bundle.stages.filter((st) => st.stayId === s.id).map((st) => st.day);
  const v = defaultVehicle(bundle.trip);
  const links = [...s.links];
  if (s.source.url && !links.some((l) => l.url === s.source.url)) links.unshift({ label: s.source.kind === "eigene" || s.source.kind === "andere" ? "Quelle" : SOURCE_LABEL[s.source.kind], url: s.source.url });
  return (
    <article className="card">
      <CardHead edit={edit}>{s.region ?? ""}{nights.length ? ` · Nacht ${nights.join(", ")}` : ""}</CardHead>
      <h2>{s.name}</h2>
      <div className="chips static">
        <span className="chip on" style={{ "--c": type.color } as React.CSSProperties}><Icon name={type.icon} size={13} />{s.type}</span>
        <DogChip v={s.dogs} />
        <span className={`chip status-${s.status}`}>{s.status === "offen" ? "geöffnet" : s.status === "geschlossen" ? "geschlossen" : "Öffnung unbekannt"}</span>
      </div>
      <div className="facts">
        {s.sourceRating != null && <span>★ {s.sourceRating.toFixed(1)}{s.sourceReviewCount ? ` (${s.sourceReviewCount} Bewertungen)` : ""}</span>}
        {s.ownRating != null && <span>eigene Wertung {"★".repeat(s.ownRating)}</span>}
        {s.price && <span>{s.price}</span>}
        {s.season && <span>Saison {s.season}</span>}
      </div>
      <AmenityRow stay={s} />
      {s.sizeWarning && <div className="warn-box">Für {String(v.lengthM).replace(".", ",")} m / {String(v.heightM).replace(".", ",")} m: {s.sizeWarning}</div>}
      {s.membership && <div className="warn-box">{s.membership}</div>}
      {s.note && <p className="note">{s.note}</p>}
      <p className="verified">
        {s.verified === "selbst" ? "Selbst geprüft." : s.verified === "web" ? "Im Web gegengeprüft." : "Angaben aus der Quelle, nicht gegengeprüft."}
      </p>
      <Links links={links} lat={s.lat} lon={s.lon} />
      {edit && bundle.stages.length > 0 && (
        <div className="quick">
          <span>Als Nacht für:</span>
          <select value="" disabled={edit.busy}
            onChange={(e) => e.target.value && edit.onCommit(setNight(bundle, Number(e.target.value), s.id, edit.by))}>
            <option value="">Tag wählen …</option>
            {bundle.stages.map((st) => {
              const cur = bundle.stays.find((x) => x.id === st.stayId);
              return <option key={st.id} value={st.day} disabled={st.stayId === s.id}>Tag {st.day} – {cur ? `statt ${cur.name}` : "noch offen"}</option>;
            })}
          </select>
          {nights.length > 0 && <button className="link-btn" onClick={() => edit.onCommit(nights.flatMap((n) => setNight(bundle, n, null, edit.by)))}>Nacht entfernen</button>}
        </div>
      )}
      {nights[0] && <button className="btn ghost" onClick={() => onSelect({ kind: "stage", day: nights[0]! })}>Zu Tag {nights[0]}</button>}
      <Changed item={s} />
    </article>
  );
}

/** Fahrzeugprofil der Etappe; mit mehreren Profilen direkt umschaltbar. */
function VehicleLine({ bundle, stage: st, edit }: Props & { stage: Stage }) {
  const v = stageVehicle(bundle, st);
  const def = defaultVehicle(bundle.trip);
  const pref = prefsText(v.prefs);
  if (bundle.trip.vehicles.length < 2 || !edit) {
    return <p className="meta vehicle-line"><Icon name="caravan" size={12} /> {v.name}{pref ? ` · ${pref}` : ""}</p>;
  }
  return (
    <div className="quick vehicle-line">
      <span><Icon name="caravan" size={13} /> Fahrzeug:</span>
      <select value={st.vehicleId ?? ""} disabled={edit.busy} aria-label="Fahrzeug dieser Etappe"
        onChange={(e) => edit.onCommit(setStageVehicle(bundle, st.day, e.target.value || null, edit.by))}>
        <option value="">Standard ({def.name})</option>
        {bundle.trip.vehicles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      {pref && <span className="meta">{pref}</span>}
    </div>
  );
}

/* ---------- Bausteine ---------- */

function CardHead({ edit, children }: { edit?: EditApi; children: React.ReactNode }) {
  return (
    <div className="card-head">
      <div className="card-kicker">{children}</div>
      {edit && <button className="btn ghost small" onClick={edit.onEdit}>Bearbeiten</button>}
    </div>
  );
}

function AmenityRow({ stay, small }: { stay: Stay; small?: boolean }) {
  return (
    <div className={`amen${small ? " small" : ""}`}>
      {AMENITIES.map(([k, label, icon]) => {
        const v = stay.amenities[k];
        const cls = v === true ? "yes" : v === false ? "no" : "unk";
        const txt = v === true ? label : v === false ? `kein(e) ${label}` : `${label} unbekannt`;
        if (small && v !== true) return null;
        return <span key={k} className={`am ${cls}`} title={txt}><Icon name={icon} size={small ? 12 : 14} />{!small && label}</span>;
      })}
    </div>
  );
}

function DogChip({ v }: { v: keyof typeof DOG_TEXT }) {
  return <span className={`chip dog dog-${v}`}><Icon name="dog" size={13} />{DOG_TEXT[v]}</span>;
}

function Links({ links, lat, lon }: { links: { label: string; url: string }[]; lat: number; lon: number }) {
  return (
    <div className="links">
      {links.map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer">{l.label}</a>)}
      {!links.some((l) => l.label.startsWith("Google Maps")) && (
        <a href={`https://www.google.com/maps/search/?api=1&query=${lat},${lon}`} target="_blank" rel="noreferrer">Google Maps</a>
      )}
    </div>
  );
}

function Changed({ item }: { item: { updatedAt: string; updatedBy: string } }) {
  const d = new Date(item.updatedAt);
  return <div className="changed">Geändert {isNaN(+d) ? item.updatedAt : d.toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })} von {item.updatedBy}</div>;
}

const PRIO_ORDER = { Must: 0, Should: 1, Could: 2 } as const;
function byPrioName(a: Poi, b: Poi) {
  return PRIO_ORDER[a.priority] - PRIO_ORDER[b.priority] || a.name.localeCompare(b.name, "de");
}

