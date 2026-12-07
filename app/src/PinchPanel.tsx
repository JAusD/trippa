import { useEffect, useState } from "react";
import { PROVIDER_INFO, checkOsm, stageVehicle, googleMapsLink, osmLink, sectionPoints, type OsmCheck, type PinchCause, type TripBundle } from "@trippa/shared/browser";
import type { PinchItem, RoutesState } from "./routes";

const de = (n: number) => n.toLocaleString("de-DE");
const CAUSE: Record<PinchCause, string> = {
  gewicht: "Gewichtsgrenze", hoehe: "Höhenbeschränkung", laenge: "Längenbeschränkung", breite: "Breitenbeschränkung",
  "lkw-verbot": "Lkw-Verbot", baustelle: "Baustelle", sperrung: "Sperrung", datenfehler: "Fehler in den Kartendaten", sonstiges: "Sonstiges", unklar: "unklar",
};
const RELEVANT = { ja: "betrifft euer Fahrzeug", nein: "betrifft euer Fahrzeug nicht", unklar: "ob es euch betrifft, ist unklar" } as const;
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" });

/** Satz zum Einfügen in Claude Desktop (gleichbedeutend mit der MCP-Vorlage „Engstellen recherchieren“). */
const claudeAsk = (tripId: string) =>
  `Erledige mit dem trippa-MCP-Server die offenen Engstellen-Recherchen der Reise ${tripId}: list_pinch_checks (status offen), ` +
  "für jeden Auftrag per Websuche die Ursache klären (Brücken, Gewichts-/Höhen-/Längenbeschränkungen, Lkw-Verbote, Baustellen, Sperrungen) " +
  "und das Ergebnis mit answer_pinch_check eintragen, mit Quellen.";

/** OSM-Befunde dieser Sitzung (je Engstelle nur eine Abfrage). */
const osmCache = new Map<string, OsmCheck | string>();

interface Props { bundle: TripBundle; routes: RoutesState; item: PinchItem; canSave: boolean }

/**
 * Angeklickte Engstelle: Abschnitt, OSM-Befund (sofort), Links und der Rechercheauftrag an Claude
 * (Ergebnis kommt über den MCP-Server zurück und steht dann hier).
 */
export function PinchPanel({ bundle, routes: r, item, canSave }: Props) {
  const d = item.diff, c = item.check;
  const pts = d ? sectionPoints(d.coords) : c!;
  const provider = d?.provider ?? c!.provider;
  const lightT = d?.lightT ?? c!.lightT, heavyT = d?.heavyT ?? c!.heavyT, km = d?.km ?? c!.km;

  const [osm, setOsm] = useState<OsmCheck | string | undefined>(() => (d ? osmCache.get(d.id) : undefined));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setNote(""); setErr(undefined);
    if (!d) { setOsm(undefined); return; }
    const cached = osmCache.get(d.id);
    if (cached) { setOsm(cached); return; }
    setOsm(undefined);
    const ctl = new AbortController();
    checkOsm({ coords: d.coords, vehicle: stageVehicle(bundle, bundle.stages.find((s) => s.day === item.day) ?? {}), heavyT: d.heavyT, signal: ctl.signal })
      .then((res) => { osmCache.set(d.id, res); setOsm(res); })
      .catch((e) => { if (!ctl.signal.aborted) setOsm(e instanceof Error ? e.message : String(e)); });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, attempt]);

  const osmOk = typeof osm === "object" ? osm : undefined;
  const findings = osmOk?.findings ?? (c && !d ? c.osm : []);
  const relevant = findings.filter((f) => f.relevant);

  async function request() {
    if (!d) return;
    setBusy(true); setErr(undefined);
    const ok = await r.requestCheck(d, { roads: osmOk?.roads, osm: osmOk?.findings, note });
    setBusy(false);
    if (!ok) setErr("Auftrag konnte nicht gespeichert werden.");
  }
  async function drop() {
    if (!c) return;
    setBusy(true);
    const ok = await r.dropCheck(item.day, c.id);
    setBusy(false);
    if (!ok) setErr("Auftrag konnte nicht entfernt werden.");
  }

  return (
    <div className="pinch-panel">
      <div className="pinch-head">
        <b>Engstelle Tag {item.day}</b>
        <button className="x" onClick={() => r.setActive(null)} aria-label="Engstelle schließen" title="Schließen">×</button>
      </div>
      <p className="pinch-sub">
        {de(km)} km, die nur die {de(lightT)}-t-Route von {PROVIDER_INFO[provider].label} nimmt. Mit {de(heavyT)} t weicht sie aus.
        {!d && " Die Route dazu ist in diesem Browser nicht berechnet."}
      </p>

      {d && (
        <div className="pinch-block">
          <div className="pinch-label">OpenStreetMap vor Ort</div>
          {osm === undefined && <p className="muted">Prüfe Beschränkungen entlang des Abschnitts …</p>}
          {typeof osm === "string" && (
            <>
              <p className="warn-text">{osm}</p>
              <button className="btn small ghost" onClick={() => setAttempt((a) => a + 1)}>Erneut prüfen</button>
            </>
          )}
          {osmOk && (
            <>
              {relevant.length > 0
                ? <ul className="pinch-list">{relevant.map((f) => <li key={f.osm + f.tag} className="hit">⚠ {f.name ? <b>{f.name}: </b> : null}{f.reason}</li>)}</ul>
                : <p>Keine Beschränkung für euer Fahrzeug eingetragen.{provider !== "stadia" ? ` ${PROVIDER_INFO[provider].label} nutzt eigene Daten und aktuelle Sperrungen, die Ursache steht deshalb oft nicht in OSM.` : " Dann liegt es eher an Abbiegeverboten oder Lkw-Regeln in der Umgebung."}</p>}
              {findings.length > relevant.length && (
                <details className="pinch-more"><summary>{findings.length - relevant.length === 1 ? "1 weitere Angabe" : `${findings.length - relevant.length} weitere Angaben`}, unkritisch</summary>
                  <ul className="pinch-list">{findings.filter((f) => !f.relevant).map((f) => <li key={f.osm + f.tag}>{f.name ? `${f.name}: ` : ""}{f.reason}</li>)}</ul>
                </details>
              )}
              {osmOk.roads.length > 0 && <p className="muted">Straßen: {osmOk.roads.join(", ")}</p>}
            </>
          )}
        </div>
      )}

      <div className="pinch-block">
        <div className="pinch-label">Recherche</div>
        {!c && (
          canSave && d ? (
            <>
              <textarea className="pinch-note" rows={2} placeholder="Frage oder Hinweis (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
              <button className="btn small" disabled={busy} onClick={request}>KI-Recherche anfordern</button>
              <p className="route-hint">Gespeichert werden Anfang, Mitte und Ende des Abschnitts, die Straßennamen und der OSM-Befund. Claude erledigt den Auftrag über den trippa-MCP-Server.</p>
            </>
          ) : <p className="muted">Zum Anfordern einer Recherche anmelden.</p>
        )}
        {c?.status === "offen" && (
          <>
            <p><span className="badge open">offen</span> seit {fmtDate(c.requestedAt)} ({c.requestedBy}){c.note ? `: „${c.note}“` : ""}</p>
            <p className="route-hint">
              Claude erledigt den Auftrag, sobald du es in Claude Desktop (mit dem trippa-MCP-Server) anstößt:
              über „+“ → trippa → „Engstellen recherchieren“ oder mit dem kopierten Satz. Das Ergebnis erscheint dann hier.
            </p>
            <button className="btn small ghost" onClick={() => { void navigator.clipboard?.writeText(claudeAsk(bundle.trip.id)); setCopied(true); }}>
              {copied ? "Kopiert ✓" : "Auftrag für Claude kopieren"}
            </button>
          </>
        )}
        {c?.status === "erledigt" && c.answer && (
          <div className={`pinch-answer rel-${c.answer.relevant}`}>
            <p><b>{CAUSE[c.answer.cause]}</b>, {RELEVANT[c.answer.relevant]}{c.answer.validUntil ? `, gilt bis ${fmtDate(c.answer.validUntil)}` : ""}.</p>
            <p>{c.answer.summary}</p>
            {c.answer.sources.length > 0 && <p className="pinch-sources">{c.answer.sources.map((s, i) => <a key={i} href={s.url} target="_blank" rel="noreferrer">{s.label}</a>)}</p>}
            <p className="muted">Recherchiert am {fmtDate(c.answer.answeredAt)} ({c.answer.answeredBy})</p>
          </div>
        )}
        {c && canSave && (
          <div className="row">
            {d && c.status === "erledigt" && <button className="btn small ghost" disabled={busy} onClick={request}>Neu recherchieren</button>}
            <button className="btn small ghost" disabled={busy} onClick={drop}>{c.status === "offen" ? "Auftrag zurückziehen" : "Ergebnis entfernen"}</button>
          </div>
        )}
        {err && <p className="warn-text">{err}</p>}
      </div>

      <p className="pinch-links">
        <a href={osmLink(pts.mid)} target="_blank" rel="noreferrer">OpenStreetMap</a>
        <a href={googleMapsLink(pts.mid)} target="_blank" rel="noreferrer">Google Maps</a>
      </p>
    </div>
  );
}

/** Liste der Engstellen einer Etappe mit Status der Recherche; Klick öffnet die Engstelle. */
export function PinchList({ routes: r, day }: { routes: RoutesState; day: number }) {
  const items = r.pinchItems(day);
  if (!items.length) return null;
  return (
    <table className="route-table pinch-table">
      <thead><tr><th>Engstellen Tag {day}</th><th>km</th><th>Recherche</th></tr></thead>
      <tbody>
        {items.map((it) => {
          const provider = it.diff?.provider ?? it.check!.provider;
          const lightT = it.diff?.lightT ?? it.check!.lightT;
          const roads = it.check?.roads.slice(0, 2).join(", ");
          return (
            <tr key={it.id} className={r.active?.id === it.id ? "detail" : ""} onClick={() => r.setActive({ day, id: it.id })} title="Klicken: Engstelle prüfen und recherchieren">
              <td><span className="swatch diff" />{PROVIDER_INFO[provider].label} {de(lightT)} t{roads ? ` · ${roads}` : ""}</td>
              <td>{de(it.diff?.km ?? it.check!.km)}</td>
              <td className="route-state">
                {!it.check && <span className="muted">–</span>}
                {it.check?.status === "offen" && <span className="badge open">offen</span>}
                {it.check?.status === "erledigt" && <span className={`badge done rel-${it.check.answer?.relevant}`}>{it.check.answer ? CAUSE[it.check.answer.cause] : "erledigt"}</span>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
