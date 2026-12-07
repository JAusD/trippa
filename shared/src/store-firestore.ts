import { applicationDefault, cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { readFileSync } from "node:fs";
import { normalizeBundle, normalizeStage, normalizeTrip, type Store } from "./store.js";
import { ITEM_KINDS, type ItemKind, type ItemOf, type Stage, type Trip, type TripBundle } from "./schema.js";
import type { ResearchSnapshot } from "./research-jobs.js";

/**
 * Firestore-Struktur:
 *   trips/{tripId}                 Reise (Name, Zeitraum, Fahrzeug, Mitglieder, Kategorien)
 *   trips/{tripId}/stages/{id}     Etappen
 *   trips/{tripId}/stays/{id}      Übernachtungsplätze
 *   trips/{tripId}/pois/{id}       Sehenswürdigkeiten
 * Jeder Eintrag ist ein eigenes Dokument, damit zwei Personen gleichzeitig arbeiten können.
 *
 * Der MCP-Server nutzt ein Dienstkonto (Admin-Zugriff, lokal auf eurem Rechner).
 * Die Desktop-App nutzt später das Web-SDK mit Google-Login und den Sicherheitsregeln.
 */
export class FirestoreStore implements Store {
  private readonly db: Firestore;

  constructor(opts: { serviceAccountPath?: string; projectId?: string } = {}) {
    let app: App;
    if (getApps().length) app = getApps()[0]!;
    else if (opts.serviceAccountPath) {
      const sa = JSON.parse(readFileSync(opts.serviceAccountPath, "utf8"));
      app = initializeApp({ credential: cert(sa), projectId: opts.projectId ?? sa.project_id });
    } else {
      app = initializeApp({ credential: applicationDefault(), projectId: opts.projectId });
    }
    this.db = getFirestore(app);
  }

  async listTrips(): Promise<Trip[]> {
    const snap = await this.db.collection("trips").get();
    return snap.docs.map((d) => normalizeTrip(d.data() as Trip)).sort((a, b) => a.startDate.localeCompare(b.startDate));
  }

  async getTrip(tripId: string): Promise<TripBundle | null> {
    const ref = this.db.collection("trips").doc(tripId);
    const doc = await ref.get();
    if (!doc.exists) return null;
    const [stages, stays, pois] = await Promise.all(
      ITEM_KINDS.map(async (k) => (await ref.collection(k).get()).docs.map((d) => d.data())),
    );
    return normalizeBundle({
      trip: doc.data() as Trip,
      stages: (stages as Stage[]).sort((a, b) => a.day - b.day),
      stays: stays as TripBundle["stays"],
      pois: pois as TripBundle["pois"],
    });
  }

  async putTrip(trip: Trip) {
    await this.db.collection("trips").doc(trip.id).set(strip(trip));
  }

  async deleteTrip(tripId: string) {
    const ref = this.db.collection("trips").doc(tripId);
    if (!(await ref.get()).exists) return false;
    for (const k of ITEM_KINDS) {
      const docs = (await ref.collection(k).get()).docs;
      for (let i = 0; i < docs.length; i += 400) {
        const batch = this.db.batch();
        for (const d of docs.slice(i, i + 400)) batch.delete(d.ref);
        await batch.commit();
      }
    }
    await ref.delete();
    return true;
  }

  async putItem<K extends ItemKind>(tripId: string, kind: K, item: ItemOf<K>) {
    await this.db.collection("trips").doc(tripId).collection(kind).doc(item.id).set(strip(item));
  }

  async deleteItem(tripId: string, kind: ItemKind, itemId: string) {
    const ref = this.db.collection("trips").doc(tripId).collection(kind).doc(itemId);
    const doc = await ref.get();
    if (!doc.exists) return false;
    await ref.delete();
    return true;
  }

  /**
   * Beobachtet alle Reisen und Etappen live (für den Recherche-Wächter). Firestore schickt nach dem ersten
   * Stand nur noch geänderte Dokumente; gelesen und berechnet werden also nur Änderungen.
   */
  watchResearch(onChange: (s: ResearchSnapshot) => void, onError: (e: Error) => void): () => void {
    const trips = new Map<string, Trip>();
    const stages = new Map<string, { tripId: string; stage: Stage }>();
    let tripsReady = false, stagesReady = false;
    const emit = () => {
      if (tripsReady && stagesReady) onChange({ trips: [...trips.values()], stages: [...stages.values()] });
    };
    const offTrips = this.db.collection("trips").onSnapshot((snap) => {
      for (const ch of snap.docChanges()) {
        if (ch.type === "removed") trips.delete(ch.doc.id);
        else trips.set(ch.doc.id, normalizeTrip(ch.doc.data() as Trip));
      }
      tripsReady = true;
      emit();
    }, onError);
    const offStages = this.db.collectionGroup("stages").onSnapshot((snap) => {
      for (const ch of snap.docChanges()) {
        const tripId = ch.doc.ref.parent.parent?.id;
        if (!tripId) continue;
        if (ch.type === "removed") stages.delete(ch.doc.ref.path);
        else stages.set(ch.doc.ref.path, { tripId, stage: normalizeStage(ch.doc.data() as Stage) });
      }
      stagesReady = true;
      emit();
    }, onError);
    return () => { offTrips(); offStages(); };
  }

  /** Viele Einträge in Stapeln zu je 400 schreiben (Firestore erlaubt 500 pro Stapel). */
  async putMany<K extends ItemKind>(tripId: string, kind: K, items: ItemOf<K>[]) {
    const col = this.db.collection("trips").doc(tripId).collection(kind);
    for (let i = 0; i < items.length; i += 400) {
      const batch = this.db.batch();
      for (const it of items.slice(i, i + 400)) batch.set(col.doc(it.id), strip(it));
      await batch.commit();
    }
  }
}

/** Firestore lehnt `undefined` ab; JSON-Rundreise entfernt solche Felder. */
function strip<T>(x: T): T {
  return JSON.parse(JSON.stringify(x));
}
