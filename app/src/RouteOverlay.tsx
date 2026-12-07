import { useState } from "react";
import { PROVIDER_INFO, defaultVehicle, fmtDriveTime, fmtEur, type RouteToll, prefsText, routePoints, stageVehicle, type TripBundle } from "@trippa/shared/browser";
import { useDraggable } from "./drag";
import { providerReady, type RoutesState } from "./routes";
import { PinchList, PinchPanel } from "./PinchPanel";
import { ErrorBoundary } from "./ErrorBoundary";

const de = (n: number) => n.toLocaleString("de-DE");

/** Mautbetrag mit Hinweis (Länder, Systeme, Vignetten) als Tooltip. */
function Toll({ t }: { t?: RouteToll }) {
  if (!t) return <td className="toll muted">–</td>;
  const tip = [
    t.systems.length ? `Maut: ${t.systems.join(", ")}` : "Keine Streckenmaut",
    t.countries.length ? `Länder: ${t.countries.join(", ")}` : "",
    t.vignettes.length ? `Vignette nötig: ${t.vignettes.map((v) => `${v.name}${v.eur !== undefined ? ` (${fmtEur(v.eur)})` : ""}`).join(", ")}` : "",
    t.incomplete ? "Nicht alle Beträge ließen sich in Euro umrechnen; die Summe ist zu niedrig." : "",
    "Günstigster Tarif je Mautstelle, laut HERE.",
  ].filter(Boolean).join("\n");
  return <td className="toll" title={tip}>{fmtEur(t.eur)}{t.incomplete ? "+" : ""}{t.vignettes.length ? <span className="vig"> +V</span> : null}</td>;
}

/** Nennung der Routing-Anbieter, z. B. „Stadia Maps (© OpenStreetMap), HERE und Google“. */
function credit(providers: (keyof typeof PROVIDER_INFO)[]): string {
  const NAMES = { stadia: "Stadia Maps (© OpenStreetMap)", here: "HERE", google: "Google" } as const;
  const names = [...new Set(providers)].map((p) => NAMES[p]);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} und ${names.at(-1)}` : names[0] ?? "–";
}

interface Props {
  bundle: TripBundle;
  routes: RoutesState;
  selectedDay: number | null;
  canSave: boolean;
}

/** Overlay unten rechts: Routenvarianten (Anbieter × Gewicht) wählen, berechnen und vergleichen. */
export function RouteOverlay(p: Props) {
  const [open, setOpen] = useRouteOpen();
  const { ref, pos, onGrip, reset } = useDraggable("trippa.routePos", true);
  return (
    <div ref={ref} className={`overlay route-overlay${open ? " open" : ""}`}
      style={pos ? { left: pos.x, top: pos.y, bottom: "auto", right: "auto", maxHeight: `calc(100% - ${pos.y + 10}px)` } : undefined}>
      <div className="ov-head">
        <span className="grip" onPointerDown={onGrip} onDoubleClick={reset} title="Ziehen zum Verschieben, Doppelklick setzt zurück" aria-label="Routen verschieben">⠿</span>
        <RouteToggle open={open} onOpen={setOpen} progress={p.routes.progress} />
      </div>
      {(open || p.routes.activeItem) && (
        <div className="ov-body">
          {p.routes.activeItem && <ErrorBoundary inline="Die Engstelle" key={p.routes.activeItem.id}><PinchPanel bundle={p.bundle} routes={p.routes} item={p.routes.activeItem} canSave={p.canSave} /></ErrorBoundary>}
          {open && <ErrorBoundary inline="Das Routen-Panel"><RouteControls {...p} /></ErrorBoundary>}
        </div>
      )}
    </div>
  );
}

/** Routen in der Seitenleiste (bei offener Leiste statt des Overlays). */
export function RouteSection(p: Props) {
  const [open, setOpen] = useRouteOpen();
  return (
    <section className="route-section">
      <RouteToggle open={open} onOpen={setOpen} progress={p.routes.progress} />
      {p.routes.activeItem && <ErrorBoundary inline="Die Engstelle" key={p.routes.activeItem.id}><PinchPanel bundle={p.bundle} routes={p.routes} item={p.routes.activeItem} canSave={p.canSave} /></ErrorBoundary>}
      {open && <ErrorBoundary inline="Das Routen-Panel"><RouteControls {...p} /></ErrorBoundary>}
    </section>
  );
}

function useRouteOpen(): [boolean, (o: boolean) => void] {
  const [open, setOpenRaw] = useState(localStorage.getItem("trippa.routeOpen") !== "zu");
  return [open, (o) => { setOpenRaw(o); localStorage.setItem("trippa.routeOpen", o ? "auf" : "zu"); }];
}

function RouteToggle({ open, onOpen, progress }: { open: boolean; onOpen: (o: boolean) => void; progress: RoutesState["progress"] }) {
  return (
    <button className="ov-toggle" onClick={() => onOpen(!open)} aria-expanded={open}>
      <span>Route</span>
      {progress && <span className="count">{progress.done}/{progress.total}</span>}
      <span className="chev">{open ? "▴" : "▾"}</span>
    </button>
  );
}

/** Varianten-Chips, Vergleichstabelle und Knöpfe; im Overlay und in der Seitenleiste gleich. */
function RouteControls({ bundle, routes: r, selectedDay, canSave }: Props) {
  const st = selectedDay ? bundle.stages.find((s) => s.day === selectedDay) : undefined;
  const rows = st ? r.rows(st) : [];
  // Teilstrecken: für die angeklickte Variante, sonst die erste sichtbare mit Ergebnis
  const [detailKey, setDetailKey] = useState<string | null>(null);
  const detail = rows.find((x) => x.style.key === detailKey && x.result) ?? rows.find((x) => r.shown.has(x.style.key) && x.result);
  const labels = st ? routePoints(bundle, st).map((p) => p.label) : [];
  const toggle = (k: string) => { const n = new Set(r.shown); n.has(k) ? n.delete(k) : n.add(k); r.setShown(n); };
  const v = st ? stageVehicle(bundle, st) : defaultVehicle(bundle.trip);
  const multi = bundle.trip.vehicles.length > 1;
  const pref = prefsText(v.prefs);
  // Leichtgewicht dieses Profils (gestrichelt)
  const dashed = (st ? rows.map((x) => x.style) : r.styles).filter((s) => s.dashed).map((s) => s.weightT);
  const lightT = dashed.length ? Math.min(...dashed) : NaN;

  return (
        <div className="route-controls">
          <div className="chips">
            {r.styles.map((s) => {
              const ready = providerReady(s.provider);
              return (
                <button key={s.key} className={`chip route-chip${r.shown.has(s.key) ? " on" : ""}`} style={{ "--c": s.color } as React.CSSProperties}
                  onClick={() => toggle(s.key)}
                  title={ready ? `${s.label}: Linie ein-/ausblenden${s.weightT ? "" : " (Pkw-Route ohne Fahrzeugmaße, nur zum Vergleich)"}` : `${s.label}: Schlüssel fehlt (${s.provider === "google" ? "VITE_GOOGLE_MAPS_KEY mit Routes API" : "VITE_HERE_KEY"} in app/.env.local)`}>
                  <span className={`swatch${s.dashed ? " dashed" : ""}`} />{s.label}{!ready && " ⚠"}
                </button>
              );
            })}
            <button className={`chip${r.showDiffs ? " on" : ""}`} style={{ "--c": "#b35c00" } as React.CSSProperties} onClick={() => r.setShowDiffs(!r.showDiffs)}
              title="Abschnitte der leichten Route markieren, die die schwere Route meidet (dort gilt meist eine Beschränkung für das höhere Gewicht)">
              <span className="swatch diff" />Engstellen
            </button>
            <button className={`chip${r.sketch ? " on" : ""}`} onClick={() => r.setSketch(!r.sketch)} title="Die gezeichnete Linie aus der Planung auch dann zeigen, wenn eine Route berechnet ist">
              <span className="swatch sketch" />Skizze
            </button>
          </div>
          <p className="route-hint">
            {(multi || pref) && <><b>{v.name}</b>{st ? "" : " (Standard)"}: </>}
            {de(v.heightM)} m hoch · {de(Math.max(v.lengthM, v.lengthWithRackM ?? 0))} m lang{v.widthM ? ` · ${de(v.widthM)} m breit` : ""}{pref ? ` · ${pref}` : ""}.
            {Number.isFinite(lightT) && <> Gestrichelt: mit {de(lightT)} t gerechnet.</>}
            {r.styles.some((s) => s.provider === "google") && " Google rechnet als Pkw ohne Maße."}
            {r.showDiffs && " Orange markiert: Abschnitte, die nur die leichte Route nimmt."}
          </p>

          {st && (
            <table className="route-table">
              <thead><tr><th>Tag {st.day}</th><th>km</th><th>Fahrzeit</th>{rows.some((x) => x.result?.toll) && <th title="Maut ohne Vignetten (nur HERE); +V: Vignette nötig">Maut</th>}<th /></tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.style.key} className={`${r.shown.has(row.style.key) ? "" : "off"}${detail?.style.key === row.style.key ? " detail" : ""}`}
                    onClick={() => setDetailKey(row.style.key)} title="Klicken: Teilstrecken dieser Variante zeigen">
                    <td><span className={`swatch${row.style.dashed ? " dashed" : ""}`} style={{ "--c": row.style.color } as React.CSSProperties} />{row.style.label}</td>
                    <td>{row.result ? de(Math.round(row.result.km)) : "–"}</td>
                    <td>{row.result ? fmtDriveTime(row.result.minutes) : "–"}</td>
                    {rows.some((x) => x.result?.toll) && <Toll t={row.result?.toll} />}
                    <td className="route-state">
                      {(() => {
                        const d = r.diffs.filter((x) => x.day === st.day && x.provider === row.style.provider && x.lightT === row.style.weightT);
                        if (!d.length) return null;
                        const km = d.reduce((a, x) => a + x.km, 0);
                        return <span className="diff-text" title={`Die ${de(d[0]!.heavyT)}-t-Route meidet ${d.length} Abschnitt${d.length > 1 ? "e" : ""} dieser Route (${de(Math.round(km * 10) / 10)} km). Dort gilt vermutlich eine Beschränkung über ${de(row.style.weightT)} t.`}>
                          {d.length} Engstelle{d.length > 1 ? "n" : ""}{" "}
                        </span>;
                      })()}
                      {row.stale && <span className="warn-text" title="Start, Ziel, Sehenswürdigkeiten oder Fahrzeug haben sich geändert">veraltet</span>}
                      {!!row.result?.warnings.length && <span className="warn-text" title={row.result.warnings.join("\n")}> {row.result.warnings.length} Hinweis{row.result.warnings.length > 1 ? "e" : ""}</span>}
                      {row.result && !PROVIDER_INFO[row.style.provider].storable && <span className="muted" title={`${PROVIDER_INFO[row.style.provider].label} erlaubt nur 30 Tage Zwischenspeichern; die Route liegt nur in diesem Browser`}> lokal</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {st && <PinchList routes={r} day={st.day} />}

          {st && detail?.result && labels.length > 1 && (
            <table className="route-table legs-table">
              <thead><tr><th colSpan={detail.result.toll ? 4 : 3}>Teilstrecken · <span className={`swatch${detail.style.dashed ? " dashed" : ""}`} style={{ "--c": detail.style.color } as React.CSSProperties} />{detail.style.label}</th></tr></thead>
              <tbody>
                {(detail.result.legs ?? []).length === labels.length - 1
                  ? (detail.result.legs ?? []).map((l, i) => (
                    <tr key={i}>
                      <td className="leg-name">{labels[i]} → {labels[i + 1]}</td>
                      <td>{de(Math.round(l.km))}</td>
                      <td>{fmtDriveTime(l.minutes)}</td>
                      {detail.result!.toll && <td className="toll">{l.tollEur !== undefined ? fmtEur(l.tollEur) : "–"}</td>}
                    </tr>
                  ))
                  : <tr><td colSpan={detail.result.toll ? 4 : 3} className="muted">Teilstrecken nach erneutem Berechnen von Tag {st.day}.</td></tr>}
              </tbody>
            </table>
          )}

          {!st && r.totals.some((t) => t.n) && (
            <table className="route-table">
              <thead><tr><th>Reise gesamt</th><th>km</th><th>Fahrzeit</th>{r.totals.some((t) => t.toll) && <th title="Maut ohne Vignetten (nur HERE, alle Etappen berechnet); +V: Vignette nötig">Maut</th>}<th>Etappen</th></tr></thead>
              <tbody>
                {r.totals.map((t) => (
                  <tr key={t.style.key} className={r.shown.has(t.style.key) ? "" : "off"}>
                    <td><span className={`swatch${t.style.dashed ? " dashed" : ""}`} style={{ "--c": t.style.color } as React.CSSProperties} />{t.style.label}</td>
                    <td>{t.n ? de(Math.round(t.km)) : "–"}</td>
                    <td>{t.n ? fmtDriveTime(t.minutes) : "–"}</td>
                    {r.totals.some((x) => x.toll) && <Toll t={t.toll} />}
                    <td className="route-state">{t.n}/{t.of}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!st && (() => {
            const vig = r.totals.flatMap((t) => t.toll?.vignettes ?? []).filter((v, i, a) => a.findIndex((x) => x.name === v.name) === i);
            return vig.length ? <p className="route-hint">Vignetten (einmal je Reise, nicht in der Maut enthalten): {vig.map((v) => `${v.name}${v.eur !== undefined ? ` ${fmtEur(v.eur)}` : ""}`).join(", ")}.</p> : null;
          })()}

          <div className="row route-actions">
            {st && <button className="btn small" disabled={!!r.progress} onClick={() => r.compute([st])}>Tag {st.day} berechnen</button>}
            <button className={`btn small${st ? " ghost" : ""}`} disabled={!!r.progress}
              onClick={() => r.compute(bundle.stages)}>Alle {bundle.stages.length} Etappen berechnen</button>
          </div>
          {/* Nennung nur der Anbieter, die hier gerechnet werden (ein Abschnitt kann sie einschränken). */}
          <p className="route-hint route-credit">Routing bereitgestellt von {credit(r.styles.map((s) => s.provider))}.</p>
          {!canSave && <p className="route-hint">Nicht angemeldet: Routen werden nur angezeigt, nicht gespeichert.</p>}
          {r.errors.length > 0 && (
            <div className="route-errors" onClick={r.clearErrors} title="Klicken zum Ausblenden">
              {r.errors.slice(0, 6).map((e, i) => <p key={i}>{e}</p>)}
              {r.errors.length > 6 && <p>… und {r.errors.length - 6} weitere</p>}
            </div>
          )}
        </div>
  );
}
