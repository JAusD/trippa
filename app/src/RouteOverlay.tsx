import { useState } from "react";
import { PROVIDER_INFO, fmtDriveTime, type TripBundle } from "@trippa/shared/browser";
import { useDraggable } from "./Filters";
import { providerReady, type RoutesState } from "./routes";

const de = (n: number) => n.toLocaleString("de-DE");

interface Props {
  bundle: TripBundle;
  routes: RoutesState;
  selectedDay: number | null;
  canSave: boolean;
}

/** Overlay unten rechts: Routenvarianten (Anbieter × Gewicht) wählen, berechnen und vergleichen. */
export function RouteOverlay({ bundle, routes: r, selectedDay, canSave }: Props) {
  const [open, setOpenRaw] = useState(localStorage.getItem("trippa.routeOpen") !== "zu");
  const setOpen = (o: boolean) => { setOpenRaw(o); localStorage.setItem("trippa.routeOpen", o ? "auf" : "zu"); };
  const { ref, pos, onGrip, reset } = useDraggable("trippa.routePos", true);
  const st = selectedDay ? bundle.stages.find((s) => s.day === selectedDay) : undefined;
  const rows = st ? r.rows(st) : [];
  const toggle = (k: string) => { const n = new Set(r.shown); n.has(k) ? n.delete(k) : n.add(k); r.setShown(n); };
  const v = bundle.trip.vehicle;

  return (
    <div ref={ref} className={`overlay route-overlay${open ? " open" : ""}`}
      style={pos ? { left: pos.x, top: pos.y, bottom: "auto", right: "auto", maxHeight: `calc(100% - ${pos.y + 10}px)` } : undefined}>
      <div className="ov-head">
        <span className="grip" onPointerDown={onGrip} onDoubleClick={reset} title="Ziehen zum Verschieben, Doppelklick setzt zurück" aria-label="Routen verschieben">⠿</span>
        <button className="ov-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span>Route</span>
          {r.progress && <span className="count">{r.progress.done}/{r.progress.total}</span>}
          <span className="chev">{open ? "▴" : "▾"}</span>
        </button>
      </div>
      {open && (
        <div className="ov-body">
          <div className="chips">
            {r.styles.map((s) => {
              const ready = providerReady(s.provider);
              return (
                <button key={s.key} className={`chip route-chip${r.shown.has(s.key) ? " on" : ""}`} style={{ "--c": s.color } as React.CSSProperties}
                  onClick={() => toggle(s.key)}
                  title={ready ? `${s.label}: Linie ein-/ausblenden` : `${s.label}: Schlüssel fehlt (VITE_HERE_KEY in app/.env.local)`}>
                  <span className={`swatch${s.dashed ? " dashed" : ""}`} />{s.label}{!ready && " ⚠"}
                </button>
              );
            })}
            <button className={`chip${r.sketch ? " on" : ""}`} onClick={() => r.setSketch(!r.sketch)} title="Die gezeichnete Linie aus der Planung auch dann zeigen, wenn eine Route berechnet ist">
              <span className="swatch sketch" />Skizze
            </button>
          </div>
          <p className="route-hint">
            {de(v.heightM)} m hoch · {de(Math.max(v.lengthM, v.lengthWithRackM ?? 0))} m lang{v.widthM ? ` · ${de(v.widthM)} m breit` : ""}.
            Gestrichelt: mit {de(Math.min(...r.styles.map((s) => s.weightT)))} t gerechnet.
          </p>

          {st && (
            <table className="route-table">
              <thead><tr><th>Tag {st.day}</th><th>km</th><th>Fahrzeit</th><th /></tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.style.key} className={r.shown.has(row.style.key) ? "" : "off"}>
                    <td><span className={`swatch${row.style.dashed ? " dashed" : ""}`} style={{ "--c": row.style.color } as React.CSSProperties} />{row.style.label}</td>
                    <td>{row.result ? de(Math.round(row.result.km)) : "–"}</td>
                    <td>{row.result ? fmtDriveTime(row.result.minutes) : "–"}</td>
                    <td className="route-state">
                      {row.stale && <span className="warn-text" title="Start, Ziel, Sehenswürdigkeiten oder Fahrzeug haben sich geändert">veraltet</span>}
                      {!!row.result?.warnings.length && <span className="warn-text" title={row.result.warnings.join("\n")}> {row.result.warnings.length} Hinweis{row.result.warnings.length > 1 ? "e" : ""}</span>}
                      {row.result && !PROVIDER_INFO[row.style.provider].storable && <span className="muted" title="HERE erlaubt nur 30 Tage Zwischenspeichern; die Route liegt nur in diesem Browser"> lokal</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div className="row route-actions">
            {st && <button className="btn small" disabled={!!r.progress} onClick={() => r.compute([st])}>Tag {st.day} berechnen</button>}
            <button className={`btn small${st ? " ghost" : ""}`} disabled={!!r.progress}
              onClick={() => r.compute(bundle.stages)}>Alle Etappen berechnen</button>
          </div>
          {!canSave && <p className="route-hint">Nicht angemeldet: Routen werden nur angezeigt, nicht gespeichert.</p>}
          {r.errors.length > 0 && (
            <div className="route-errors" onClick={r.clearErrors} title="Klicken zum Ausblenden">
              {r.errors.slice(0, 6).map((e, i) => <p key={i}>{e}</p>)}
              {r.errors.length > 6 && <p>… und {r.errors.length - 6} weitere</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
