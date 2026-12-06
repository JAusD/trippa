#!/usr/bin/env node
/** Sichert eine Reise (oder alle) aus der eingestellten Speicherschicht als JSON in einen Ordner. */
import { FileStore, storeFromEnv } from "@trippa/shared";

const [tripId, dir] = process.argv.slice(2);
if (!tripId || !dir) {
  console.error("Aufruf: tsx tools/src/backup.ts <tripId|alle> <zielordner>");
  process.exit(1);
}
const src = storeFromEnv();
const dst = new FileStore(dir);
const ids = tripId === "alle" ? (await src.listTrips()).map((t) => t.id) : [tripId];
for (const id of ids) {
  const b = await src.getTrip(id);
  if (!b) { console.error(`Reise ${id} nicht gefunden`); continue; }
  await dst.putTrip(b.trip);
  for (const k of ["stages", "stays", "pois"] as const) for (const it of b[k]) await dst.putItem(id, k, it as any);
  console.log(`Gesichert: ${id} (${b.stages.length} Etappen, ${b.pois.length} POIs, ${b.stays.length} Plätze)`);
}
