import { useState } from "react";
import {
  ADVISORY_LABEL, COUNTRIES, TOPIC_LABEL, TOPIC_MONTHS, noteScope, noteStatus, notesFor, noteTaskId, petHits, worstStatus,
  type Advisory, type Country, type CountryNote, type NoteFilter, type NoteStatus, type PetInfo,
  type TaskItem, type TripBundle, type TripCountry, type TripTask,
} from "@trippa/shared/browser";
import { useCountryList, type AdvisoryState } from "./countries";

/** Abhaken aus der Landesinfo heraus; fehlt ohne Schreibrecht. */
export interface TaskApi {
  /** Aufgaben der Reise nach ID (gespeicherte und vorgeschlagene). */
  byId: Map<string, TaskItem>;
  busy: boolean;
  onStatus: (item: TaskItem, status: TripTask["status"]) => void;
}

export interface Props {
  bundle: TripBundle | null;
  /** Länder der Reise (aus Etappen, Orten und Abschnitten). */
  tripCountries: TripCountry[];
  /** Ableitung der Länder läuft noch. */
  deriving: boolean;
  advisories: AdvisoryState;
  /** Filter aus der Reise (Fahrzeug, Haustiere, Reisezeit). */
  tripFilter?: NoteFilter;
  country: string | null;
  onCountry: (id: string) => void;
  tasks?: TaskApi;
  /** Länder von Hand hinzufügen oder entfernen; fehlt ohne Schreibrecht. */
  countryEdit?: { busy: boolean; onAdd: (iso: string) => void; onRemove: (iso: string) => void };
  onClose: () => void;
}

const COLLAPSED_KEY = "trippa.hinweise.zu";
const readCollapsed = (): Set<string> => {
  try { return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]") as string[]); } catch { return new Set(); }
};

/** Landesinfo: links die Länder, rechts die Hinweise mit Quelle, Prüfdatum und Ampel. */
export function CountryView(p: Props) {
  const { list, others } = useCountryList(p.tripCountries, !!p.bundle);
  const [region, setRegion] = useState<string | null>(null);
  const [useFilter, setUseFilter] = useState(true);
  const [collapsed, setCollapsedRaw] = useState<Set<string>>(readCollapsed);
  const setCollapsed = (s: Set<string>) => {
    setCollapsedRaw(s);
    try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...s])); } catch { /* Speicher voll */ }
  };

  const iso = p.country && list.some((e) => e.id === p.country) ? p.country : list[0]?.id ?? null;
  const country = iso ? COUNTRIES[iso] : undefined;
  const inTrip = iso ? p.tripCountries.find((t) => t.id === iso) : undefined;
  const filter = useFilter ? p.tripFilter : undefined;

  // Ohne Wahl stehen alle Teilgebiete da; jeder Hinweis nennt sein Gebiet. Die Auswahl schränkt ein.
  const notes = country ? notesFor(country, { region: region ?? undefined, filter }) : [];
  const byTopic = new Map<string, CountryNote[]>();
  for (const n of notes) byTopic.set(n.topic, [...(byTopic.get(n.topic) ?? []), n]);
  const allClosed = notes.length > 0 && notes.every((n) => collapsed.has(n.id));
  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id); else next.add(id);
    setCollapsed(next);
  };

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
          <div className="list-head">{p.bundle ? "Länder dieser Reise" : "Alle Länder"}</div>
          {p.bundle && list.length === 0 && !p.deriving && (
            <p className="country-empty">Noch kein Land mit Landesinfo in dieser Reise. Länder kommen aus Etappen, Orten und Abschnitten oder lassen sich unten hinzufügen.</p>
          )}
          {list.map((e) => {
            const c = COUNTRIES[e.id]!;
            const status = worstStatus(c.notes);
            return (
              <div key={e.id} className="country-item">
                <button className={`country-row${e.id === iso ? " active" : ""}`} onClick={() => { p.onCountry(e.id); setRegion(null); }}>
                  <Lamp status={status} />
                  <span className="country-name">{c.name}</span>
                  <span className="country-sub">
                    {e.trip ? (e.trip.manual ? "von Hand hinzugefügt" : e.trip.transit ? "Durchfahrt" : "Reiseland") : "Landesinfo"}
                    {" · "}{statusText(status, c.notes.length)}
                  </span>
                </button>
                {p.countryEdit && e.trip && (
                  <button className="country-remove" disabled={p.countryEdit.busy} onClick={() => p.countryEdit!.onRemove(e.id)}
                    aria-label={`${c.name} aus der Reise entfernen`}
                    title={e.trip.manual ? "Aus der Reise entfernen" : "Ausblenden (kommt aus der Route; lässt sich wieder hinzufügen)"}>×</button>
                )}
              </div>
            );
          })}
          {p.countryEdit && others.length > 0 && (
            <div className="country-add">
              <select aria-label="Land hinzufügen" value="" disabled={p.countryEdit.busy}
                onChange={(ev) => { if (ev.target.value) p.countryEdit!.onAdd(ev.target.value); }}>
                <option value="">+ Land hinzufügen …</option>
                {others.map((id) => <option key={id} value={id}>{COUNTRIES[id]!.name}</option>)}
              </select>
            </div>
          )}
          <div className="legend">
            <div><Lamp status="aktuell" /> aktuell</div>
            <div><Lamp status="faellig" /> Prüfung fällig</div>
            <div><Lamp status="veraltet" /> veraltet, neu prüfen</div>
            <div><span className="scope-badge">nur in Schottland</span> gilt nicht überall</div>
            <div><span className="todo-badge">Aufgabe</span> abhakbar, steht in den Aufgaben</div>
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
              {p.advisories.at ? ` Angezeigt wird der Stand vom ${fmtDay(p.advisories.at)}.` : " Es liegt noch kein Stand vor."}
            </div>
          )}

          {adv.length > 0 && (
            <div className="advisories">
              {adv.map((a) => <AdvisoryCard key={a.provider} a={a} />)}
            </div>
          )}

          <div className="country-tools">
            {p.tripFilter && (
              <label className="filter-toggle">
                <input type="checkbox" checked={useFilter} onChange={(e) => setUseFilter(e.target.checked)} />
                Nur Hinweise, die zu dieser Reise passen (Fahrzeug, Haustiere, Reisezeit)
              </label>
            )}
            {notes.length > 0 && (
              <button className="link-btn" onClick={() => {
                const next = new Set(collapsed);
                for (const n of notes) { if (allClosed) next.delete(n.id); else next.add(n.id); }
                setCollapsed(next);
              }}>{allClosed ? "Alle aufklappen" : "Alle einklappen"}</button>
            )}
          </div>

          {!country ? null : notes.length === 0 ? (
            <p className="empty">Für dieses Land gibt es noch keine Hinweise.</p>
          ) : (
            [...byTopic.entries()].map(([topic, ns]) => (
              <section key={topic} className="topic">
                <h3>{TOPIC_LABEL[topic as keyof typeof TOPIC_LABEL]}</h3>
                {ns.map((n) => (
                  <NoteCard key={n.id} n={n} country={country} tasks={p.tasks} pets={p.tripFilter?.pets}
                    open={!collapsed.has(n.id)} onToggle={() => toggle(n.id)} />
                ))}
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
        {a.sourceUpdatedAt && <span className="country-sub"> · Stand {fmtDay(a.sourceUpdatedAt)}</span>}
        {a.summary && <div className="country-sub">{a.summary}</div>}
      </span>
    </a>
  );
}

/**
 * Infokarte eines Hinweises. Die Kopfzeile bleibt auch eingeklappt sichtbar und trägt alles, was man
 * auf einen Blick braucht: Ampel, Titel, Gültigkeitsbereich und den Stand der Aufgabe.
 */
function NoteCard({ n, country, open, onToggle, tasks, pets }: {
  n: CountryNote; country: Country; open: boolean; onToggle: () => void; tasks?: TaskApi; pets?: PetInfo[];
}) {
  const status = noteStatus(n);
  const scope = noteScope(n, country.regions);
  const hits = petHits(n, pets);
  const item = n.todo ? tasks?.byId.get(noteTaskId(n.id)) : undefined;
  const ts = item?.task.status;
  const cls = ["cnote", open && "open", scope.length > 0 && "scoped", n.todo && "has-todo", ts && ts !== "offen" && "task-done"].filter(Boolean).join(" ");
  return (
    <div className={cls}>
      <button className="cnote-head" onClick={onToggle} aria-expanded={open}>
        <span className="chev" aria-hidden="true">{open ? "▾" : "▸"}</span>
        <Lamp status={status} />
        <span className="cnote-title">
          <b>{n.title}</b>
          {scope.map((s) => <span key={s} className="scope-badge">{s}</span>)}
          {hits.map((x) => <span key={x.name} className="pet-badge" title={`Rasse laut Reise: ${x.breed}`}>betrifft evtl. {x.name}</span>)}
          {n.todo && (
            <span className={`todo-badge${ts === "erledigt" ? " done" : ts === "entfaellt" ? " skipped" : ""}`}>
              {ts === "erledigt" ? "✓ erledigt" : ts === "entfaellt" ? "entfällt" : "Aufgabe"}
            </span>
          )}
        </span>
        {!open && status !== "aktuell" && <span className="head-status">{statusText(status, 1)}</span>}
      </button>
      {open && (
        <div className="cnote-body">
          {hits.length > 0 && (
            <div className="pet-hit">
              {hits.map((x) => `${x.name} (${x.breed})`).join(", ")}: Die eingetragene Rasse passt zu diesem Hinweis. Ob das Tier
              betroffen ist, entscheidet die Behörde, oft nach Aussehen. Vor der Reise klären.
            </div>
          )}
          <div>{n.text}</div>
          {n.todo && (
            <div className="todo-row">
              {item && tasks ? (
                <label>
                  <input type="checkbox" checked={ts === "erledigt"} disabled={tasks.busy || ts === "entfaellt"}
                    onChange={(e) => tasks.onStatus(item, e.target.checked ? "erledigt" : "offen")} />
                  <span>{n.todo.text}</span>
                </label>
              ) : (
                <span><b>Aufgabe:</b> {n.todo.text}</span>
              )}
              <span className="country-sub">{n.todo.when === "vorher" ? "vor der Reise" : "unterwegs"}</span>
              {item && tasks && ts === "offen" && (
                <button className="link-btn" disabled={tasks.busy} onClick={() => tasks.onStatus(item, "entfaellt")}>entfällt für diese Reise</button>
              )}
              {item && tasks && ts === "entfaellt" && (
                <button className="link-btn" disabled={tasks.busy} onClick={() => tasks.onStatus(item, "offen")}>doch nötig</button>
              )}
              {!item && tasks && <span className="country-sub">(gilt nicht für diese Reise)</span>}
            </div>
          )}
          <div className="country-sub">
            {n.sources.map((s, i) => <span key={s.url}>{i > 0 && " · "}<a href={s.url} target="_blank" rel="noreferrer">{s.label}</a></span>)}
            {" · "}geprüft {fmtDay(n.checkedAt)}
            {" · "}Prüffrist {n.reviewMonths ?? TOPIC_MONTHS[n.topic]} Monate
            {status !== "aktuell" && ` · ${statusText(status, 1)}`}
          </div>
        </div>
      )}
    </div>
  );
}

export const Lamp = ({ status }: { status: NoteStatus }) => (
  <span className={`lamp ${status}`} title={statusText(status, 1)} aria-hidden="true" />
);

function statusText(s: NoteStatus, count: number): string {
  if (!count) return "noch keine Hinweise";
  return s === "aktuell" ? "aktuell" : s === "faellig" ? "Prüfung fällig" : "veraltet, neu prüfen";
}

/** Datum als 07.12.2026; unlesbare Werte bleiben, wie sie sind. */
export function fmtDay(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}
