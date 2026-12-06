import type { TripBundle } from "./schema.js";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

/** KML für Google My Maps / Google Earth: Etappen als Linien, POIs und Plätze als Punkte in Ordnern. */
export function toKml(b: TripBundle): string {
  const pm = (name: string, desc: string, style: string, geom: string) =>
    `<Placemark><name>${esc(name)}</name><description>${esc(desc)}</description><styleUrl>#${style}</styleUrl>${geom}</Placemark>`;
  const pt = (lat: number, lon: number) => `<Point><coordinates>${lon},${lat},0</coordinates></Point>`;
  const stages = b.stages
    .filter((s) => s.waypoints.length > 1)
    .map((s) => pm(`Tag ${s.day}: ${s.title}`, [s.date, s.km ? `${s.km} km` : "", s.driveTime ?? ""].filter(Boolean).join(" · "), "route",
      `<LineString><tessellate>1</tessellate><coordinates>${s.waypoints.map(([la, lo]) => `${lo},${la},0`).join(" ")}</coordinates></LineString>`));
  const pois = b.pois.map((p) => pm(p.name, `${p.priority} see · ${p.categories.join(", ")}${p.note ? " · " + p.note : ""}`, `poi-${p.priority}`, pt(p.lat, p.lon)));
  const stays = b.stays.map((s) => pm(s.name, `${s.type}${s.note ? " · " + s.note : ""}`, "stay", pt(s.lat, s.lon)));
  const style = (id: string, color: string, line = false) =>
    line ? `<Style id="${id}"><LineStyle><color>${color}</color><width>4</width></LineStyle></Style>`
         : `<Style id="${id}"><IconStyle><color>${color}</color></IconStyle></Style>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(b.trip.name)}</name>
${style("route", "ff2e10c8", true)}${style("poi-Must", "ff2e10c8")}${style("poi-Should", "ff00a5ff")}${style("poi-Could", "ffaaaaaa")}${style("stay", "ff3d6b1f")}
<Folder><name>Etappen</name>${stages.join("")}</Folder>
<Folder><name>Sehenswürdigkeiten</name>${pois.join("")}</Folder>
<Folder><name>Übernachtung</name>${stays.join("")}</Folder>
</Document></kml>
`;
}
