#!/usr/bin/env node
/**
 * Importiert die Schottland-2027-Routenkarte (HTML) in den Reiseplaner.
 *   npm run import:schottland -- /pfad/zur/schottland-2027.html
 * Ziel über Umgebungsvariablen, siehe shared/src/config.ts (Standard: ./data als JSON).
 */
import { readFile } from "node:fs/promises";
import { FirestoreStore, actorFromEnv, storeFromEnv } from "@trippa/shared";
import { parseSchottland } from "./schottland-parser.js";

const file = process.argv[2];
if (!file) {
  console.error("Aufruf: npm run import:schottland -- <schottland-2027.html>");
  process.exit(1);
}
const bundle = parseSchottland(await readFile(file, "utf8"), { by: actorFromEnv() });
const store = storeFromEnv();
await store.putTrip(bundle.trip);
if (store instanceof FirestoreStore) {
  await store.putMany(bundle.trip.id, "stages", bundle.stages);
  await store.putMany(bundle.trip.id, "stays", bundle.stays);
  await store.putMany(bundle.trip.id, "pois", bundle.pois);
} else {
  for (const s of bundle.stages) await store.putItem(bundle.trip.id, "stages", s);
  for (const s of bundle.stays) await store.putItem(bundle.trip.id, "stays", s);
  for (const p of bundle.pois) await store.putItem(bundle.trip.id, "pois", p);
}
console.log(`Importiert: ${bundle.trip.name} mit ${bundle.stages.length} Etappen, ${bundle.pois.length} POIs, ${bundle.stays.length} Übernachtungsplätzen.`);
