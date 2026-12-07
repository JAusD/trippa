import { useCallback, useEffect, useState } from "react";
import { collection, doc, onSnapshot, query, where } from "firebase/firestore";
import { applyChanges, normalizeBundle, normalizeStage, normalizeTrip, type Change, type Poi, type Stage, type Stay, type Trip, type TripBundle } from "@trippa/shared/browser";
import { firebase, firebaseConfigured } from "./firebase";

export const dataMode: "firestore" | "lokal" = firebaseConfigured ? "firestore" : "lokal";

/** Reisen, auf die die angemeldete Person Zugriff hat (Firestore) bzw. alle lokalen Dateien. */
export function useTrips(email: string | null): { trips: Trip[]; error?: string; reload: () => void } {
  const [state, setState] = useState<{ trips: Trip[]; error?: string }>({ trips: [] });
  const [n, setN] = useState(0);
  const reload = useCallback(() => setN((x) => x + 1), []);
  useEffect(() => {
    if (dataMode === "lokal") {
      fetch("/api/trips").then((r) => r.json())
        .then((t: Trip[] | null) => setState({ trips: (t ?? []).filter(Boolean).map((x) => normalizeTrip(x)).sort((a, b) => a.startDate.localeCompare(b.startDate)) }))
        .catch((e) => setState({ trips: [], error: String(e) }));
      return;
    }
    const fb = firebase();
    if (!fb || !email) { setState({ trips: [] }); return; }
    const q = query(collection(fb.db, "trips"), where("members", "array-contains", email));
    return onSnapshot(q,
      (s) => setState({ trips: s.docs.map((d) => normalizeTrip(d.data() as Trip)).sort((a, b) => a.startDate.localeCompare(b.startDate)) }),
      (e) => setState({ trips: [], error: e.message }));
  }, [email, n]);
  return { ...state, reload };
}

/**
 * Eine Reise mit allen Einträgen. Firestore: live (Änderungen der anderen erscheinen sofort). Lokal: alle 5 s neu laden.
 * `apply` zeigt eigene Änderungen sofort an, noch bevor der Speicher sie bestätigt.
 */
export function useTripBundle(tripId: string | null): { bundle: TripBundle | null; error?: string; apply: (c: Change[]) => void } {
  const [bundle, setBundle] = useState<TripBundle | null>(null);
  const [error, setError] = useState<string>();
  useEffect(() => {
    setBundle(null);
    setError(undefined);
    if (!tripId) return;
    if (dataMode === "lokal") {
      let stop = false;
      const load = () => fetch(`/api/trips/${tripId}`).then((r) => r.json())
        .then((b) => { if (!stop && b) setBundle(normalizeBundle(b)); }).catch((e) => setError(String(e)));
      load();
      const t = setInterval(load, 5000);
      return () => { stop = true; clearInterval(t); };
    }
    const fb = firebase()!;
    const parts: { trip?: Trip; stages?: Stage[]; stays?: Stay[]; pois?: Poi[] } = {};
    const emit = () => {
      if (parts.trip && parts.stages && parts.stays && parts.pois) {
        setBundle({ trip: parts.trip, stages: [...parts.stages].sort((a, b) => a.day - b.day), stays: parts.stays, pois: parts.pois });
      }
    };
    const onErr = (e: Error) => setError(e.message);
    const ref = doc(fb.db, "trips", tripId);
    const unsubs = [
      onSnapshot(ref, (d) => {
        // gelöschte Reise: Dokument fehlt
        if (!d.exists()) { setBundle(null); return; }
        parts.trip = normalizeTrip(d.data() as Trip); emit();
      }, onErr),
      onSnapshot(collection(ref, "stages"), (s) => { parts.stages = s.docs.map((d) => normalizeStage(d.data() as Stage)); emit(); }, onErr),
      onSnapshot(collection(ref, "stays"), (s) => { parts.stays = s.docs.map((d) => d.data() as Stay); emit(); }, onErr),
      onSnapshot(collection(ref, "pois"), (s) => { parts.pois = s.docs.map((d) => d.data() as Poi); emit(); }, onErr),
    ];
    return () => unsubs.forEach((u) => u());
  }, [tripId]);
  const apply = useCallback((c: Change[]) => setBundle((b) => (b ? applyChanges(b, c) : b)), []);
  return { bundle, error, apply };
}
