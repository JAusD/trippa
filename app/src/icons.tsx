import {
  Beer, Bike, Building2, CalendarCheck, Caravan, Castle, Cat, Cog, Dog, Droplet, Flag, Flower2, Landmark, Layers, MapPin,
  Mountain, PlugZap, Recycle, ScrollText, ShowerHead, SquareParking, Tent, Theater, Toilet, Tractor, Trees, Waves,
  type IconNode,
} from "lucide";

/** Icon-Namen aus den Kategorien (Lucide, kebab-case) → Icon-Daten. Neue Icons hier ergänzen. */
const ICONS: Record<string, IconNode> = {
  castle: Castle, landmark: Landmark, "scroll-text": ScrollText, theater: Theater, "flower-2": Flower2,
  mountain: Mountain, waves: Waves, "building-2": Building2, cog: Cog, bike: Bike,
  tent: Tent, caravan: Caravan, tractor: Tractor, beer: Beer, trees: Trees, "square-parking": SquareParking,
  "calendar-check": CalendarCheck, "plug-zap": PlugZap, droplet: Droplet, recycle: Recycle, toilet: Toilet,
  "shower-head": ShowerHead, dog: Dog, cat: Cat, "map-pin": MapPin, layers: Layers, flag: Flag,
};

const attrs = (a: Record<string, unknown>) =>
  Object.entries(a).map(([k, v]) => `${k}="${String(v).replace(/"/g, "&quot;")}"`).join(" ");

/** SVG-Text eines Icons, z. B. für Kartenmarker. */
export function iconSvg(name: string, size = 16, color = "currentColor", stroke = 2.2): string {
  const node = ICONS[name] ?? MapPin;
  const inner = node.map(([tag, a]) => `<${tag} ${attrs(a as Record<string, unknown>)}/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

export function Icon({ name, size = 16, color }: { name: string; size?: number; color?: string }) {
  return <span className="ico" dangerouslySetInnerHTML={{ __html: iconSvg(name, size, color ?? "currentColor", 2) }} />;
}
