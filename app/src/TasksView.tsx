import { useState } from "react";
import type { TaskItem, TripBundle, TripTask } from "@trippa/shared/browser";
import { fmtDay } from "./CountryView";

export interface Props {
  bundle: TripBundle;
  items: TaskItem[];
  /** Ableitung der Länder läuft noch (Vorschläge aus der Landesinfo fehlen dann noch). */
  deriving: boolean;
  /** Fehlt, wenn nicht bearbeitet werden darf. */
  edit?: {
    busy: boolean;
    onStatus: (item: TaskItem, status: TripTask["status"]) => void;
    onAdd: (text: string, when: TripTask["when"]) => Promise<boolean>;
    onDelete: (item: TaskItem) => void;
  };
  onOpenCountry: (iso: string) => void;
  onClose: () => void;
}

/** Aufgaben der Reise: eigene und solche aus der Landesinfo, gruppiert nach „vorher“, „unterwegs“ und erledigt. */
export function TasksView(p: Props) {
  const [text, setText] = useState("");
  const [when, setWhen] = useState<TripTask["when"]>("vorher");
  const open = p.items.filter((i) => i.task.status === "offen");
  const groups: [string, TaskItem[]][] = [
    ["Vor der Reise", open.filter((i) => i.task.when === "vorher")],
    ["Unterwegs", open.filter((i) => i.task.when === "unterwegs")],
    ["Erledigt oder entfällt", p.items.filter((i) => i.task.status !== "offen")],
  ];

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!p.edit || !text.trim()) return;
    if (await p.edit.onAdd(text, when)) setText("");
  }

  return (
    <div className="tasks-page">
      <header className="country-head">
        <div>
          <h2>Aufgaben</h2>
          <div className="sub">
            {p.bundle.trip.name} · {open.length} offen von {p.items.length}
            {p.deriving && " · Vorschläge aus der Landesinfo werden ermittelt …"}
          </div>
        </div>
        <div className="country-head-right">
          <button className="btn ghost" onClick={p.onClose}>Zurück zur Karte</button>
        </div>
      </header>
      <div className="country-scroll">
        <p className="country-sub intro">
          Aufgaben mit <span className="todo-badge">Landesinfo</span> schlägt Trippa aus den Ländern der Reise vor.
          Sie lassen sich abhaken oder als „entfällt“ markieren; eigene Aufgaben kommen unten dazu.
        </p>

        {p.edit && (
          <form className="task-add" onSubmit={add}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Neue Aufgabe, z. B. Gasflasche tauschen" aria-label="Neue Aufgabe" />
            <select value={when} onChange={(e) => setWhen(e.target.value as TripTask["when"])} aria-label="Wann">
              <option value="vorher">vor der Reise</option>
              <option value="unterwegs">unterwegs</option>
            </select>
            <button className="btn" disabled={p.edit.busy || !text.trim()}>Hinzufügen</button>
          </form>
        )}

        {p.items.length === 0 && <p className="empty">Noch keine Aufgaben.</p>}

        {groups.map(([title, items]) => items.length > 0 && (
          <section key={title} className="topic">
            <h3>{title}</h3>
            {items.map((i) => <TaskRow key={i.task.id} i={i} edit={p.edit} onOpenCountry={p.onOpenCountry} />)}
          </section>
        ))}
      </div>
    </div>
  );
}

function TaskRow({ i, edit, onOpenCountry }: { i: TaskItem; edit: Props["edit"]; onOpenCountry: (iso: string) => void }) {
  const t = i.task;
  return (
    <div className={`task${t.status !== "offen" ? " task-done" : ""}`}>
      <input type="checkbox" checked={t.status === "erledigt"} disabled={!edit || edit.busy || t.status === "entfaellt"}
        onChange={(e) => edit?.onStatus(i, e.target.checked ? "erledigt" : "offen")} aria-label={t.text} />
      <div className="task-main">
        <div className="task-text">{t.status === "entfaellt" ? <s>{t.text}</s> : t.text}</div>
        <div className="country-sub">
          {t.source ? (
            <>
              <span className="todo-badge">Landesinfo</span>{" "}
              <button className="link-btn" onClick={() => onOpenCountry(t.source!.country)}>
                {i.countryName ?? t.source.country.toUpperCase()}{i.note ? `: ${i.note.title}` : ""}
              </button>
            </>
          ) : "eigene Aufgabe"}
          {t.status === "erledigt" && t.doneAt && ` · erledigt ${fmtDay(t.doneAt)}${t.doneBy ? ` von ${t.doneBy}` : ""}`}
          {t.status === "entfaellt" && " · entfällt"}
        </div>
      </div>
      {edit && (
        <div className="task-actions">
          {t.source && t.status === "offen" && <button className="link-btn" disabled={edit.busy} onClick={() => edit.onStatus(i, "entfaellt")}>entfällt</button>}
          {t.status === "entfaellt" && <button className="link-btn" disabled={edit.busy} onClick={() => edit.onStatus(i, "offen")}>doch nötig</button>}
          {!t.source && <button className="link-btn" disabled={edit.busy} onClick={() => edit.onDelete(i)}>löschen</button>}
        </div>
      )}
    </div>
  );
}
