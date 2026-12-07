import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_POI_CATEGORIES, DEFAULT_STAY_TYPES, FileStore, ResearchQueue, Trip, answerPinchCheck, applyChanges, batchJobs, newStage,
  openResearchJobs, requestCountryResearch, requestPinchCheck, type JobBatch, type ResearchSnapshot, type ResearchWorker, type Stage, type TripBundle,
} from "@trippa/shared";
import { claudeArgs, claudeWorker, mcpEnvFrom, parseClaudeOutput } from "../src/claude-worker.js";
import { pollSource, startWatcher } from "../src/watcher-core.js";

const vehicle = { lengthM: 7.5, heightM: 3, weightT: 4.4, lengthWithRackM: 8, dog: true };
const coords: [number, number][] = [[54.95, -1.95], [54.951, -1.952], [54.952, -1.954], [54.953, -1.956]];

function bundle(): TripBundle {
  const trip = Trip.parse({
    id: "t", name: "Test", startDate: "2027-05-16", endDate: "2027-05-30", vehicle,
    poiCategories: DEFAULT_POI_CATEGORIES, stayTypes: DEFAULT_STAY_TYPES, updatedAt: "x", updatedBy: "x",
  });
  let b: TripBundle = { trip, stages: [], stays: [], pois: [] };
  b = applyChanges(b, [{ op: "put", kind: "stages", item: newStage(b, "t") }]);
  b = applyChanges(b, [requestPinchCheck(b, 1, { provider: "here", lightT: 3.5, heavyT: 4.4, km: 2, coords, roads: ["A68"] }, "anna")]);
  return applyChanges(b, [requestCountryResearch(b, "gb", "Fähre?", "anna")]);
}
const snap = (b: TripBundle): ResearchSnapshot => ({ trips: [b.trip], stages: b.stages.map((stage) => ({ tripId: b.trip.id, stage })) });

test("Offene Aufträge: Engstellen und Landesinfo, je Reise und Art ein Durchgang", () => {
  const b = bundle();
  const jobs = openResearchJobs(snap(b));
  assert.deepEqual(jobs.map((j) => j.kind).sort(), ["engstelle", "landesinfo"]);
  const batches = batchJobs(jobs);
  const pinch = batches.find((x) => x.kind === "engstelle")!;
  const checkId = b.stages[0]!.pinchChecks[0]!.id;
  assert.match(pinch.prompt, new RegExp(`Reise t\\. Bearbeite nur diese Aufträge \\(checkId\\): ${checkId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.ok(pinch.tools.includes("answer_pinch_check"));
  const land = batches.find((x) => x.kind === "landesinfo")!;
  assert.match(land.prompt, /Bearbeite nur diese Länder: GB/);
  assert.ok(land.tools.includes("save_country_info"));

  // erledigte Aufträge zählen nicht mehr
  const done = applyChanges(b, [answerPinchCheck(b, 1, checkId, { summary: "x", cause: "unklar", relevant: "unklar" }, "claude")]);
  assert.deepEqual(openResearchJobs(snap(done)).map((j) => j.kind), ["landesinfo"]);
});

test("Warteschlange: kurz warten, höchstens zwei Versuche mit Abstand, neu anfordern setzt zurück", () => {
  let now = 0;
  const q = new ResearchQueue({ settleMs: 10, retryMs: 100, maxAttempts: 2, now: () => now });
  const jobs = openResearchJobs(snap(bundle())).filter((j) => j.kind === "engstelle");
  q.update(jobs);
  assert.equal(q.due().length, 0, "noch in der Wartezeit");
  now = 10;
  const [batch] = q.due();
  assert.ok(batch);
  q.started(batch);
  assert.equal(q.due().length, 0, "gerade versucht");
  now = 110;
  q.started(q.due()[0]!);
  now = 1000;
  assert.equal(q.due().length, 0, "nach zwei Versuchen aufgegeben");
  assert.equal(q.givenUp().length, 1);
  // neu angefordert: anderer Schlüssel, wieder fällig nach der Wartezeit
  q.update(jobs.map((j) => ({ ...j, key: j.key + "-neu" })));
  assert.equal(q.givenUp().length, 0);
  now = 1010;
  assert.equal(q.due().length, 1);
});

test("Aufruf von claude -p: nur trippa-MCP, Websuche und Webabruf, keine Rückfragen", () => {
  const batch = batchJobs(openResearchJobs(snap(bundle())))[0]!;
  const env = mcpEnvFrom({ TRIPPA_DATA_DIR: "data", TRIPPA_HERE_KEY: "k", HOME: "/x" });
  assert.equal(env.TRIPPA_USER, "claude-waechter");
  assert.ok(env.TRIPPA_DATA_DIR!.startsWith("/"), "Pfad absolut");
  assert.equal((env as any).HOME, undefined, "nur TRIPPA-Variablen");
  const a = claudeArgs(batch, { mcpMain: "/r/mcp/dist/main.js", node: "/usr/bin/node", mcpEnv: env });
  const val = (flag: string) => a[a.indexOf(flag) + 1];
  assert.equal(val("-p"), batch.prompt);
  assert.equal(val("--tools"), "WebSearch,WebFetch");
  assert.equal(val("--permission-mode"), "dontAsk");
  assert.equal(val("--permission-prompts"), "none");
  assert.ok(a.includes("--strict-mcp-config"));
  assert.match(val("--allowedTools")!, /^mcp__trippa__\w+(,mcp__trippa__\w+)*,WebSearch,WebFetch$/);
  const cfg = JSON.parse(val("--mcp-config")!);
  assert.deepEqual(cfg.mcpServers.trippa.args, ["/r/mcp/dist/main.js"]);
  assert.equal(cfg.mcpServers.trippa.env.TRIPPA_HERE_KEY, "k");
});

test("Ausgabe von claude -p auswerten", () => {
  const ok = parseClaudeOutput(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "2 erledigt", num_turns: 9, total_cost_usd: 0.4 }), "", 0);
  assert.deepEqual(ok, { ok: true, summary: "2 erledigt", costUsd: 0.4, turns: 9 });
  assert.equal(parseClaudeOutput(JSON.stringify({ subtype: "error_max_turns", is_error: false }), "", 0).ok, false);
  const login = parseClaudeOutput(JSON.stringify({ is_error: true, result: "Not logged in · Please run /login" }), "", 1);
  assert.equal(login.ok, false);
  assert.match(login.summary, /login/);
  assert.equal(parseClaudeOutput("", "command not found", 127).summary, "command not found");
});

test("claudeWorker startet das Programm mit den Argumenten und liest das Ergebnis", async () => {
  const dir = mkdtempSync(join(tmpdir(), "trippa-claude-"));
  const fake = join(dir, "claude");
  writeFileSync(fake, `#!/usr/bin/env node
const a = process.argv.slice(2);
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1,
  result: "args=" + a.length + " cwd=" + process.cwd() + " p=" + (a[0] === "-p") }));
`);
  chmodSync(fake, 0o755);
  const batch = batchJobs(openResearchJobs(snap(bundle())))[0]!;
  const w = claudeWorker({ bin: fake, cwd: dir, mcpMain: "/m.js", mcpEnv: {} });
  const r = await w.run(batch);
  assert.equal(r.ok, true);
  assert.match(r.summary, /p=true/);
  assert.match(r.summary, new RegExp(`cwd=.*${dir.split("/").pop()}`));
  const missing = await claudeWorker({ bin: join(dir, "fehlt"), cwd: dir, mcpMain: "/m.js", mcpEnv: {} }).run(batch);
  assert.equal(missing.ok, false);
  assert.match(missing.summary, /nicht gefunden/);
});

test("Wächter mit lokalen Dateien: arbeitet offene Aufträge ab und endet im Modus once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "trippa-watch-"));
  const store = new FileStore(dir);
  const b = bundle();
  await store.putTrip(b.trip);
  for (const s of b.stages) await store.putItem("t", "stages", s);

  const seen: JobBatch[] = [];
  // Ersatz für Claude: beantwortet die Engstelle direkt im Speicher
  const worker: ResearchWorker = {
    name: "test",
    async run(batch) {
      seen.push(batch);
      if (batch.kind === "engstelle") {
        const cur = (await store.getTrip("t"))!;
        const ch = answerPinchCheck(cur, 1, batch.jobs[0]!.ref, { summary: "Brücke 3 t", cause: "gewicht", relevant: "ja" }, "claude-waechter");
        if (ch.op === "put") await store.putItem("t", "stages", ch.item as Stage);
      }
      return { ok: true, summary: "fertig" };
    },
  };
  const logs: string[] = [];
  const w = startWatcher({ source: pollSource(store, 20), worker, once: true, tickMs: 5, log: (m) => logs.push(m) });
  await w.finished;
  await w.stop();
  assert.deepEqual(seen.map((x) => x.kind).sort(), ["engstelle", "landesinfo"]);
  const after = (await store.getTrip("t"))!;
  assert.equal(after.stages[0]!.pinchChecks[0]!.status, "erledigt");
  assert.equal(after.stages[0]!.pinchChecks[0]!.answer?.answeredBy, "claude-waechter");
  assert.ok(logs.some((l) => l.startsWith("Starte (test): Engstellen in t: Tag 1")));
});
