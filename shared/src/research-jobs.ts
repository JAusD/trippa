import type { Stage, Trip } from "./schema.js";
import { pinchResearchAsk } from "./pinch.js";
import { countryResearchAsk } from "./country-research.js";

/**
 * Recherche-Aufträge an Claude. Die App schreibt Aufträge nur in die Reisedaten (Stage.pinchChecks,
 * Trip.countryRequests) und zeigt die Antworten von dort an. Wer die Aufträge abarbeitet, ist austauschbar:
 * heute der Recherche-Wächter auf dem eigenen Rechner (tools/src/research-watcher.ts mit `claude -p`),
 * später z. B. eine Cloud-Funktion. Diese Datei enthält nur die gemeinsame Logik ohne Laufzeitumgebung.
 */

/** Stand aller Reisen und Etappen, wie ihn eine Datenquelle (Firestore live oder Dateien) liefert. */
export interface ResearchSnapshot { trips: Trip[]; stages: { tripId: string; stage: Stage }[] }

export type JobKind = "engstelle" | "landesinfo";

export interface ResearchJob {
  /** Eindeutig je Anforderung: wird ein Auftrag neu angefordert, ändert sich der Schlüssel. */
  key: string;
  kind: JobKind;
  tripId: string;
  /** checkId bei Engstellen, Länderkürzel bei Landesinfo */
  ref: string;
  day?: number;
  requestedAt: string;
  requestedBy: string;
}

/** Ein Durchgang für den Abarbeiter: alle fälligen Aufträge einer Art in einer Reise. */
export interface JobBatch { tripId: string; kind: JobKind; jobs: ResearchJob[]; prompt: string; tools: string[] }

/** MCP-Werkzeuge, die ein Durchgang braucht (ohne Präfix des Servers). */
export const RESEARCH_TOOLS: Record<JobKind, string[]> = {
  engstelle: ["list_trips", "get_trip", "list_pinch_checks", "answer_pinch_check"],
  landesinfo: ["list_trips", "list_country_research", "save_country_info"],
};

export interface WorkerResult { ok: boolean; summary: string; costUsd?: number; turns?: number }

/** Abarbeiter für Recherche-Aufträge. Schreibt die Antworten selbst über den MCP-Server bzw. den Store. */
export interface ResearchWorker {
  name: string;
  run(batch: JobBatch, signal?: AbortSignal): Promise<WorkerResult>;
}

export function openResearchJobs(s: ResearchSnapshot): ResearchJob[] {
  const out: ResearchJob[] = [];
  for (const { tripId, stage } of s.stages) {
    for (const c of stage.pinchChecks ?? []) {
      if (c.status !== "offen") continue;
      out.push({
        key: `${tripId}|engstelle|${stage.id}|${c.id}|${c.requestedAt}`, kind: "engstelle", tripId,
        ref: c.id, day: stage.day, requestedAt: c.requestedAt, requestedBy: c.requestedBy,
      });
    }
  }
  for (const t of s.trips) {
    for (const r of t.countryRequests ?? []) {
      out.push({
        key: `${t.id}|landesinfo|${r.country}|${r.requestedAt}`, kind: "landesinfo", tripId: t.id,
        ref: r.country, requestedAt: r.requestedAt, requestedBy: r.requestedBy,
      });
    }
  }
  return out.sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
}

/** Fasst Aufträge je Reise und Art zu Durchgängen zusammen, älteste Anforderung zuerst. */
export function batchJobs(jobs: ResearchJob[]): JobBatch[] {
  const groups = new Map<string, ResearchJob[]>();
  for (const j of jobs) {
    const k = `${j.tripId}|${j.kind}`;
    groups.set(k, [...(groups.get(k) ?? []), j]);
  }
  return [...groups.values()].map((list) => {
    const { tripId, kind } = list[0]!;
    const refs = list.map((j) => j.ref);
    return {
      tripId, kind, jobs: list, tools: RESEARCH_TOOLS[kind],
      prompt: kind === "engstelle" ? pinchResearchAsk(tripId, refs) : countryResearchAsk(tripId, refs) +
        ` Bearbeite nur diese Länder: ${refs.map((r) => r.toUpperCase()).join(", ")}.`,
    };
  });
}

/**
 * Merkt sich, welche Aufträge wann gesehen und versucht wurden.
 * - Ein neuer Auftrag wartet `settleMs`, damit mehrere kurz nacheinander angelegte Aufträge einen Durchgang bilden.
 * - Bleibt ein Auftrag nach einem Durchgang offen, wird er nach `retryMs` noch einmal versucht, höchstens `maxAttempts`-mal.
 *   So läuft der Wächter bei einem Fehler nicht in einer Schleife und verbraucht kein Kontingent.
 */
export class ResearchQueue {
  private readonly seen = new Map<string, { job: ResearchJob; firstSeen: number; attempts: number; lastAttempt?: number }>();
  private readonly settleMs: number;
  private readonly retryMs: number;
  readonly maxAttempts: number;
  private readonly now: () => number;

  constructor(o: { settleMs?: number; retryMs?: number; maxAttempts?: number; now?: () => number } = {}) {
    this.settleMs = o.settleMs ?? 15_000;
    this.retryMs = o.retryMs ?? 30 * 60_000;
    this.maxAttempts = o.maxAttempts ?? 2;
    this.now = o.now ?? Date.now;
  }

  /** Neuer Stand der offenen Aufträge; erledigte oder gelöschte fallen heraus. */
  update(jobs: ResearchJob[]): void {
    const keys = new Set(jobs.map((j) => j.key));
    for (const k of this.seen.keys()) if (!keys.has(k)) this.seen.delete(k);
    for (const j of jobs) {
      const cur = this.seen.get(j.key);
      if (cur) cur.job = j;
      else this.seen.set(j.key, { job: j, firstSeen: this.now(), attempts: 0 });
    }
  }

  /** Durchgänge, die jetzt laufen dürfen. */
  due(): JobBatch[] {
    const t = this.now();
    const jobs = [...this.seen.values()]
      .filter((e) => t - e.firstSeen >= this.settleMs && e.attempts < this.maxAttempts && (e.lastAttempt === undefined || t - e.lastAttempt >= this.retryMs))
      .map((e) => e.job);
    return batchJobs(jobs);
  }

  started(batch: JobBatch): void {
    for (const j of batch.jobs) {
      const e = this.seen.get(j.key);
      if (e) { e.attempts++; e.lastAttempt = this.now(); }
    }
  }

  /** Aufträge, die trotz aller Versuche offen sind. */
  givenUp(): ResearchJob[] {
    return [...this.seen.values()].filter((e) => e.attempts >= this.maxAttempts).map((e) => e.job);
  }

  get size(): number { return this.seen.size; }
}
