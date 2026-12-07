import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { normalizeBundle, type Store } from "./store.js";
import type { ItemKind, ItemOf, Trip, TripBundle } from "./schema.js";

/** Eine JSON-Datei pro Reise in einem Ordner. Für Tests, Offline-Arbeit und Sicherungen. */
export class FileStore implements Store {
  constructor(private readonly dir: string) {}

  private file(tripId: string) {
    return join(this.dir, `${tripId}.json`);
  }

  private async read(tripId: string): Promise<TripBundle | null> {
    try {
      return normalizeBundle(JSON.parse(await readFile(this.file(tripId), "utf8")) as TripBundle);
    } catch (e: any) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }

  private async write(b: TripBundle) {
    await mkdir(this.dir, { recursive: true });
    const tmp = this.file(b.trip.id) + ".tmp";
    await writeFile(tmp, JSON.stringify(b, null, 2) + "\n", "utf8");
    await rename(tmp, this.file(b.trip.id));
  }

  async listTrips(): Promise<Trip[]> {
    let names: string[] = [];
    try {
      names = (await readdir(this.dir)).filter((n) => n.endsWith(".json"));
    } catch (e: any) {
      if (e.code === "ENOENT") return [];
      throw e;
    }
    const out: Trip[] = [];
    for (const n of names) {
      const b = await this.read(n.slice(0, -5));
      if (b) out.push(b.trip);
    }
    return out.sort((a, b) => a.startDate.localeCompare(b.startDate));
  }

  async getTrip(tripId: string) {
    return this.read(tripId);
  }

  async putTrip(trip: Trip) {
    const b = (await this.read(trip.id)) ?? { trip, stages: [], stays: [], pois: [] };
    b.trip = trip;
    await this.write(b);
  }

  async deleteTrip(tripId: string) {
    try {
      await unlink(this.file(tripId));
      return true;
    } catch (e: any) {
      if (e.code === "ENOENT") return false;
      throw e;
    }
  }

  async putItem<K extends ItemKind>(tripId: string, kind: K, item: ItemOf<K>) {
    const b = await this.read(tripId);
    if (!b) throw new Error(`Reise ${tripId} gibt es nicht`);
    const list = b[kind] as ItemOf<K>[];
    const i = list.findIndex((x) => x.id === item.id);
    if (i >= 0) list[i] = item;
    else list.push(item);
    if (kind === "stages") (b.stages).sort((a, c) => a.day - c.day);
    await this.write(b);
  }

  async deleteItem(tripId: string, kind: ItemKind, itemId: string) {
    const b = await this.read(tripId);
    if (!b) return false;
    const list = b[kind] as { id: string }[];
    const i = list.findIndex((x) => x.id === itemId);
    if (i < 0) return false;
    list.splice(i, 1);
    await this.write(b);
    return true;
  }
}
