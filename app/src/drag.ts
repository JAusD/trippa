import { useEffect, useRef, useState } from "react";

/**
 * Verschieben per Griff. Die Position bleibt im Browser gespeichert und wird im Kartenbereich gehalten,
 * auch wenn das Fenster kleiner wird oder die Seitenleiste auf- und zuklappt.
 */
export function useDraggable(key: string, visible: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() => {
    try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; }
  });
  const clamp = (x: number, y: number) => {
    const el = ref.current, parent = el?.parentElement;
    if (!el || !parent) return { x, y };
    const maxX = parent.clientWidth - el.offsetWidth - 4, maxY = parent.clientHeight - 40;
    return { x: Math.round(Math.max(4, Math.min(x, maxX))), y: Math.round(Math.max(4, Math.min(y, maxY))) };
  };
  useEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    const ro = new ResizeObserver(() => setPos((p) => (p ? clamp(p.x, p.y) : p)));
    ro.observe(parent);
    return () => ro.disconnect();
  }, [visible]);
  const onGrip = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX - el.offsetLeft, startY = e.clientY - el.offsetTop;
    let last = { x: el.offsetLeft, y: el.offsetTop };
    const move = (ev: PointerEvent) => { last = clamp(ev.clientX - startX, ev.clientY - startY); setPos(last); };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("dragging");
      localStorage.setItem(key, JSON.stringify(last));
    };
    document.body.classList.add("dragging");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const reset = () => { localStorage.removeItem(key); setPos(null); };
  return { ref, pos, onGrip, reset };
}

