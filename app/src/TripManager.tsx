import { useState } from "react";
import {
  DEFAULT_ROUTE_PREFS, ROUTE_PROVIDERS, PROVIDER_INFO, SourceKind, defaultVehicle, deleteSection, deleteVehicle, newTrip, patchTrip,
  prefsText, putSection, putVehicle, sectionDayText, sectionStages, sectionsOf, stageVehicle, vehicleTemplate,
  addSection, applyChanges, deletePet, putPet, tripPets, type Pet, restSectionName, sectionDays, sectionMoves, sectionMovesText, suggestedDays,
  type Change, type RoutePrefs, type RouteProviderId, type Trip, type TripBundle, type TripSection, type VehicleProfile,
} from "@trippa/shared/browser";
import { MAP_LABELS } from "./providers";
import { Choice, Field, Text } from "./Editor";
import { Icon } from "./icons";
import { fmtDate } from "./model";

const de = (n: number) => n.toLocaleString("de-DE");

export type ManagerTab = "trips" | "sections" | "vehicles" | "pets";

interface Props {
  tab: ManagerTab;
  onTab: (t: ManagerTab) => void;
  trips: Trip[];
  bundle: TripBundle | null;
  by: string;
  /** Fehlt, wenn nicht bearbeitet werden darf. */
  canEdit: boolean;
  busy: boolean;
  onClose: () => void;
  onOpenTrip: (id: string) => void;
  /** Neue Reise speichern und öffnen. */
  onCreate: (t: Trip) => Promise<boolean>;
  /** Aktuelle Reise mit allem löschen. */
  onDelete: (id: string) => Promise<boolean>;
  onCommit: (c: Change[]) => Promise<boolean>;
}

/** Dialog „Reisen & Fahrzeuge“: Reisen anlegen, wechseln, ändern, löschen; Fahrzeugprofile und Haustiere der offenen Reise pflegen. */
export function TripManager(p: Props) {
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div className="modal" role="dialog" aria-label="Reisen, Abschnitte, Fahrzeuge und Haustiere">
        <div className="modal-head">
          <nav className="tabs">
            <button className={`tab${p.tab === "trips" ? " on" : ""}`} onClick={() => p.onTab("trips")}>Reisen <span className="count">{p.trips.length}</span></button>
            <button className={`tab${p.tab === "sections" ? " on" : ""}`} onClick={() => p.onTab("sections")} disabled={!p.bundle}>
              Abschnitte <span className="count">{p.bundle ? sectionsOf(p.bundle.trip).length : 0}</span>
            </button>
            <button className={`tab${p.tab === "vehicles" ? " on" : ""}`} onClick={() => p.onTab("vehicles")} disabled={!p.bundle}>
              Fahrzeuge <span className="count">{p.bundle?.trip.vehicles.length ?? 0}</span>
            </button>
            <button className={`tab${p.tab === "pets" ? " on" : ""}`} onClick={() => p.onTab("pets")} disabled={!p.bundle}>
              Haustiere <span className="count">{p.bundle?.trip.pets?.length ?? 0}</span>
            </button>
          </nav>
          <button className="icon-btn close" onClick={p.onClose} aria-label="Schließen" title="Schließen (Esc)">×</button>
        </div>
        <div className="modal-body">
          {p.tab === "trips" || !p.bundle ? <TripsPane {...p} />
            : p.tab === "sections" ? <SectionsPane {...p} bundle={p.bundle} />
            : p.tab === "pets" ? <PetsPane {...p} bundle={p.bundle} />
            : <VehiclesPane {...p} bundle={p.bundle} />}
        </div>
      </div>
    </div>
  );
}

/* ---------- Reisen ---------- */

function TripsPane(p: Props) {
  const cur = p.bundle?.trip;
  const [creating, setCreating] = useState(p.trips.length === 0);
  return (
    <>
      <ul className="list trip-list">
        {p.trips.map((t) => (
          <li key={t.id} className={t.id === cur?.id ? "current" : ""} onClick={() => { if (t.id !== cur?.id) p.onOpenTrip(t.id); }}>
            <div className="grow">
              <div className="title">{t.name}{t.id === cur?.id && <span className="tag">offen</span>}</div>
              <div className="meta">{fmtDate(t.startDate)} – {fmtDate(t.endDate)} {t.startDate.slice(0, 4)} · {t.vehicles.map((v) => v.name).join(", ")}</div>
            </div>
            {t.id !== cur?.id && <button className="btn ghost small">Öffnen</button>}
          </li>
        ))}
      </ul>
      {p.canEdit && (creating
        ? <NewTripForm {...p} onDone={() => setCreating(false)} />
        : <button className="btn add-btn" onClick={() => setCreating(true)}>+ Neue Reise</button>)}
      {p.canEdit && p.bundle && <EditTripForm key={p.bundle.trip.id + p.bundle.trip.updatedAt} {...p} bundle={p.bundle} />}
    </>
  );
}

function NewTripForm(p: Props & { onDone: () => void }) {
  const [name, setName] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [copy, setCopy] = useState(true);
  const [err, setErr] = useState<string>();
  const tpl = p.bundle?.trip;
  async function create() {
    let t: Trip;
    try { t = newTrip({ name, startDate: start, endDate: end }, p.trips, p.by, copy ? tpl : undefined); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); return; }
    setErr(undefined);
    if (await p.onCreate(t)) p.onDone();
  }
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); create(); }}>
      <div className="card-kicker">Neue Reise</div>
      <Field label="Name"><Text value={name} onChange={setName} placeholder="z. B. Norwegen 2028" autoFocus /></Field>
      <div className="row">
        <Field label="Beginn"><input type="date" value={start} onChange={(e) => { setStart(e.target.value); if (!end || end < e.target.value) setEnd(e.target.value); }} /></Field>
        <Field label="Ende"><input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} /></Field>
      </div>
      {tpl && (
        <label className="check"><input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} />
          Fahrzeuge, Kategorien und Mitglieder von „{tpl.name}“ übernehmen</label>
      )}
      {err && <div className="form-error">{err}</div>}
      <div className="form-actions">
        <button type="submit" className="btn" disabled={p.busy}>{p.busy ? "Legt an …" : "Anlegen und öffnen"}</button>
        <button type="button" className="btn ghost" onClick={p.onDone} disabled={p.busy}>Abbrechen</button>
      </div>
    </form>
  );
}

function EditTripForm(p: Props & { bundle: TripBundle }) {
  const t = p.bundle.trip;
  const [name, setName] = useState(t.name);
  const [start, setStart] = useState(t.startDate);
  const [end, setEnd] = useState(t.endDate);
  const [note, setNote] = useState(t.note ?? "");
  const [err, setErr] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const dirty = name !== t.name || start !== t.startDate || end !== t.endDate || note !== (t.note ?? "");
  async function save() {
    let c: Change;
    try {
      if (!name.trim()) throw new Error("Bitte einen Namen eingeben.");
      c = patchTrip(p.bundle, { name: name.trim(), startDate: start, endDate: end, note: note.trim() || undefined }, p.by);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); return; }
    setErr(undefined);
    await p.onCommit([c]);
  }
  const b = p.bundle;
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="card-kicker">Offene Reise bearbeiten</div>
      <Field label="Name"><Text value={name} onChange={setName} /></Field>
      <div className="row">
        <Field label="Beginn"><input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Ende"><input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} /></Field>
      </div>
      <Field label="Notiz"><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <p className="field-hint">Ein neuer Beginn verschiebt die Daten der Etappen nicht.</p>
      {err && <div className="form-error">{err}</div>}
      <div className="form-actions">
        <button type="submit" className="btn" disabled={p.busy || !dirty}>Speichern</button>
        <span className="spacer" />
        {confirm
          ? <>
            <button type="button" className="btn ghost" onClick={() => setConfirm(false)}>Nein</button>
            <button type="button" className="btn danger" disabled={p.busy} onClick={() => p.onDelete(t.id)}
              title={`${b.stages.length} Etappen, ${b.stays.length} Plätze und ${b.pois.length} Sehenswürdigkeiten werden mitgelöscht`}>
              Ja, „{t.name}“ löschen
            </button>
          </>
          : <button type="button" className="btn ghost danger-text" onClick={() => setConfirm(true)}>Reise löschen …</button>}
      </div>
      {confirm && <p className="field-hint bad">Löscht die Reise mit {b.stages.length} Etappen, {b.stays.length} Plätzen und {b.pois.length} Sehenswürdigkeiten. Das lässt sich nicht rückgängig machen (Sicherung: <code>npm run backup</code>).</p>}
    </form>
  );
}

/* ---------- Abschnitte ---------- */

type Where = "before" | "day" | "after";
type SectionValues = {
  id?: string; name: string; where: Where; startDay: string; days: string; restName: string; countries: string; map: string;
  routeProviders: RouteProviderId[]; staySources: TripSection["staySources"];
};

const toSectionValues = (b: TripBundle, s?: TripSection, where: Where = "day", startDay = 1): SectionValues => ({
  id: s?.id, name: s?.name ?? "", where, startDay: String(s ? (sectionDays(b.trip, s.id)?.from ?? s.startDay) : startDay),
  days: String(where === "day" ? 1 : suggestedDays(b, where)), restName: restSectionName(b.trip),
  countries: (s?.countries ?? []).join(", "), map: s?.map ?? "", routeProviders: [...(s?.routeProviders ?? [])], staySources: [...(s?.staySources ?? [])],
});

const dayRange = (a: number, z: number) => (a === z ? `Tag ${a}` : `Tag ${a}–${z}`);
const newDays = (a: number, z: number) => `${dayRange(a, z)} ${a === z ? "kommt" : "kommen"} neu dazu`;
const dateRange = (a?: string, z?: string) => (a === z ? fmtDate(a) : `${fmtDate(a)} – ${fmtDate(z)}`);

/** Abschnitte der offenen Reise: anlegen (auch als An- oder Rückreise mit neuen Tagen), bearbeiten, löschen. */
function SectionsPane(p: Props & { bundle: TripBundle }) {
  const b = p.bundle;
  const all = sectionsOf(b.trip);
  const [draft, setDraft] = useState<SectionValues | null>(null);
  const days = b.stages.map((s) => s.day);
  const nextDay = Math.min(Math.max(...all.map((s) => s.startDay), 0) + 1, Math.max(...days, 1));
  // Reisezeitraum passt nicht zu den Daten der Etappen?
  const dates = b.stages.map((s) => s.date).filter((d): d is string => !!d).sort();
  const outside = dates.length > 0 && (dates[0]! < b.trip.startDate || dates.at(-1)! > b.trip.endDate);
  return (
    <>
      <p className="field-hint">
        Abschnitte unterteilen die Reise lückenlos, z. B. Anreise, Länder und Rückreise. Jeder beginnt an seinem ersten Tag und reicht bis zum
        nächsten; der erste beginnt an Tag 1. In der Titelleiste wird zwischen gesamter Reise und einem Abschnitt umgeschaltet.
        Karte, Routing-Anbieter und Platzquellen gelten nur für den Abschnitt; ohne Angabe gilt die Einstellung der Reise.
      </p>
      {outside && (
        <div className="field-hint bad">
          Die Etappen reichen von {fmtDate(dates[0])} bis {fmtDate(dates.at(-1))}, die Reise ist von {fmtDate(b.trip.startDate)} bis {fmtDate(b.trip.endDate)} eingetragen.{" "}
          {p.canEdit && <button className="link-btn" disabled={p.busy} onClick={() => p.onCommit([patchTrip(b, {
            startDate: dates[0]! < b.trip.startDate ? dates[0]! : b.trip.startDate, endDate: dates.at(-1)! > b.trip.endDate ? dates.at(-1)! : b.trip.endDate,
          }, p.by)])}>Reisezeitraum anpassen</button>}
        </div>
      )}
      <ul className="list section-list">
        {all.map((s) => (
          <li key={s.id} className={draft?.id === s.id ? "current" : ""} onClick={() => p.canEdit && setDraft(toSectionValues(b, s))}>
            <span className="pin" style={{ background: "var(--moss)" }}><Icon name="flag" size={13} color="#fff" /></span>
            <div className="grow">
              <div className="title">{s.name}{s.countries.length > 0 && <span className="tag">{s.countries.join(" · ")}</span>}</div>
              <div className="meta">{sectionDayText(b, s.id)} · {sectionStages(b, s.id).length} Etappe{sectionStages(b, s.id).length === 1 ? "" : "n"}</div>
              <div className="meta">
                Karte: {s.map ? MAP_LABELS.find(([id]) => id === s.map)?.[1] ?? s.map : "wie Reise"}
                {" · "}Routing: {s.routeProviders?.length ? s.routeProviders.map((x) => PROVIDER_INFO[x].label).join(", ") : "alle"}
                {s.staySources?.length ? ` · Plätze: ${s.staySources.join(", ")}` : ""}
              </div>
            </div>
            {p.canEdit && <button className="btn ghost small">Bearbeiten</button>}
          </li>
        ))}
      </ul>
      {p.canEdit && !draft && (
        <div className="row wrap">
          <button className="btn small" onClick={() => setDraft({ ...toSectionValues(b, undefined, "before"), name: "Anreise" })}>+ Anreise davor</button>
          <button className="btn small" onClick={() => setDraft(toSectionValues(b, undefined, "day", all.length ? nextDay : Math.min(2, Math.max(...days, 1))))}>+ Abschnitt ab einem Tag</button>
          <button className="btn small" onClick={() => setDraft({ ...toSectionValues(b, undefined, "after"), name: "Rückreise" })}>+ Rückreise danach</button>
        </div>
      )}
      {draft && <SectionForm {...p} bundle={b} v={draft} onChange={setDraft} onDone={() => setDraft(null)} />}
    </>
  );
}

function SectionForm(p: Props & { bundle: TripBundle; v: SectionValues; onChange: (v: SectionValues) => void; onDone: () => void }) {
  const { v, bundle: b } = p;
  const set = (x: Partial<SectionValues>) => p.onChange({ ...v, ...x });
  const [err, setErr] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const toggle = <T,>(list: T[], x: T): T[] => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  const all = sectionsOf(b.trip);
  const isFirst = !!v.id && all[0]?.id === v.id;
  const firstSplit = !v.id && all.length === 0 && b.stages.length > 0 && !(v.where === "day" && v.startDay === "1");

  function changes(): Change[] {
    const fields = {
      name: v.name, countries: v.countries.split(/[,; ]+/).filter(Boolean),
      ...(v.map ? { map: v.map } : {}),
      routeProviders: v.routeProviders.length ? v.routeProviders : undefined,
      staySources: v.staySources?.length ? v.staySources : undefined,
      restName: v.restName,
    };
    if (v.id) return [putSection(b, { ...fields, id: v.id, startDay: Number(v.startDay) }, p.by)];
    return addSection(b, { ...fields, where: v.where, startDay: Number(v.startDay), days: Number(v.days) }, p.by);
  }

  // Vorschau: was sich durch das Speichern ändert (Tage, Reisezeitraum, Abschnittsgrenzen)
  let preview: string[] = [];
  try {
    const nb = applyChanges(b, changes());
    const n = Number(v.days), last = Math.max(0, ...b.stages.map((s) => s.day));
    if (!v.id && v.where === "before") {
      if (last) preview.push(`Die bisherigen Tage 1–${last} werden Tag ${n + 1}–${last + n}; ihre Daten bleiben.`);
      preview.push(`${newDays(1, n)} (${dateRange(nb.stages[0]?.date, nb.stages[n - 1]?.date)}).`);
    } else if (!v.id && v.where === "after") {
      preview.push(`${newDays(last + 1, last + n)} (${dateRange(nb.stages.at(-n)?.date, nb.stages.at(-1)?.date)}).`);
    } else {
      preview = sectionMovesText(sectionMoves(b.stages.map((s) => s.day), b.trip, nb.trip)).filter((t) => !t.includes("von –"));
    }
    if (nb.trip.startDate !== b.trip.startDate) preview.push(`Reisebeginn rückt auf ${fmtDate(nb.trip.startDate)} ${nb.trip.startDate.slice(0, 4)}.`);
    if (nb.trip.endDate !== b.trip.endDate) preview.push(`Reiseende rückt auf ${fmtDate(nb.trip.endDate)} ${nb.trip.endDate.slice(0, 4)}.`);
    if (firstSplit) {
      const rest = sectionsOf(nb.trip).find((x) => x.name === (v.restName.trim() || restSectionName(b.trip)));
      const r = rest && sectionDays(nb.trip, rest.id);
      const to = r && (r.to ?? Math.max(...nb.stages.map((s) => s.day)));
      if (r) preview.push(`${dayRange(r.from, to!)} ${r.from === to ? "wird" : "werden"} Abschnitt „${rest!.name}“.`);
    }
  } catch { /* Fehler zeigt erst „Speichern“ */ }

  async function save() {
    let c: Change[];
    try { c = changes(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); return; }
    setErr(undefined);
    if (await p.onCommit(c)) p.onDone();
  }
  async function del() {
    if (!v.id) return;
    try { if (await p.onCommit([deleteSection(b, v.id, p.by)])) p.onDone(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }
  const kicker = v.id ? "Abschnitt bearbeiten" : v.where === "before" ? "Neuer Abschnitt vor der Reise" : v.where === "after" ? "Neuer Abschnitt nach der Reise" : "Neuer Abschnitt";
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="card-kicker">{kicker}</div>
      <div className="row">
        <Field label="Name"><Text value={v.name} onChange={(name) => set({ name })} placeholder="z. B. Frankreich" autoFocus={!v.id} /></Field>
        <Field label="Länder" hint="Kürzel, z. B. FR, ES"><Text value={v.countries} onChange={(countries) => set({ countries })} placeholder="FR" /></Field>
      </div>
      {!v.id && (
        <Field label="Lage">
          <Choice value={v.where} onChange={(where) => set({ where, days: String(where === "day" ? v.days : suggestedDays(b, where)) })}
            options={[["before", "vor Tag 1 (neue Tage)"], ["day", "ab einem Tag"], ["after", "nach dem letzten Tag (neue Tage)"]]} />
        </Field>
      )}
      {!v.id && v.where !== "day" ? (
        <Field label="Neue Tage" hint={v.where === "before" ? "leere Etappen vor der Reise; die Reise beginnt entsprechend früher" : "leere Etappen am Ende; das Reiseende wird bei Bedarf verlängert"}>
          <input type="number" min={1} max={60} value={v.days} onChange={(e) => set({ days: e.target.value })} />
        </Field>
      ) : (
        <Field label="Erster Tag" hint={isFirst ? "Der erste Abschnitt beginnt immer an Tag 1." : "reicht bis zum Tag vor dem nächsten Abschnitt"}>
          <select value={isFirst ? "1" : v.startDay} disabled={isFirst} onChange={(e) => set({ startDay: e.target.value })}>
            {(b.stages.length ? b.stages : [{ id: "tag-1", day: 1, title: "Tag 1" }]).map((st) => (
              <option key={st.id} value={st.day}>Tag {st.day} – {st.title}</option>
            ))}
          </select>
        </Field>
      )}
      {firstSplit && (
        <Field label="Name für die übrigen Tage" hint="Jeder Tag liegt in einem Abschnitt; die bisherigen Tage werden dieser Abschnitt.">
          <Text value={v.restName} onChange={(restName) => set({ restName })} />
        </Field>
      )}
      {preview.length > 0 && <ul className="field-hint preview">{preview.map((t) => <li key={t}>{t}</li>)}</ul>}
      <Field label="Karte" hint="für diesen Abschnitt">
        <select value={v.map} onChange={(e) => set({ map: e.target.value })}>
          <option value="">wie die Reise</option>
          {MAP_LABELS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </Field>
      <Field label="Routing-Anbieter" hint={v.routeProviders.length ? undefined : "keiner gewählt = alle"}>
        <div className="row wrap">
          {ROUTE_PROVIDERS.map((x) => (
            <label key={x} className="check">
              <input type="checkbox" checked={v.routeProviders.includes(x)} onChange={() => set({ routeProviders: toggle(v.routeProviders, x) })} />
              {PROVIDER_INFO[x].label}
            </label>
          ))}
        </div>
      </Field>
      <Field label="Quellen für Plätze" hint={v.staySources?.length ? "bevorzugt bei der Suche (KI-Agent)" : "keine gewählt = alle"}>
        <div className="row wrap">
          {SourceKind.options.map((x) => (
            <label key={x} className="check">
              <input type="checkbox" checked={!!v.staySources?.includes(x)} onChange={() => set({ staySources: toggle(v.staySources ?? [], x) })} />
              {x}
            </label>
          ))}
        </div>
      </Field>
      {err && <div className="form-error">{err}</div>}
      <div className="form-actions">
        <button type="submit" className="btn" disabled={p.busy}>{p.busy ? "Speichert …" : "Speichern"}</button>
        <button type="button" className="btn ghost" onClick={p.onDone} disabled={p.busy}>Abbrechen</button>
        <span className="spacer" />
        {v.id && (confirm
          ? <button type="button" className="btn danger" onClick={del} disabled={p.busy}>Wirklich löschen?</button>
          : <button type="button" className="btn ghost danger-text" onClick={() => setConfirm(true)}>Löschen</button>)}
      </div>
      {confirm && <p className="field-hint">Nur der Abschnitt wird gelöscht, die Etappen bleiben. Sie gehören danach zum {isFirst ? "nächsten" : "vorigen"} Abschnitt.</p>}
    </form>
  );
}

/* ---------- Fahrzeuge ---------- */

type VehicleValues = {
  id?: string; name: string; lengthM: string; lengthWithRackM: string; heightM: string; widthM: string;
  weightT: string; lightWeightT: string; dog: boolean; prefs: RoutePrefs; makeDefault: boolean;
};

const str = (n?: number) => (n == null ? "" : String(n).replace(".", ","));
function toValues(v: Omit<VehicleProfile, "id"> & { id?: string }, isDefault: boolean): VehicleValues {
  return {
    id: v.id, name: v.name, lengthM: str(v.lengthM), lengthWithRackM: str(v.lengthWithRackM), heightM: str(v.heightM), widthM: str(v.widthM),
    weightT: str(v.weightT), lightWeightT: str(v.lightWeightT), dog: v.dog, prefs: { ...DEFAULT_ROUTE_PREFS, ...v.prefs }, makeDefault: isDefault,
  };
}

/** Vorlagen für neue Profile, nach den Beispielen „WoMo groß, bevorzuge Highway“ und „4x4 klein, auch Offroad“. */
const PRESETS: { label: string; v: Partial<VehicleValues> }[] = [
  { label: "WoMo groß · Autobahn bevorzugen", v: { name: "WoMo groß", lengthM: "7,5", lengthWithRackM: "8", heightM: "3", widthM: "2,35", weightT: "4,4", lightWeightT: "3,5", prefs: { highways: "bevorzugen", unpaved: "meiden", avoidTolls: false, avoidFerries: false } } },
  { label: "4x4 klein · auch Offroad", v: { name: "4x4 klein", lengthM: "5,9", lengthWithRackM: "", heightM: "2,8", widthM: "2,1", weightT: "3,5", lightWeightT: "", prefs: { highways: "normal", unpaved: "nutzen", avoidTolls: false, avoidFerries: false } } },
];

function VehiclesPane(p: Props & { bundle: TripBundle }) {
  const b = p.bundle;
  const def = defaultVehicle(b.trip);
  const [draft, setDraft] = useState<VehicleValues | null>(null);
  const uses = (id: string) => b.stages.filter((s) => stageVehicle(b, s).id === id).length;
  return (
    <>
      <p className="field-hint">Jede Etappe fährt mit einem Profil (Standard oder im Etappen-Formular gewählt). Maße und Wünsche gehen ins Routing; bei Änderungen werden betroffene Routen „veraltet“.</p>
      <ul className="list vehicle-list">
        {b.trip.vehicles.map((v) => (
          <li key={v.id} className={draft?.id === v.id ? "current" : ""} onClick={() => p.canEdit && setDraft(toValues(v, v.id === def.id))}>
            <span className="pin" style={{ background: "var(--sea)" }}><Icon name="caravan" size={13} color="#fff" /></span>
            <div className="grow">
              <div className="title">{v.name}{v.id === def.id && <span className="tag">Standard</span>}</div>
              <div className="meta">
                {de(v.lengthM)}{v.lengthWithRackM ? ` (${de(v.lengthWithRackM)})` : ""} m lang · {de(v.heightM)} m hoch{v.widthM ? ` · ${de(v.widthM)} m breit` : ""} · {de(v.weightT)} t{v.lightWeightT ? ` / ${de(v.lightWeightT)} t` : ""}
              </div>
              {prefsText(v.prefs) && <div className="meta">{prefsText(v.prefs)}</div>}
              <div className="meta">{uses(v.id)} von {b.stages.length} Etappen</div>
            </div>
            {p.canEdit && <button className="btn ghost small">Bearbeiten</button>}
          </li>
        ))}
      </ul>
      {p.canEdit && !draft && (
        <div className="row wrap">
          <button className="btn small" onClick={() => setDraft({ ...toValues(vehicleTemplate(b), false), id: undefined })}>+ Neues Fahrzeug</button>
          {PRESETS.map((x) => (
            <button key={x.label} className="btn ghost small" onClick={() => setDraft({ ...toValues(vehicleTemplate(b), false), ...x.v, id: undefined, dog: def.dog })}>+ {x.label}</button>
          ))}
        </div>
      )}
      {draft && <VehicleForm {...p} v={draft} onChange={setDraft} onDone={() => setDraft(null)} canDelete={b.trip.vehicles.length > 1 && !!draft.id} />}
    </>
  );
}

const num = (label: string, v: string, required: boolean) => {
  const t = v.trim().replace(",", ".");
  if (!t) { if (required) throw new Error(`Bitte ${label} angeben.`); return undefined; }
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${label}: „${v}“ ist keine positive Zahl.`);
  return n;
};

function VehicleForm(p: Props & { bundle: TripBundle; v: VehicleValues; onChange: (v: VehicleValues) => void; onDone: () => void; canDelete: boolean }) {
  const { v } = p;
  const set = (x: Partial<VehicleValues>) => p.onChange({ ...v, ...x });
  const setPref = (x: Partial<RoutePrefs>) => set({ prefs: { ...v.prefs, ...x } });
  const [err, setErr] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  async function save() {
    let c: Change;
    try {
      const prof = {
        ...(v.id ? { id: v.id } : {}), name: v.name,
        lengthM: num("die Länge", v.lengthM, true)!, heightM: num("die Höhe", v.heightM, true)!, weightT: num("das zulässige Gesamtgewicht", v.weightT, true)!,
        lengthWithRackM: num("Länge mit Träger", v.lengthWithRackM, false), widthM: num("Breite", v.widthM, false), lightWeightT: num("Leichtgewicht", v.lightWeightT, false),
        dog: v.dog, prefs: v.prefs,
      };
      c = putVehicle(p.bundle, JSON.parse(JSON.stringify(prof)), p.by, v.makeDefault);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); return; }
    setErr(undefined);
    if (await p.onCommit([c])) p.onDone();
  }
  async function del() {
    if (!v.id) return;
    try { if (await p.onCommit(deleteVehicle(p.bundle, v.id, p.by))) p.onDone(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }
  const isDefault = !!v.id && v.id === defaultVehicle(p.bundle.trip).id;
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="card-kicker">{v.id ? "Fahrzeug bearbeiten" : "Neues Fahrzeug"}</div>
      <Field label="Name"><Text value={v.name} onChange={(name) => set({ name })} placeholder="z. B. WoMo groß" autoFocus={!v.id} /></Field>
      <div className="row">
        <Field label="Länge (m)"><Text value={v.lengthM} onChange={(lengthM) => set({ lengthM })} inputMode="decimal" /></Field>
        <Field label="mit Träger"><Text value={v.lengthWithRackM} onChange={(lengthWithRackM) => set({ lengthWithRackM })} inputMode="decimal" placeholder="–" /></Field>
        <Field label="Höhe (m)"><Text value={v.heightM} onChange={(heightM) => set({ heightM })} inputMode="decimal" /></Field>
        <Field label="Breite (m)"><Text value={v.widthM} onChange={(widthM) => set({ widthM })} inputMode="decimal" placeholder="2,6" /></Field>
      </div>
      <div className="row">
        <Field label="zul. Gesamtgewicht (t)"><Text value={v.weightT} onChange={(weightT) => set({ weightT })} inputMode="decimal" /></Field>
        <Field label="Leichtgewicht (t)" hint="zweite, gestrichelte Route"><Text value={v.lightWeightT} onChange={(lightWeightT) => set({ lightWeightT })} inputMode="decimal" placeholder="3,5" /></Field>
      </div>
      <Field label="Autobahn und Schnellstraßen">
        <Choice value={v.prefs.highways} onChange={(highways) => setPref({ highways })}
          options={[["bevorzugen", "bevorzugen"], ["normal", "normal"], ["meiden", "meiden"]]} />
      </Field>
      <Field label="Unbefestigte Wege" hint={v.prefs.unpaved === "nutzen" ? "Stadia nimmt auch Feld- und Waldwege; HERE und Google kennen das nicht." : undefined}>
        <Choice value={v.prefs.unpaved} onChange={(unpaved) => setPref({ unpaved })}
          options={[["meiden", "meiden"], ["normal", "normal"], ["nutzen", "auch Offroad"]]} />
      </Field>
      <div className="row wrap">
        <label className="check"><input type="checkbox" checked={v.prefs.avoidTolls} onChange={(e) => setPref({ avoidTolls: e.target.checked })} /> Maut meiden</label>
        <label className="check"><input type="checkbox" checked={v.prefs.avoidFerries} onChange={(e) => setPref({ avoidFerries: e.target.checked })} /> Fähren meiden</label>
      </div>
      <label className="check"><input type="checkbox" checked={v.makeDefault} disabled={isDefault} onChange={(e) => set({ makeDefault: e.target.checked })} /> Standard der Reise (für Etappen ohne eigene Wahl)</label>
      {err && <div className="form-error">{err}</div>}
      <div className="form-actions">
        <button type="submit" className="btn" disabled={p.busy}>{p.busy ? "Speichert …" : "Speichern"}</button>
        <button type="button" className="btn ghost" onClick={p.onDone} disabled={p.busy}>Abbrechen</button>
        <span className="spacer" />
        {p.canDelete && (confirm
          ? <button type="button" className="btn danger" onClick={del} disabled={p.busy}>Wirklich löschen?</button>
          : <button type="button" className="btn ghost danger-text" onClick={() => setConfirm(true)}>Löschen</button>)}
      </div>
      {confirm && <p className="field-hint">Etappen mit diesem Fahrzeug fahren danach mit dem Standard.</p>}
    </form>
  );
}

/* ---------- Haustiere ---------- */

type PetValues = { id?: string; species: Pet["species"]; name: string; breed: string; weightKg: string };
const SPECIES: [Pet["species"], string][] = [["hund", "Hund"], ["katze", "Katze"]];

/** Haustiere der Reise: Art, Rasse und Gewicht steuern die Hinweise zu Einreise und Fähren in der Landesinfo. */
function PetsPane(p: Props & { bundle: TripBundle }) {
  const b = p.bundle;
  const pets = tripPets(b.trip);
  const implicit = pets.length === 1 && pets[0]!.implicit;
  const [draft, setDraft] = useState<PetValues | null>(null);
  const edit = (x: Pet) => setDraft({ id: x.id, species: x.species, name: x.name, breed: x.breed ?? "", weightKg: str(x.weightKg) });
  return (
    <>
      <p className="field-hint">Art, Rasse und Gewicht entscheiden über Einreiseregeln (z. B. verbotene Hundetypen, Kategorie-Hunde in Frankreich) und Fährbedingungen. Die Landesinfo zeigt passende Hinweise und Aufgaben.</p>
      {implicit && <p className="field-hint"><b>Bisher steht nur „mit Hund“ am Fahrzeug.</b> Trag den Hund mit Rasse und Gewicht ein, dann passen die Hinweise genauer.</p>}
      {!implicit && pets.length === 0 && <p className="empty">Keine Haustiere auf dieser Reise.</p>}
      {!implicit && pets.length > 0 && (
        <ul className="list pet-list">
          {pets.map((x) => (
            <li key={x.id} className={draft?.id === x.id ? "current" : ""} onClick={() => p.canEdit && edit(x)}>
              <span className="pin" style={{ background: "var(--sea)" }}><Icon name={x.species === "hund" ? "dog" : "cat"} size={13} color="#fff" /></span>
              <div className="grow">
                <div className="title">{x.name}</div>
                <div className="meta">{x.species === "hund" ? "Hund" : "Katze"}{x.breed ? ` · ${x.breed}` : ""}{x.weightKg ? ` · ${de(x.weightKg)} kg` : ""}</div>
              </div>
              {p.canEdit && <button className="btn ghost small">Bearbeiten</button>}
            </li>
          ))}
        </ul>
      )}
      {p.canEdit && !draft && (
        <div className="row wrap">
          <button className="btn small" onClick={() => setDraft({ species: "hund", name: "", breed: "", weightKg: "" })}>+ Hund</button>
          <button className="btn ghost small" onClick={() => setDraft({ species: "katze", name: "", breed: "", weightKg: "" })}>+ Katze</button>
        </div>
      )}
      {draft && <PetForm {...p} v={draft} onChange={setDraft} onDone={() => setDraft(null)} />}
    </>
  );
}

function PetForm(p: Props & { bundle: TripBundle; v: PetValues; onChange: (v: PetValues) => void; onDone: () => void }) {
  const { v } = p;
  const set = (x: Partial<PetValues>) => p.onChange({ ...v, ...x });
  const [err, setErr] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  async function save() {
    let c: Change;
    try {
      c = putPet(p.bundle, JSON.parse(JSON.stringify({
        ...(v.id ? { id: v.id } : {}), species: v.species, name: v.name, breed: v.breed, weightKg: num("das Gewicht", v.weightKg, false),
      })), p.by);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); return; }
    setErr(undefined);
    if (await p.onCommit([c])) p.onDone();
  }
  async function del() {
    if (!v.id) return;
    try { if (await p.onCommit([deletePet(p.bundle, v.id, p.by)])) p.onDone(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="card-kicker">{v.id ? "Haustier bearbeiten" : "Neues Haustier"}</div>
      <Field label="Art"><Choice value={v.species} options={SPECIES} onChange={(species) => set({ species })} /></Field>
      <Field label="Name"><Text value={v.name} onChange={(name) => set({ name })} placeholder="z. B. Bello" autoFocus={!v.id} /></Field>
      <div className="row">
        <Field label="Rasse" hint="auch Mischung, z. B. „Labrador-Mix“"><Text value={v.breed} onChange={(breed) => set({ breed })} placeholder="–" /></Field>
        <Field label="Gewicht (kg)"><Text value={v.weightKg} onChange={(weightKg) => set({ weightKg })} inputMode="decimal" placeholder="–" /></Field>
      </div>
      {err && <div className="form-error">{err}</div>}
      <div className="form-actions">
        <button type="submit" className="btn" disabled={p.busy}>{p.busy ? "Speichert …" : "Speichern"}</button>
        <button type="button" className="btn ghost" onClick={p.onDone} disabled={p.busy}>Abbrechen</button>
        <span className="spacer" />
        {v.id && (confirm
          ? <button type="button" className="btn danger" onClick={del} disabled={p.busy}>Wirklich löschen?</button>
          : <button type="button" className="btn ghost danger-text" onClick={() => setConfirm(true)}>Löschen</button>)}
      </div>
    </form>
  );
}
