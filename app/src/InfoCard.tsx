import { useDraggable } from "./drag";

/** Infokarte über der Karte (bei eingeklappter Seitenleiste); verschiebbar am Griff, schließen mit × oder Esc. */
export function InfoCard({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const { ref, pos, onGrip, reset } = useDraggable("trippa.infoPos", true);
  return (
    <div ref={ref} className="overlay info-overlay" role="dialog" aria-label="Infokarte"
      style={pos ? { left: pos.x, top: pos.y, bottom: "auto", maxHeight: `calc(100% - ${pos.y + 10}px)` } : undefined}>
      <div className="info-bar">
        <span className="grip" onPointerDown={onGrip} onDoubleClick={reset} title="Ziehen zum Verschieben, Doppelklick setzt zurück" aria-label="Infokarte verschieben">⠿</span>
        <button className="info-close" onClick={onClose} aria-label="Infokarte schließen" title="Schließen (Esc)">×</button>
      </div>
      {children}
    </div>
  );
}
