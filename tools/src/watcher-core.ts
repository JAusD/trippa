import { FirestoreStore, ResearchQueue, openResearchJobs, type JobBatch, type ResearchSnapshot, type ResearchWorker, type Store } from "@trippa/shared";

/** Liefert den jeweils aktuellen Stand aller Reisen und Etappen; gibt eine Funktion zum Beenden zurück. */
export type ResearchSource = (onChange: (s: ResearchSnapshot) => void, onError: (e: Error) => void) => () => void;

/** Firestore: live über Snapshot-Listener (liest nach dem Start nur Änderungen). */
export const firestoreSource = (store: FirestoreStore): ResearchSource => (onChange, onError) => store.watchResearch(onChange, onError);

/** Lokale Dateien (oder jede andere Speicherschicht): in festen Abständen alles lesen. */
export function pollSource(store: Store, intervalMs: number): ResearchSource {
  return (onChange, onError) => {
    let stopped = false;
    let timer: NodeJS.Timeout | undefined;
    const read = async () => {
      try {
        const trips = await store.listTrips();
        const stages: ResearchSnapshot["stages"] = [];
        for (const t of trips) {
          const b = await store.getTrip(t.id);
          for (const stage of b?.stages ?? []) stages.push({ tripId: t.id, stage });
        }
        if (!stopped) onChange({ trips, stages });
      } catch (e) {
        if (!stopped) onError(e as Error);
      }
      if (!stopped) timer = setTimeout(read, intervalMs);
    };
    void read();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  };
}

export function sourceFor(store: Store, pollMs: number): ResearchSource {
  return store instanceof FirestoreStore ? firestoreSource(store) : pollSource(store, pollMs);
}

const describe = (b: JobBatch) =>
  `${b.kind === "engstelle" ? "Engstellen" : "Landesinfo"} in ${b.tripId}: ${b.jobs.map((j) => (j.day ? `Tag ${j.day} ${j.ref}` : j.ref.toUpperCase())).join(", ")}`;

export interface Watcher {
  /** Beendet Quelle und laufenden Durchgang. */
  stop(): Promise<void>;
  /** Ist erfüllt, wenn im Modus `once` alles abgearbeitet ist (sonst erst nach stop). */
  finished: Promise<void>;
}

/**
 * Verbindet Quelle, Warteschlange und Abarbeiter. Es läuft immer nur ein Durchgang gleichzeitig.
 * once: nur den ersten Stand abarbeiten und dann enden (für Tests oder einen Aufruf per Hand).
 * dryRun: nur ausgeben, was laufen würde.
 */
export function startWatcher(o: {
  source: ResearchSource; worker: ResearchWorker; queue?: ResearchQueue;
  log?: (msg: string) => void; tickMs?: number; once?: boolean; dryRun?: boolean;
}): Watcher {
  const log = o.log ?? ((m: string) => console.log(`${new Date().toISOString()} ${m}`));
  const queue = o.queue ?? new ResearchQueue(o.once ? { settleMs: 0 } : {});
  const abort = new AbortController();
  let busy: Promise<void> | undefined;
  let stopped = false;
  let snapshots = 0;
  const warned = new Set<string>();
  let finish!: () => void;
  const finished = new Promise<void>((r) => { finish = r; });

  const step = async () => {
    if (busy || stopped) return;
    const batch = queue.due()[0];
    if (!batch) {
      for (const j of queue.givenUp()) {
        if (warned.has(j.key)) continue;
        warned.add(j.key);
        log(`Aufgegeben nach ${queue.maxAttempts} Versuchen: ${j.kind} ${j.ref} in ${j.tripId} (Tag ${j.day ?? "–"}). Neu anfordern in der App startet ihn erneut.`);
      }
      if (o.once && snapshots > 0) { stopped = true; stopSource(); finish(); }
      return;
    }
    queue.started(batch);
    if (o.dryRun) { log(`Würde starten: ${describe(batch)}`); return void step(); }
    log(`Starte (${o.worker.name}): ${describe(batch)}`);
    const t0 = Date.now();
    busy = o.worker.run(batch, abort.signal).then(
      (r) => log(`${r.ok ? "Fertig" : "Fehlgeschlagen"} nach ${Math.round((Date.now() - t0) / 1000)} s${r.turns ? `, ${r.turns} Schritte` : ""}: ${r.summary.replace(/\s+/g, " ").slice(0, 600)}`),
      (e) => log(`Fehlgeschlagen: ${String(e?.message ?? e)}`),
    ).finally(() => { busy = undefined; void step(); });
  };

  let stopSource: () => void = () => {};
  stopSource = o.source(
    (s) => {
      snapshots++;
      const jobs = openResearchJobs(s);
      const before = queue.size;
      queue.update(jobs);
      if (queue.size !== before || snapshots === 1) log(`Offene Aufträge: ${jobs.length}`);
      void step();
    },
    (e) => log(`Datenquelle: ${e.message}`),
  );
  const timer = setInterval(() => void step(), o.tickMs ?? 5_000);
  void finished.then(() => clearInterval(timer));

  return {
    finished,
    async stop() {
      stopped = true;
      clearInterval(timer);
      stopSource();
      abort.abort();
      await busy;
      finish();
    },
  };
}
