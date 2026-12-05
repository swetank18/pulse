// The car computer (one QNX CPU), the feature cards the player ships, and PULSE's checks.
import { simulate, stats, tail } from './rtos.js';

export const DEADLINE = 50; // ms, camera frame -> brake command (REQ-AEB-001)
export const SPEED = 60 / 3.6; // m/s (60 km/h, a pedestrian AEB test speed)
export const DECEL = 9; // m/s^2, full braking on dry road
export const CM_PER_MS = SPEED * 0.1; // 1.67 cm per ms

// threads on the car's computer. prio: higher runs first (QNX 1..255)
export function baseTasks() {
  return [
    { id: 'camera', name: 'Camera frame', prio: 60, period: 33.333, exec: 0.4, sigma: 0.05, start: true, next: 'perception', kind: 'chain' },
    { id: 'brake', name: 'Brake command', prio: 55, exec: 0.3, sigma: 0.05, end: true, cs: { mutex: 'can', at: 0.3, len: 0.2 }, kind: 'chain' },
    { id: 'canrx', name: 'CAN receive', prio: 54, period: 5, offset: 1.1, exec: 0.15, sigma: 0.08, kind: 'ctrl' },
    { id: 'steer', name: 'Steering control', prio: 50, period: 10, offset: 2.3, exec: 0.7, sigma: 0.06, kind: 'ctrl' },
    { id: 'decision', name: 'Brake decision', prio: 45, exec: 2.6, sigma: 0.06, tailP: 0.01, tailMs: 0.6, next: 'brake', kind: 'chain' },
    { id: 'perception', name: 'Perception (vision)', prio: 40, exec: 14, sigma: 0.06, tailP: 0.015, tailMs: 2.2, next: 'decision', kind: 'chain' },
    { id: 'hmi', name: 'Dashboard display', prio: 15, period: 16.667, offset: 0.7, exec: 2.4, sigma: 0.1, kind: 'low' },
  ];
}
export const TASK_ORDER = ['camera', 'brake', 'canrx', 'steer', 'logger', 'decision', 'drivermon', 'perception', 'telemetry', 'hmi', 'maps', 'rogue', 'burst', 'hog'];

const perc = (ms) => (cfg) => { cfg.tasks.find((t) => t.id === 'perception').exec += ms; };
const add = (task) => (cfg) => { cfg.tasks.push({ ...task, cs: task.cs && { ...task.cs } }); };

// the feature deck: every card is a Jira story. cost is hidden from the team without PULSE.
export const CARDS = [
  { id: 'lane', key: 'PULSE-31', title: 'Lane detection v2', value: 3, icon: 'lane', desc: 'Sharper lane lines in rain.', apply: perc(2.5) },
  { id: 'maps', key: 'PULSE-32', title: 'Live map updates', value: 2, icon: 'map', desc: 'Downloads map tiles while driving. Heavy work.',
    apply: add({ id: 'maps', name: 'Map updater', prio: 10, period: 200, offset: 7, exec: 38, sigma: 0.1, kind: 'feature' }) },
  { id: 'night', key: 'PULSE-33', title: 'Pedestrian night mode', value: 4, icon: 'night', desc: 'Finds people in the dark.', apply: perc(4.5),
    fix: { title: 'Pair with SIMD perception (−5 ms)', cost: 1, apply: perc(-5) } },
  { id: 'logger', key: 'PULSE-34', title: 'Debug logging hotfix', value: 1, icon: 'log', desc: 'Quick fix to log sensor data. Priority set to 48.',
    apply: add({ id: 'logger', name: 'Debug logger', prio: 48, period: 10, offset: 4.2, exec: 1.5, sigma: 0.1, tailP: 0.02, tailMs: 1.2, kind: 'feature' }),
    fix: { title: 'Run the logger at priority 12', cost: 0, apply: (cfg) => { cfg.tasks.find((t) => t.id === 'logger').prio = 12; } } },
  { id: 'telemetry', key: 'PULSE-35', title: 'Cloud telemetry (fast lock)', value: 3, icon: 'cloud', desc: 'Uploads trip data over the CAN bus. Uses a custom “faster” lock.',
    apply: (cfg) => { cfg.tasks.push({ id: 'telemetry', name: 'Cloud telemetry', prio: 20, period: 100, offset: 3.3, exec: 0.8, sigma: 0.1, cs: { mutex: 'can', at: 0.1, len: 2 }, kind: 'feature' }); cfg.mutexes.can.pi = false; },
    fix: { title: 'Keep the QNX mutex (priority inheritance)', cost: 1, apply: (cfg) => { cfg.mutexes.can.pi = true; } } },
  { id: 'driver', key: 'PULSE-36', title: 'Driver attention monitor', value: 3, icon: 'eye', desc: 'Warns a sleepy driver.',
    apply: add({ id: 'drivermon', name: 'Driver monitor', prio: 42, period: 50, offset: 9, exec: 3.5, sigma: 0.08, kind: 'feature' }) },
  { id: 'cyclist', key: 'PULSE-37', title: 'Cyclist detection', value: 4, icon: 'bike', desc: 'Spots bikes in the blind spot.', apply: perc(3.5),
    fix: { title: 'Run cyclist detection every 2nd frame (−2 ms)', cost: 1, apply: perc(-2) } },
];
export const STORY_PICKS = ['lane', 'maps', 'night', 'logger', 'telemetry', 'cyclist'];

// stress tests from qnx-load
export const LOADS = {
  hog: { name: 'CPU hog', cmd: 'qnx-load --cpu-hog --prio 5', task: { id: 'hog', name: 'qnx-load cpu-hog', prio: 5, period: 10, exec: 8.5, sigma: 0.02, kind: 'load' } },
  rogue: { name: 'Rogue task', cmd: 'qnx-load --rogue-task --prio 58', task: { id: 'rogue', name: 'qnx-load rogue', prio: 58, period: 100, offset: 12, exec: 22, sigma: 0.05, kind: 'load' } },
  burst: { name: 'Bursts', cmd: 'qnx-load --burst 4ms/40ms --prio 52', task: { id: 'burst', name: 'qnx-load burst', prio: 52, period: 40, offset: 5, exec: 4, sigma: 0.3, kind: 'load' } },
};

export function buildConfig(shipped, { fixes = {}, load = null } = {}) {
  const cfg = { tasks: baseTasks(), mutexes: { can: { pi: true } }, deadline: DEADLINE };
  for (const id of shipped) {
    const c = CARDS.find((x) => x.id === id); c.apply(cfg);
    if (fixes[id] && c.fix) c.fix.apply(cfg);
  }
  if (load && LOADS[load]) cfg.tasks.push({ ...LOADS[load].task });
  return cfg;
}

// run a build: n frames. returns stats + raw latencies
export function run(cfg, n, seed) {
  const r = simulate(cfg, { frames: n, seed });
  return { ...stats(r.lat, DEADLINE), lat: r.lat, frameStart: r.frameStart, tail: tail(r.lat, DEADLINE), maxBlock: r.maxBlock };
}
// the scheduler trace around one frame (for the "inside the chip" view)
export function traceFrame(cfg, n, seed, frame) {
  const pre = simulate(cfg, { frames: n, seed });
  const t0 = pre.frameStart[frame];
  const r = simulate(cfg, { frames: n, seed, trace: { from: t0 - 2, to: t0 + 70 } });
  return { t0, lat: r.lat[frame], trace: r.trace, cfg };
}

// PULSE verdict: missed / at risk / on track, with plain reasons.
// normal = 1,000 normal runs; stress = 1,000 runs under qnx-load bursts; first/prev = earlier sprints (normal runs)
export function verdict(normal, { stress = null, first = null, prev = null, cfg = null } = {}) {
  const fail = [], risk = [];
  if (normal.misses > 0) fail.push(`${normal.misses} of ${normal.n} runs missed the ${DEADLINE} ms deadline`);
  if (stress && stress.misses > 0) fail.push(`under qnx-load bursts, ${stress.misses} of ${stress.n} runs missed`);
  if (fail.length) return { v: 'fail', reasons: fail };
  if (normal.worst >= 0.8 * DEADLINE) risk.push(`slowest run ${normal.worst.toFixed(1)} ms is within 20% of the ${DEADLINE} ms limit`);
  else if (stress && stress.worst >= 0.9 * DEADLINE) risk.push(`under qnx-load bursts the slowest run hits ${stress.worst.toFixed(1)} ms`);
  if (normal.tail.perThousand >= 0.5) risk.push(`the tail predicts ≈${normal.tail.perThousand.toFixed(1)} misses per 1,000 runs`);
  if (prev && normal.p99 > prev.p99 * 1.08) risk.push(`sudden jump: 99th percentile +${Math.round((normal.p99 / prev.p99 - 1) * 100)}% in one sprint`);
  else if (first && normal.p99 > first.p99 * 1.15) risk.push(`slow drift: 99th percentile +${Math.round((normal.p99 / first.p99 - 1) * 100)}% since sprint 1`);
  const blk = (stress?.maxBlock?.brake?.ms || 0) > (normal.maxBlock?.brake?.ms || 0) ? stress.maxBlock.brake : normal.maxBlock?.brake;
  if (cfg && cfg.mutexes.can.pi === false && blk && blk.ms > 0.6) risk.push(`priority inversion in the kernel trace: the brake thread (55) waited ${blk.ms.toFixed(1)} ms on a lock held by ${blk.by} (prio 20)`);
  return { v: risk.length ? 'risk' : 'pass', reasons: risk };
}

// the PULSE check for a build: 1,000 normal runs + 1,000 under qnx-load bursts
export function pulseCheck(cfg, seed, ctx = {}) {
  const normal = run(cfg, 1000, seed + 'n');
  const sc = { ...cfg, tasks: [...cfg.tasks, { ...LOADS.burst.task }] };
  const stress = run(sc, 1000, seed + 's');
  return { normal, stress, ...verdict(normal, { stress, cfg, ...ctx }) };
}
export const FIELD_RUNS = 3000; // a fleet drives far more than CI tests

// stopping physics: where the car stops relative to the crossing line (positive = before the line)
export function stopGap(latMs) { return SPEED * (DEADLINE - latMs) / 1000; } // metres
export const BRAKE_DIST = (SPEED * SPEED) / (2 * DECEL);
