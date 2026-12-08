import { useMemo, useState } from "react";
import {
  SOURCE_LABEL, SourceKind, applyChanges, captureMergePatch, captureStayFields, defaultVehicle, distanceKm, newPoi, newStage, newStay, patchItem, planPoi, remove, setNight,
  type Change, type Poi, type SiteCapture, type Stage, type Stay, type TripBundle,
} from "@trippa/shared/browser";
import { Icon } from "./icons";
import { AMENITIES, PRIOS, type AmenityKey } from "./model";

/** Was gerade bearbeitet wird. Ohne `id` ist es ein neuer Eintrag. */
export type Draft =
  | { kind: "pois"; id?: string; values: PoiValues }
  | { kind: "stays"; id?: string; values: StayValues }
  | { kind: "stages"; id: string; values: StageValues };

type LinkV = { label: string; url: string };
export interface PoiValues {
  name: string; lat: string; lon: string; categories: string[]; priority: Poi["priority"]; dogs: Poi["dogs"];
  region: string; day: string; routeRelation: string; openingHours: string; note: string; links: LinkV[];
}
export interface StayValues {
  name: string; lat: string; lon: string; type: string; sourceKind: Stay["source"]["kind"]; sourceId: string; sourceUrl: string;
  region: string; amenities: Record<AmenityKey, boolean | null>; dogs: Stay["dogs"]; status: Stay["status"];
  season: string; price: string; sizeWarning: string; sizeWarningShort: string; membership: string;
  ownRating: number | null; verified: Stay["verified"]; note: string; links: LinkV[];
  /** Tag, für den der Platz Nachtplatz werden soll; leer = nichts ändern */
  night: string;
}
export interface StageValues {
  title: string; date: string; km: string; driveTime: string; optional: boolean; note: string; stayId: string; poiIds: string[];
  /** leer = Standardprofil der Reise */
  vehicleId: string;
}

const s = (v: unknown) => (v == null ? "" : String(v));
const fmtCoord = (n: number) => n.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");

export function poiDraft(b: TripBundle, p?: Poi, at?: [number, number]): Draft {
  return {
    kind: "pois", id: p?.id,
    values: {
      name: s(p?.name), lat: p ? fmtCoord(p.lat) : at ? fmtCoord(at[1]) : "", lon: p ? fmtCoord(p.lon) : at ? fmtCoord(at[0]) : "",
      categories: p?.categories ?? [], priority: p?.priority ?? "Should", dogs: p?.dogs ?? "unklar",
      region: s(p?.region), day: s(p?.day ?? b.stages.find((st) => p && st.poiIds.includes(p.id))?.day),
      routeRelation: s(p?.routeRelation), openingHours: s(p?.openingHours), note: s(p?.note), links: p?.links ?? [],
    },
  };
}

export function stayDraft(b: TripBundle, x?: Stay, at?: [number, number]): Draft {
  return {
    kind: "stays", id: x?.id,
    values: {
      name: s(x?.name), lat: x ? fmtCoord(x.lat) : at ? fmtCoord(at[1]) : "", lon: x ? fmtCoord(x.lon) : at ? fmtCoord(at[0]) : "",
      type: x?.type ?? b.trip.stayTypes[0]?.key ?? "", sourceKind: x?.source.kind ?? "eigene", sourceId: s(x?.source.id), sourceUrl: s(x?.source.url),
      region: s(x?.region),
      amenities: { power: null, water: null, disposal: null, wc: null, shower: null, ...(x?.amenities ?? {}) },
      dogs: x?.dogs ?? "unklar", status: x?.status ?? "unbekannt", season: s(x?.season), price: s(x?.price),
      sizeWarning: s(x?.sizeWarning), sizeWarningShort: s(x?.sizeWarningShort), membership: s(x?.membership),
      ownRating: x?.ownRating ?? null, verified: x?.verified ?? "selbst", note: s(x?.note), links: x?.links ?? [],
      night: "",
    },
  };
}

/**
 * Formular für einen aus einem Portal übernommenen Platz. Mit `dup` wird der vorhandene Platz bearbeitet und
 * nur um fehlende Angaben ergänzt (eigene Angaben bleiben), sonst ein neuer Platz vorausgefüllt.
 */
export function captureDraft(b: TripBundle, c: SiteCapture, dup?: Stay): Draft {
  if (dup) return stayDraft(b, { ...dup, ...captureMergePatch(dup, c) } as Stay);
  const f = captureStayFields(b, c) as Partial<Stay>;
  const d = stayDraft(b, undefined, f.lat != null && f.lon != null ? [f.lon, f.lat] : undefined);
  if (d.kind !== "stays") return d;
  d.values = {
    ...d.values, name: s(f.name), type: s(f.type), sourceKind: f.source!.kind, sourceId: s(f.source!.id), sourceUrl: s(f.source!.url),
    amenities: { ...d.values.amenities, ...f.amenities }, dogs: f.dogs ?? "unklar", price: s(f.price), note: s(f.note), verified: "quelle",
  };
  return d;
}

export function stageDraft(st: Stage): Draft {
  return {
    kind: "stages", id: st.id,
    values: {
      title: st.title, date: s(st.date), km: s(st.km), driveTime: s(st.driveTime), optional: st.optional,
      note: s(st.note), stayId: s(st.stayId), poiIds: st.poiIds, vehicleId: s(st.vehicleId),
    },
  };
}

/** Eine neue Etappe als Änderung (für den Knopf „+ Etappe“). */
export function addStage(b: TripBundle, by: string): Change[] {
  return [{ op: "put", kind: "stages", item: newStage(b, by) }];
}

/* ---------- Werte → Änderungen ---------- */

const num = (v: string) => {
  const t = v.trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  if (Number.isNaN(n)) throw new Error(`„${v}“ ist keine Zahl.`);
  return n;
};
const txt = (v: string) => (v.trim() ? v.trim() : null);
const links = (l: LinkV[]) => l.filter((x) => x.url.trim()).map((x) => ({ label: x.label.trim() || "Link", url: x.url.trim() }));

/** Position prüfen: beide Zahlen nötig. */
function pos(lat: string, lon: string) {
  const la = num(lat), lo = num(lon);
  if (la == null || lo == null) throw new Error("Bitte eine Position setzen (Klick in die Karte oder Koordinaten eingeben).");
  return { lat: la, lon: lo };
}

/** Für neue Einträge: leere Felder weglassen statt null. */
const dropNull = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));

export function draftToChanges(b: TripBundle, d: Draft, by: string): Change[] {
  if (d.kind === "pois") {
    const v = d.values;
    if (!v.name.trim()) throw new Error("Bitte einen Namen eingeben.");
    if (!v.categories.length) throw new Error("Bitte mindestens eine Kategorie wählen.");
    const fields = {
      name: v.name.trim(), ...pos(v.lat, v.lon), categories: v.categories, priority: v.priority, dogs: v.dogs,
      region: txt(v.region), routeRelation: txt(v.routeRelation), openingHours: txt(v.openingHours), note: txt(v.note), links: links(v.links),
    };
    const first: Change = d.id ? patchItem(b, "pois", d.id, fields, by) : { op: "put", kind: "pois", item: newPoi(b, dropNull(fields), by) };
    const b2 = applyChanges(b, [first]);
    const day = v.day ? Number(v.day) : null;
    return [first, ...planPoi(b2, (first as { item: Poi }).item.id, day, by)];
  }
  if (d.kind === "stays") {
    const v = d.values;
    if (!v.name.trim()) throw new Error("Bitte einen Namen eingeben.");
    const p4nId = v.sourceKind === "park4night" ? v.sourceId.trim().replace(/\D/g, "") : v.sourceId.trim();
    const url = v.sourceUrl.trim() || (v.sourceKind === "park4night" && p4nId ? `https://park4night.com/de/place/${p4nId}` : "");
    const source = { kind: v.sourceKind, ...(p4nId ? { id: p4nId } : {}), ...(url ? { url } : {}) };
    const fields = {
      name: v.name.trim(), ...pos(v.lat, v.lon), type: v.type, source, region: txt(v.region), amenities: v.amenities,
      dogs: v.dogs, status: v.status, season: txt(v.season), price: txt(v.price), sizeWarning: txt(v.sizeWarning),
      sizeWarningShort: txt(v.sizeWarningShort), membership: txt(v.membership), ownRating: v.ownRating,
      verified: v.verified, note: txt(v.note), links: links(v.links),
    };
    const first: Change = d.id ? patchItem(b, "stays", d.id, fields, by) : { op: "put", kind: "stays", item: newStay(b, dropNull(fields), by) };
    if (!v.night) return [first];
    const b2 = applyChanges(b, [first]);
    return [first, ...setNight(b2, Number(v.night), (first as { item: Stay }).item.id, by)];
  }
  const v = d.values;
  if (!v.title.trim()) throw new Error("Bitte einen Titel eingeben.");
  const st = b.stages.find((x) => x.id === d.id)!;
  const first = patchItem(b, "stages", d.id, {
    title: v.title.trim(), date: txt(v.date), km: num(v.km), driveTime: txt(v.driveTime), optional: v.optional, note: txt(v.note),
    vehicleId: v.vehicleId && b.trip.vehicles.some((x) => x.id === v.vehicleId) ? v.vehicleId : null,
  }, by);
  let b2 = applyChanges(b, [first]);
  const out: Change[] = [first];
  // Ziele: entfernte und neue über planPoi, damit das Feld `day` der POIs stimmt
  for (const id of st.poiIds) if (!v.poiIds.includes(id)) { const c = planPoi(b2, id, null, by); out.push(...c); b2 = applyChanges(b2, c); }
  for (const id of v.poiIds) if (!st.poiIds.includes(id)) { const c = planPoi(b2, id, st.day, by); out.push(...c); b2 = applyChanges(b2, c); }
  // Reihenfolge der Ziele wie im Formular
  const cur = b2.stages.find((x) => x.id === d.id)!;
  if (cur.poiIds.join() !== v.poiIds.join()) { const c = patchItem(b2, "stages", d.id, { poiIds: v.poiIds }, by); out.push(c); b2 = applyChanges(b2, [c]); }
  out.push(...setNight(b2, st.day, v.stayId || null, by));
  return out;
}

export function deleteChanges(b: TripBundle, d: Draft, by: string): Change[] {
  return d.id ? remove(b, d.kind, d.id, by) : [];
}

/** Koordinaten aus Text: „56.1, -4.2“, Google-Maps-Link mit @lat,lon oder q=lat,lon. */
export function parseCoords(t: string): [number, number] | null {
  const m = t.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) ?? t.match(/[?&](?:q|query|ll)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/) ?? t.match(/^\s*(-?\d+[.,]\d+)\s*[,;\s]\s*(-?\d+[.,]\d+)\s*$/);
  if (!m) return null;
  const lat = Number(m[1]!.replace(",", ".")), lon = Number(m[2]!.replace(",", "."));
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}

/* ---------- Formular ---------- */

interface Props {
  bundle: TripBundle;
  draft: Draft;
  onChange: (d: Draft) => void;
  onSave: () => void;
  onCancel: () => void;
  onDelete: () => void;
  onPick: () => void;
  picking: boolean;
  busy: boolean;
  error?: string;
}

export function Editor(p: Props) {
  const { draft: d } = p;
  const [confirmDel, setConfirmDel] = useState(false);
  const title = d.kind === "pois" ? (d.id ? "Sehenswürdigkeit bearbeiten" : "Neue Sehenswürdigkeit")
    : d.kind === "stays" ? (d.id ? "Platz bearbeiten" : "Neuer Platz") : "Etappe bearbeiten";
  return (
    <form className="card editor" onSubmit={(e) => { e.preventDefault(); p.onSave(); }}>
      <div className="card-kicker">{title}</div>
      {d.kind === "pois" && <PoiFields {...p} d={d} />}
      {d.kind === "stays" && <StayFields {...p} d={d} />}
      {d.kind === "stages" && <StageFields {...p} d={d} />}
      {p.error && <div className="form-error">{p.error}</div>}
      <div className="form-actions">
        <button type="submit" className="btn" disabled={p.busy}>{p.busy ? "Speichert …" : "Speichern"}</button>
        <button type="button" className="btn ghost" onClick={p.onCancel} disabled={p.busy}>Abbrechen</button>
        <span className="spacer" />
        {d.id && (confirmDel
          ? <button type="button" className="btn danger" onClick={p.onDelete} disabled={p.busy}>Wirklich löschen?</button>
          : <button type="button" className="btn ghost danger-text" onClick={() => setConfirmDel(true)}>Löschen</button>)}
      </div>
    </form>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return <label className="field"><span className="field-label">{label}</span>{children}{hint && <span className="field-hint">{hint}</span>}</label>;
}

export function Text({ value, onChange, ...rest }: { value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "value">) {
  return <input type="text" value={value} onChange={(e) => onChange(e.target.value)} {...rest} />;
}

export function Choice<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map(([k, l]) => <button type="button" key={k} className={k === value ? "on" : ""} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  );
}

const DOGS: [Poi["dogs"], string][] = [["ja", "ja"], ["teils", "teils"], ["nein", "nein"], ["unklar", "unklar"]];

function Position({ lat, lon, set, onPick, picking }: { lat: string; lon: string; set: (lat: string, lon: string) => void; onPick: () => void; picking: boolean }) {
  const [paste, setPaste] = useState("");
  const parsed = paste ? parseCoords(paste) : null;
  return (
    <Field label="Position" hint={picking ? "Jetzt in die Karte klicken …" : "Klick in die Karte, Koordinaten oder Google-Maps-Link einfügen"}>
      <div className="row">
        <Text value={lat} onChange={(v) => set(v, lon)} placeholder="Breite" inputMode="decimal" aria-label="Breite" />
        <Text value={lon} onChange={(v) => set(lat, v)} placeholder="Länge" inputMode="decimal" aria-label="Länge" />
        <button type="button" className={`btn ghost${picking ? " on" : ""}`} onClick={onPick} title="Position in der Karte setzen"><Icon name="map-pin" size={14} /> Karte</button>
      </div>
      <div className="row">
        <Text value={paste} onChange={(v) => { setPaste(v); const c = parseCoords(v); if (c) { set(fmtCoord(c[0]), fmtCoord(c[1])); } }}
          placeholder="56.12, -4.56 oder Google-Maps-Link" aria-label="Koordinaten einfügen" />
        {paste && <span className={`field-hint ${parsed ? "ok" : "bad"}`}>{parsed ? "übernommen" : "nicht erkannt"}</span>}
      </div>
    </Field>
  );
}

function Links({ links: l, set }: { links: LinkV[]; set: (l: LinkV[]) => void }) {
  return (
    <Field label="Links">
      {l.map((x, i) => (
        <div className="row" key={i}>
          <Text value={x.label} onChange={(v) => set(l.map((y, j) => (j === i ? { ...y, label: v } : y)))} placeholder="Bezeichnung" style={{ flex: "0 0 30%" }} />
          <Text value={x.url} onChange={(v) => set(l.map((y, j) => (j === i ? { ...y, url: v } : y)))} placeholder="https://…" />
          <button type="button" className="icon-btn" onClick={() => set(l.filter((_, j) => j !== i))} aria-label="Link entfernen">×</button>
        </div>
      ))}
      <button type="button" className="link-btn" onClick={() => set([...l, { label: "", url: "" }])}>+ Link</button>
    </Field>
  );
}

function regions(b: TripBundle) {
  return [...new Set([...b.pois, ...b.stays].map((x) => x.region).filter(Boolean) as string[])].sort((a, z) => a.localeCompare(z, "de"));
}

function PoiFields({ bundle: b, d, onChange, onPick, picking }: Props & { d: Extract<Draft, { kind: "pois" }> }) {
  const v = d.values;
  const set = (patch: Partial<PoiValues>) => onChange({ ...d, values: { ...v, ...patch } });
  const toggleCat = (k: string) => set({ categories: v.categories.includes(k) ? v.categories.filter((c) => c !== k) : [...v.categories, k] });
  return (
    <>
      <Field label="Name"><Text value={v.name} onChange={(name) => set({ name })} autoFocus={!d.id} /></Field>
      <Field label="Priorität"><Choice value={v.priority} options={PRIOS.map((x) => [x, x])} onChange={(priority) => set({ priority })} /></Field>
      <Field label="Kategorien" hint="Die erste gewählte Kategorie bestimmt Farbe und Icon.">
        <div className="chips">
          {b.trip.poiCategories.map((c) => (
            <button type="button" key={c.key} className={`chip${v.categories.includes(c.key) ? " on" : ""}`} style={{ "--c": c.color } as React.CSSProperties} onClick={() => toggleCat(c.key)}>
              <Icon name={c.icon} size={13} />{c.label}{v.categories[0] === c.key && v.categories.length > 1 ? " ①" : ""}
            </button>
          ))}
        </div>
      </Field>
      <Position lat={v.lat} lon={v.lon} set={(lat, lon) => set({ lat, lon })} onPick={onPick} picking={picking} />
      <Field label="Eingeplant für">
        <select value={v.day} onChange={(e) => set({ day: e.target.value })}>
          <option value="">nicht eingeplant</option>
          {b.stages.map((st) => <option key={st.id} value={st.day}>Tag {st.day} – {st.title}</option>)}
        </select>
      </Field>
      <Field label="Hund"><Choice value={v.dogs} options={DOGS} onChange={(dogs) => set({ dogs })} /></Field>
      <div className="row">
        <Field label="Region"><Text value={v.region} onChange={(region) => set({ region })} list="regionen" /></Field>
        <Field label="Öffnungszeiten"><Text value={v.openingHours} onChange={(openingHours) => set({ openingHours })} /></Field>
      </div>
      <datalist id="regionen">{regions(b).map((r) => <option key={r} value={r} />)}</datalist>
      <Field label="Bezug zur Route"><Text value={v.routeRelation} onChange={(routeRelation) => set({ routeRelation })} placeholder="z. B. Umweg 10 km ab Tag 3" /></Field>
      <Field label="Notiz"><textarea rows={3} value={v.note} onChange={(e) => set({ note: e.target.value })} /></Field>
      <Links links={v.links} set={(links) => set({ links })} />
    </>
  );
}

function StayFields({ bundle: b, d, onChange, onPick, picking }: Props & { d: Extract<Draft, { kind: "stays" }> }) {
  const v = d.values;
  const set = (patch: Partial<StayValues>) => onChange({ ...d, values: { ...v, ...patch } });
  const nights = d.id ? b.stages.filter((st) => st.stayId === d.id).map((st) => st.day) : [];
  return (
    <>
      <Field label="Name"><Text value={v.name} onChange={(name) => set({ name })} autoFocus={!d.id} /></Field>
      <Field label="Typ">
        <div className="chips">
          {b.trip.stayTypes.map((c) => (
            <button type="button" key={c.key} className={`chip${v.type === c.key ? " on" : ""}`} style={{ "--c": c.color } as React.CSSProperties} onClick={() => set({ type: c.key })}>
              <Icon name={c.icon} size={13} />{c.label}
            </button>
          ))}
        </div>
      </Field>
      <Position lat={v.lat} lon={v.lon} set={(lat, lon) => set({ lat, lon })} onPick={onPick} picking={picking} />
      <Field label="Quelle">
        <div className="row">
          <select value={v.sourceKind} onChange={(e) => set({ sourceKind: e.target.value as StayValues["sourceKind"] })} style={{ flex: "0 0 38%" }}>
            {SourceKind.options.map((k) => <option key={k} value={k}>{SOURCE_LABEL[k]}</option>)}
          </select>
          <Text value={v.sourceId} onChange={(sourceId) => set({ sourceId })} placeholder={v.sourceKind === "park4night" ? "Park4Night-Nummer" : "ID (optional)"} disabled={!!d.id && v.sourceKind === "park4night" && d.id.startsWith("p4n-")} />
        </div>
        <Text value={v.sourceUrl} onChange={(sourceUrl) => set({ sourceUrl })} placeholder={v.sourceKind === "park4night" ? "Link wird aus der Nummer gebildet" : "Link (optional)"} />
      </Field>
      <Field label="Ausstattung" hint="Tippen wechselt: vorhanden → nicht vorhanden → unbekannt">
        <div className="chips">
          {AMENITIES.map(([k, label, icon]) => {
            const a = v.amenities[k];
            const next = a === null ? true : a === true ? false : null;
            return (
              <button type="button" key={k} className={`chip amen-chip ${a === true ? "on yes" : a === false ? "no" : ""}`}
                onClick={() => set({ amenities: { ...v.amenities, [k]: next } })}>
                <Icon name={icon} size={13} />{label}{a === null ? " ?" : ""}
              </button>
            );
          })}
        </div>
      </Field>
      {b.stages.length > 0 && (
        <Field label="Als Nacht für" hint={nights.length ? `schon Nacht an Tag ${nights.join(", ")}` : undefined}>
          <select value={v.night} onChange={(e) => set({ night: e.target.value })}>
            <option value="">{d.id ? "nicht ändern" : "noch keine Nacht"}</option>
            {b.stages.map((st) => {
              const cur = st.stayId && st.stayId !== d.id ? b.stays.find((x) => x.id === st.stayId)?.name : undefined;
              return <option key={st.id} value={st.day}>Tag {st.day}{st.date ? ` · ${st.date}` : ""} · {st.title}{cur ? ` (statt ${cur})` : ""}</option>;
            })}
          </select>
        </Field>
      )}
      <Field label="Hund"><Choice value={v.dogs} options={DOGS} onChange={(dogs) => set({ dogs })} /></Field>
      <Field label="Geöffnet zur Reisezeit"><Choice value={v.status} options={[["offen", "offen"], ["geschlossen", "geschlossen"], ["unbekannt", "unbekannt"]]} onChange={(status) => set({ status })} /></Field>
      <Field label="Eigene Wertung">
        <div className="stars">
          {[1, 2, 3, 4, 5].map((n) => (
            <button type="button" key={n} className={(v.ownRating ?? 0) >= n ? "on" : ""} onClick={() => set({ ownRating: v.ownRating === n ? null : n })} aria-label={`${n} Sterne`}>★</button>
          ))}
        </div>
      </Field>
      <div className="row">
        <Field label="Region"><Text value={v.region} onChange={(region) => set({ region })} list="regionen" /></Field>
        <Field label="Saison"><Text value={v.season} onChange={(season) => set({ season })} placeholder="z. B. Apr–Okt" /></Field>
        <Field label="Preis"><Text value={v.price} onChange={(price) => set({ price })} /></Field>
      </div>
      <datalist id="regionen">{regions(b).map((r) => <option key={r} value={r} />)}</datalist>
      <Field label="Größenhinweis" hint={`Passt der Platz für ${defaultVehicle(b.trip).lengthM.toLocaleString("de-DE")} m / ${defaultVehicle(b.trip).heightM.toLocaleString("de-DE")} m? Leer = keine Bedenken.`}>
        <Text value={v.sizeWarning} onChange={(sizeWarning) => set({ sizeWarning })} placeholder="ausführlich" />
        <Text value={v.sizeWarningShort} onChange={(sizeWarningShort) => set({ sizeWarningShort })} placeholder="kurz für die Liste" />
      </Field>
      <Field label="Mitgliedschaft / Buchung"><Text value={v.membership} onChange={(membership) => set({ membership })} placeholder="z. B. nur für Clubmitglieder, vorher buchen" /></Field>
      <Field label="Geprüft"><Choice value={v.verified} options={[["quelle", "nur Quelle"], ["web", "im Web"], ["selbst", "selbst"]]} onChange={(verified) => set({ verified })} /></Field>
      <Field label="Notiz"><textarea rows={3} value={v.note} onChange={(e) => set({ note: e.target.value })} /></Field>
      <Links links={v.links} set={(links) => set({ links })} />
    </>
  );
}

function StageFields({ bundle: b, d, onChange }: Props & { d: Extract<Draft, { kind: "stages" }> }) {
  const v = d.values;
  const set = (patch: Partial<StageValues>) => onChange({ ...d, values: { ...v, ...patch } });
  const st = b.stages.find((x) => x.id === d.id)!;
  // Bezugspunkt für „in der Nähe“: Ende der Route, sonst bisheriger Nachtplatz
  const ref = useMemo((): [number, number] | null => {
    const w = st.waypoints.at(-1);
    if (w) return w;
    const x = b.stays.find((y) => y.id === st.stayId);
    return x ? [x.lat, x.lon] : null;
  }, [st, b.stays]);
  const near = (lat: number, lon: number) => (ref ? distanceKm(ref[0], ref[1], lat, lon) : 0);
  const stays = useMemo(() => [...b.stays].sort((a, z) => near(a.lat, a.lon) - near(z.lat, z.lon)), [b.stays, ref]);
  const free = useMemo(() => b.pois.filter((x) => !v.poiIds.includes(x.id)).sort((a, z) => near(a.lat, a.lon) - near(z.lat, z.lon)), [b.pois, v.poiIds, ref]);
  const move = (i: number, dir: -1 | 1) => {
    const n = [...v.poiIds];
    const j = i + dir;
    if (j < 0 || j >= n.length) return;
    [n[i], n[j]] = [n[j]!, n[i]!];
    set({ poiIds: n });
  };
  const km = (lat: number, lon: number) => (ref ? ` (${Math.round(near(lat, lon))} km)` : "");
  return (
    <>
      <div className="card-kicker small">Tag {st.day}</div>
      <Field label="Titel"><Text value={v.title} onChange={(title) => set({ title })} /></Field>
      <div className="row">
        <Field label="Datum"><input type="date" value={v.date} onChange={(e) => set({ date: e.target.value })} /></Field>
        <Field label="km"><Text value={v.km} onChange={(km) => set({ km })} inputMode="decimal" /></Field>
        <Field label="Fahrzeit"><Text value={v.driveTime} onChange={(driveTime) => set({ driveTime })} placeholder="2:30" /></Field>
      </div>
      <label className="check"><input type="checkbox" checked={v.optional} onChange={(e) => set({ optional: e.target.checked })} /> optionale Etappe (gestrichelt)</label>
      <Field label="Fahrzeug" hint="Maße und Routing-Wünsche für diese Etappe; Profile unter „Reisen & Fahrzeuge“ in der Titelleiste">
        <select value={v.vehicleId} onChange={(e) => set({ vehicleId: e.target.value })}>
          <option value="">Standard der Reise ({defaultVehicle(b.trip).name})</option>
          {b.trip.vehicles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </Field>
      <Field label="Übernachtung" hint={ref ? "sortiert nach Entfernung zum Etappenende" : undefined}>
        <select value={v.stayId} onChange={(e) => set({ stayId: e.target.value })}>
          <option value="">noch offen</option>
          {stays.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.type}{km(x.lat, x.lon)}</option>)}
        </select>
      </Field>
      <Field label="Ziele unterwegs">
        <ul className="list compact edit-list">
          {v.poiIds.map((id, i) => {
            const x = b.pois.find((y) => y.id === id);
            return (
              <li key={id}>
                <span className="grow">{x?.name ?? id}</span>
                <button type="button" className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label="nach oben">↑</button>
                <button type="button" className="icon-btn" onClick={() => move(i, 1)} disabled={i === v.poiIds.length - 1} aria-label="nach unten">↓</button>
                <button type="button" className="icon-btn" onClick={() => set({ poiIds: v.poiIds.filter((y) => y !== id) })} aria-label="entfernen">×</button>
              </li>
            );
          })}
        </ul>
        <select value="" onChange={(e) => e.target.value && set({ poiIds: [...v.poiIds, e.target.value] })}>
          <option value="">+ Ziel hinzufügen …</option>
          {free.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.priority}{km(x.lat, x.lon)}</option>)}
        </select>
      </Field>
      <Field label="Notiz"><textarea rows={3} value={v.note} onChange={(e) => set({ note: e.target.value })} /></Field>
      <p className="field-hint">Die Route selbst (Wegpunkte) wird in Phase 5 mit der Routenplanung bearbeitbar.</p>
    </>
  );
}
