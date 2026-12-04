// Builds the temporary demo dataset for the UI: src/mock/fixtures.json.
//
// Temporary: replaced by Dev 2's demo-data/ once it lands, and by the Forge
// resolvers in Phase 2. Every record is marked origin "synthetic".
//
// Run verdicts come from the backend's own engine (forge-app/src/backend/verdict.js),
// so the UI never decides a status itself. Build verdicts, current status and
// changes follow contracts/verdict_rules.md sections 5 and 6.
//
// Usage: npm run fixtures

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runVerdict, SEVERITY } from '../../../src/backend/verdict.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../..');
const outFile = resolve(here, '../src/mock/fixtures.json');

// Requirements: the four already defined in the contract test vectors.
// jira_issue is pointed at PULSE-1..4 so the panel can be tried on a dev site,
// and owner_name differs per requirement so the owner column means something.
const vector = JSON.parse(
  readFileSync(resolve(repoRoot, 'contracts/test_vectors/v017_mixed_four_requirements.json'), 'utf8'),
);
const demoLinks = {
  'REQ-BRK-001': { jira_issue: 'PULSE-1', owner_name: 'Brakes team' },
  'REQ-FUS-001': { jira_issue: 'PULSE-2', owner_name: 'Perception team' },
  'REQ-LOG-001': { jira_issue: 'PULSE-3', owner_name: 'Platform team' },
  'REQ-WDG-001': { jira_issue: 'PULSE-4', owner_name: 'Safety team' },
};
const requirements = vector.requirements.map((r) => ({ ...r, ...demoLinks[r.req_id] }));

// Task timing parameters (brake, fusion and logger match the test vectors).
const TASKS = {
  brake_ctrl: { priority: 50, period_us: 1000, deadline_us: 2000, samples: 60000 },
  sensor_fusion: { priority: 40, period_us: 5000, deadline_us: 5000, samples: 12000 },
  logger: { priority: 10, period_us: 100000, deadline_us: 100000, samples: 600 },
  watchdog: { priority: 60, period_us: 10000, deadline_us: 10000, samples: 6000 },
};

// Worst case latency (µs) per build, oldest first. null = task not measured.
// Story: clean builds -> brake drifts and is flagged before its limit ->
// fusion regresses and fails in the latest build -> logger recovers ->
// watchdog missing from the latest run.
const SERIES = {
  brake_ctrl: [980, 1010, 995, 1020, 1005, 1040, 1180, 1290, 1390, 1480, 1560, 1700],
  sensor_fusion: [2650, 2710, 2600, 2780, 2690, 2820, 2750, 2900, 2860, 2950, 4100, 6100],
  logger: [9400, 9800, 9100, 9650, 9900, 9300, 9550, 9700, 9450, 9600, 12800, 9500],
  watchdog: [3100, 3050, 3200, 2980, 3150, 3080, 3120, 3010, 3190, 3060, 3140, null],
};
const MISSES = { sensor_fusion: { 11: 4 } }; // build index -> deadline misses

const BUILD_IDS = [
  '3c9e1f2', '58ad7b0', '6f21c4e', '77ab12c', '8d4e0a9', 'b2f6c13',
  'c47d9e8', 'd91a3f5', 'e05b7c6', 'f6c2d80', '9f8e7d6', 'a1b2c3d',
];
const FIRST_DAY = Date.UTC(2026, 10, 24, 9, 30); // 24 Nov 2026 09:30 UTC
const DAY_MS = 24 * 60 * 60 * 1000;

const BASELINE_BUILDS = 6; // drift baseline = mean of the first six builds

function stats(maxUs, taskId) {
  // Plausible spread under the worst case. Integers, min <= p50 <= p99 <= max.
  const min = Math.max(1, Math.round(maxUs * 0.04));
  const p50 = Math.max(min, Math.round(maxUs * 0.07));
  const p99 = Math.max(p50, Math.round(maxUs * (taskId === 'logger' ? 0.45 : 0.36)));
  return {
    latency_us: { min, p50, p99, max: maxUs },
    jitter_us: Math.round(maxUs * 0.07),
  };
}

function baseline(taskId) {
  const values = SERIES[taskId].slice(0, BASELINE_BUILDS);
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

function anomaliesFor(buildIndex) {
  const list = [];
  const brake = SERIES.brake_ctrl[buildIndex];
  const brakeBase = baseline('brake_ctrl');
  if (buildIndex >= 8) {
    const pct = Math.round(((brake - brakeBase) / brakeBase) * 100);
    list.push({
      task_id: 'brake_ctrl',
      kind: 'latency_drift',
      score: Math.min(1, Number((0.55 + (buildIndex - 8) * 0.12).toFixed(2))),
      message: `Worst case latency is ${pct}% above its baseline of ${brakeBase} µs and rising for ${buildIndex - 5} builds.`,
      detector: 'demo-fixture',
    });
  }
  if (buildIndex === 10) {
    list.push({
      task_id: 'logger',
      kind: 'jitter_increase',
      score: 0.62,
      message: 'Logger latency jumped well above its usual range in this run.',
      detector: 'demo-fixture',
    });
  }
  return list;
}

function makeRun(buildIndex, runNumber, target, offsetMinutes = 0) {
  const tasks = [];
  for (const [taskId, params] of Object.entries(TASKS)) {
    let maxUs = SERIES[taskId][buildIndex];
    if (maxUs === null) continue;
    if (target.startsWith('rpi5')) maxUs = Math.round(maxUs * 0.96);
    tasks.push({
      task_id: taskId,
      ...params,
      ...stats(maxUs, taskId),
      deadline_misses: MISSES[taskId]?.[buildIndex] ?? 0,
    });
  }
  return {
    schema_version: '1.0',
    run_id: `run-${String(runNumber).padStart(4, '0')}`,
    build_id: BUILD_IDS[buildIndex],
    origin: 'synthetic',
    target,
    qnx_version: '8.0',
    started_at: new Date(FIRST_DAY + buildIndex * DAY_MS + offsetMinutes * 60000)
      .toISOString()
      .replace('.000Z', 'Z'),
    duration_s: 60,
    faults_injected: buildIndex === 11 ? ['cpu_hog_prio_45'] : [],
    tasks,
    anomalies: anomaliesFor(buildIndex),
    producer: { name: 'pulse-ui-demo-fixture', version: '0.1.0' },
  };
}

// One run per build on QEMU; build 8 also ran on a Raspberry Pi 5.
const runs = [];
let runNumber = 1;
BUILD_IDS.forEach((_, i) => {
  runs.push(makeRun(i, runNumber++, 'qemu-x86_64'));
  if (i === 7) runs.push(makeRun(i, runNumber++, 'rpi5-aarch64', 45));
});

// Run verdicts from the backend engine.
const runVerdicts = runs.flatMap((run) => requirements.map((req) => runVerdict(req, run)));

// Contract section 5: build verdict per requirement.
const ORDER = ['no_samples', 'latency_exceeded', 'deadline_misses_exceeded', 'near_limit', 'anomaly', 'task_missing'];
function buildVerdict(reqId, buildId) {
  const vs = runVerdicts.filter((v) => v.req_id === reqId && v.build_id === buildId && v.status !== 'no_data');
  if (vs.length === 0) return { status: 'no_data', reasons: ['task_missing'] };
  const top = Math.max(...vs.map((v) => SEVERITY[v.status]));
  const status = Object.keys(SEVERITY).find((s) => SEVERITY[s] === top);
  const reasons = new Set(vs.filter((v) => v.status === status).flatMap((v) => v.reasons));
  return { status, reasons: ORDER.filter((r) => reasons.has(r)) };
}

// Contract section 6: build order = earliest started_at, then build_id.
const builds = BUILD_IDS.map((buildId) => {
  const buildRuns = runs.filter((r) => r.build_id === buildId);
  const startedAt = buildRuns.map((r) => r.started_at).sort()[0];
  const verdicts = Object.fromEntries(requirements.map((req) => [req.req_id, buildVerdict(req.req_id, buildId)]));
  return { build_id: buildId, started_at: startedAt, run_ids: buildRuns.map((r) => r.run_id), verdicts };
}).sort((a, b) => (a.started_at === b.started_at ? (a.build_id < b.build_id ? -1 : 1) : a.started_at < b.started_at ? -1 : 1));

// Changes per build: compare with the closest earlier build whose verdict is not no_data.
for (let i = 0; i < builds.length; i++) {
  const b = builds[i];
  b.counts = { pass: 0, at_risk: 0, fail: 0, no_data: 0 };
  b.changes = [];
  for (const req of requirements) {
    const now = b.verdicts[req.req_id];
    b.counts[now.status] += 1;
    if (now.status === 'no_data') continue;
    const prev = builds.slice(0, i).reverse().find((p) => p.verdicts[req.req_id].status !== 'no_data');
    if (!prev) continue;
    const before = prev.verdicts[req.req_id].status;
    if (before === now.status) continue;
    b.changes.push({
      req_id: req.req_id,
      from: before,
      to: now.status,
      compared_with: prev.build_id,
      direction: SEVERITY[now.status] > SEVERITY[before] ? 'worse' : 'better',
    });
  }
}

writeFileSync(
  outFile,
  `${JSON.stringify(
    {
      note: 'Temporary demo data generated by scripts/make-fixtures.mjs. All runs are synthetic.',
      requirements,
      runs,
      run_verdicts: runVerdicts,
      builds,
    },
    null,
    2,
  )}\n`,
);

const latest = builds[builds.length - 1];
console.log(`wrote ${runs.length} runs, ${builds.length} builds -> ${outFile}`);
console.log('latest build', latest.build_id, latest.counts, latest.changes);
