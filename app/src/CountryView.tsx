import { useMemo, useState } from "react";
import {
  ADVISORY_LABEL, COUNTRIES, TOPIC_LABEL, TOPIC_MONTHS, noteStatus, notesFor, worstStatus,
  defaultVehicle, type Advisory, type CountryNote, type NoteFilter, type NoteStatus,
  type TripBundle, type TripCountry,
} from "@trippa/shared/browser";
import { tripMonths, useCountryList, type AdvisoryState } from "./countries";

export interface Props {
  bundle: TripBundle | null;
  /** Länder der Reise (aus Etappen, Orten und Abschnitten). */
  tripCountries: TripCountry[];
  /** Ableitung der Länder läuft noch. */
  deriving: boolean;
  advisories: AdvisoryState;
  onClose: () => void;
}

/** Landesinfo: links die Länder, rechts die Hinweise mit Quelle, Prüfdatum und Ampel. */
export function CountryView(p: Props) {
  const list = useCountryList(p.tripCountries);
  const [selected, setSelected] = useState<string | null>(null);
  const [region, setRegion] = useState<string | null>(null);
  const [useFilter, setUseFilter] = useState(true);

  const iso = selected && COUNTRIES[selected] ? selected : list[0]?.id ?? null;
  const country = iso ? COUNTRIES[iso] : undefined;
  const inTrip = iso ? p.tripCountries.find((t) => t.id === iso) : undefined;

  const filter = useMemo((): NoteFilter | undefined => {
    if (!p.bundle || !useFilter) return undefined;
    const v = defaultVehicle(p.bundle.trip);
    return { weightT: v.weightT, dog: v.dog, months: tripMonths(p.bundle.trip.startDate, p.bundle.trip.endDate) };
  }, [p.bundle, useFilter]);

  // Ohne Wahl stehen alle Teilgebiete da; jeder Hinweis nennt sein Gebiet. Die Auswahl schränkt ein.
  const notes = country ? notesFor(country, { region: region ?? undefined, filter }) : [];
  const byTopic = new Map<string, CountryNote[]>();
  for (const n of notes) byTopic.set(n.topic, [...(byTopic.get(n.topic) ?? []), n]);

  const adv = iso ? p.advisories.byCountry[iso] ?? [] : [];

  return (
    <div className="countries">
      <aside className="country-list">
        <div className="trip-head">
          <h1>Länder</h1>
          <div className="sub">
            {p.bundle ? `Reise: ${p.bundle.trip.name}` : "Ohne Reise"}
            {p.deriving && " · Länder werden ermittelt …"}
          </div>
        </div>
        <div className="side-scroll">
          {p.tripCountries.length > 0 && <div className="list-head">Länder dieser Reise</div>}
          {list.map((e, i) => {
            const first = !e.trip && (i === 0 || !!list[i - 1]?.trip);
            const c = COUNTRIES[e.id]!;
            const status = worstStatus(c.notes);
            return (
              <div key={e.id}>
                {first && <div className="list-head">Alle Länder</div>}
                <button className={`country-row${e.id === iso ? " active" : ""}`} onClick={() => { setSelected(e.id); setRegion(null); }}>
                  <Lamp status={status} />
                  <span className="country-name">{c.name}</span>
                  <span className="country-sub">
                    {e.trip ? (e.trip.transit ? "Durchfahrt" : "Reiseland") : "nicht in dieser Reise"}
                    {" · "}{statusText(status, c.notes.length)}
                  </span>
                </button>
              </div>
            );
          })}
          <div className="legend">
            <div><Lamp status="aktuell" /> aktuell</div>
            <div><Lamp status="faellig" /> Prüfung fällig</div>
            <div><Lamp status="veraltet" /> veraltet, neu prüfen</div>
          </div>
        </div>
      </aside>

      <section className="country-page">
        <header className="country-head">
          <div>
            <h2>{country?.name ?? "Kein Land gewählt"}</h2>
            <div className="sub">
              {country?.basics.drivingSide === "links" ? "Linksverkehr" : country?.basics.drivingSide === "rechts" ? "Rechtsverkehr" : null}
              {country?.basics.currency ? ` · ${country.basics.currency}` : ""}
              {country?.basics.emergency ? ` · Notruf ${country.basics.emergency}` : ""}
            </div>
          </div>
          <div className="country-head-right">
            {country && country.regions.length > 0 && (
              <select aria-label="Teilgebiet" value={region ?? ""} onChange={(e) => setRegion(e.target.value || null)}>
                <option value="">ganzes Land</option>
                {country.regions.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}{inTrip?.regions.includes(r.id) ? " (in der Reise)" : ""}</option>
                ))}
              </select>
            )}
            <button className="btn ghost" onClick={p.onClose}>Zurück zur Karte</button>
          </div>
        </header>

        <div className="country-scroll">
          {p.advisories.loading && <div className="notice soft">Reisewarnungen werden im Hintergrund geladen …</div>}
          {!p.advisories.loading && p.advisories.errors.length > 0 && (
            <div className="notice soft">
              Reisewarnungen konnten nicht abgerufen werden ({p.advisories.errors[0]}).
              {p.advisories.at ? ` Angezeigt wird der Stand vom ${fmtDateTime(p.advisories.at)}.` : " Es liegt noch kein Stand vor."}
            </div>
          )}

          {adv.length > 0 && (
            <div className="advisories">
              {adv.map((a) => <AdvisoryCard key={a.provider} a={a} />)}
            </div>
          )}

          {p.bundle && (
            <label className="filter-toggle">
              <input type="checkbox" checked={useFilter} onChange={(e) => setUseFilter(e.target.checked)} />
              Nur Hinweise, die zu dieser Reise passen (Fahrzeug, Hund, Reisezeit)
            </label>
          )}

          {!country ? null : notes.length === 0 ? (
            <p className="empty">Für dieses Land gibt es noch keine Hinweise.</p>
          ) : (
            [...byTopic.entries()].map(([topic, ns]) => (
              <section key={topic} className="topic">
                <h3>{TOPIC_LABEL[topic as keyof typeof TOPIC_LABEL]}</h3>
                {ns.map((n) => <NoteRow key={n.id} n={n} country={country} />)}
              </section>
            ))
          )}

          <p className="disclaimer">
            Verbindlich ist immer die verlinkte Quelle. Trippa fasst nur zusammen und kann veraltet sein.
          </p>
        </div>
      </section>
    </div>
  );
}

function AdvisoryCard({ a }: { a: Advisory }) {
  const name = a.provider === "aa" ? "Auswärtiges Amt" : "GOV.UK (FCDO)";
  const level: NoteStatus = a.level === "keine" ? "aktuell" : a.level === "unbekannt" ? "faellig" : "veraltet";
  return (
    <a className="advisory" href={a.url} target="_blank" rel="noreferrer">
      <Lamp status={level} />
      <span>
        <b>{name}:</b> {ADVISORY_LABEL[a.level]}
        {a.sourceUpdatedAt && <span className="country-sub"> · Stand {fmtDateTime(a.sourceUpdatedAt)}</span>}
        {a.summary && <div className="country-sub">{a.summary}</div>}
      </span>
    </a>
  );
}

function NoteRow({ n, country }: { n: CountryNote; country: { regions: { id: string; name: string }[] } }) {
  const status = noteStatus(n);
  const [open, setOpen] = useState(false);
  const regionName = n.region ? country.regions.find((r) => r.id === n.region)?.name : undefined;
  return (
    <div className={`note${open ? " open" : ""}`}>
      <button className="note-head" onClick={() => setOpen(!open)}>
        <Lamp status={status} />
        <span className="note-main">
          <b>{n.title}</b>{regionName && <span className="country-sub"> · {regionName}</span>}
          <div>{n.text}</div>
          <div className="country-sub">
            {n.sources[0]!.label} · geprüft {fmtDay(n.checkedAt)}
            {status !== "aktuell" && ` · ${statusText(status, 1)}`}
          </div>
        </span>
      </button>
      {open && (
        <div className="note-body">
          <div className="country-sub">
            Prüffrist {n.reviewMonths ?? TOPIC_MONTHS[n.topic]} Monate · zuletzt geprüft von {n.checkedBy}
            {n.validUntil && ` · gilt bis ${fmtDay(n.validUntil)}`}
          </div>
          <ul className="sources">
            {n.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.label}</a></li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

const Lamp = ({ status }: { status: NoteStatus }) => (
  <span className={`lamp ${status}`} title={statusText(status, 1)} aria-hidden="true" />
);

function statusText(s: NoteStatus, count: number): string {
  if (!count) return "noch keine Hinweise";
  return s === "aktuell" ? "aktuell" : s === "faellig" ? "Prüfung fällig" : "veraltet, neu prüfen";
}

/** Datum als 07.12.2026; unlesbare Werte bleiben, wie sie sind. */
function fmtDay(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}
const fmtDateTime = fmtDay;
