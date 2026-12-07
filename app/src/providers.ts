import type { StyleSpecification } from "maplibre-gl";

export interface Provider {
  id: string;
  label: string;
  available: boolean;
  style: () => Promise<StyleSpecification | string>;
}

const raster = (tiles: string[], attribution: string, maxzoom = 19): StyleSpecification => ({
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: { base: { type: "raster", tiles, tileSize: 256, attribution, maxzoom } },
  layers: [{ id: "base", type: "raster", source: "base" }],
});

const googleKey = import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined;

/** Google 2D-Kacheln über die Map Tiles API: erst Sitzung anlegen, dann Kacheln mit Sitzungstoken laden. */
async function googleStyle(mapType: "roadmap" | "satellite" | "terrain"): Promise<StyleSpecification> {
  const r = await fetch(`https://tile.googleapis.com/v1/createSession?key=${googleKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mapType, language: "de-DE", region: "DE", ...(mapType === "terrain" ? { layerTypes: ["layerRoadmap"] } : {}) }),
  });
  if (!r.ok) throw new Error(`Google Map Tiles: ${r.status} ${await r.text()}`);
  const { session } = await r.json();
  return raster([`https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${session}&key=${googleKey}`], "Kartendaten © Google", 22);
}

export const PROVIDERS: Provider[] = [
  { id: "google", label: "Google Karte", available: !!googleKey, style: () => googleStyle("roadmap") },
  { id: "google-sat", label: "Google Satellit", available: !!googleKey, style: () => googleStyle("satellite") },
  { id: "osm", label: "OpenStreetMap", available: true, style: async () => "https://tiles.openfreemap.org/styles/liberty" },
  { id: "hell", label: "OSM hell", available: true, style: async () => "https://tiles.openfreemap.org/styles/positron" },
  {
    id: "topo", label: "Topografisch", available: true,
    style: async () => raster(["https://a.tile.opentopomap.org/{z}/{x}/{y}.png", "https://b.tile.opentopomap.org/{z}/{x}/{y}.png"],
      "Kartendaten © OpenStreetMap-Mitwirkende, SRTM | Darstellung © OpenTopoMap (CC-BY-SA)", 17),
  },
];

/** Namen der Karten für Auswahllisten (auch für Abschnitte). */
export const MAP_LABELS: [string, string][] = PROVIDERS.filter((p) => p.available).map((p) => [p.id, p.label]);

export function defaultProvider(preferred?: string): string {
  const p = PROVIDERS.find((x) => x.id === preferred && x.available) ?? PROVIDERS.find((x) => x.available)!;
  return p.id;
}
