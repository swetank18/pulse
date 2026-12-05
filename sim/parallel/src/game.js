// The release game: same feature cards go to two companies. Left = CI only. Right = CI + PULSE.
import { CARDS, DEADLINE, FIELD_RUNS, buildConfig, run, pulseCheck, traceFrame, stopGap } from './model.js';

export const SPRINTS = 6;
export const CI_RUNS = 200;
const DRIVE_CAP = 110; // ms: an overloaded build never answers; we show the car 60 ms late

export class Game {
  constructor() { this.reset(); }
  reset() {
    this.sprint = 0; // index of the sprint being planned
    this.left = []; this.right = []; this.fixes = {};
    this.first = null; this.prev = null; this.cache = {};
    this.history = []; // one entry per shipped sprint
    this.score = { L: { value: 0, fails: 0, runs: 0, rollbacks: 0 }, R: { value: 0, fails: 0, runs: 0, rollbacks: 0, catches: 0, fixDays: 0 } };
  }
  get done() { return this.sprint >= SPRINTS; }
  remaining() { const used = new Set(this.history.map((h) => h.card.id)); return CARDS.filter((c) => !used.has(c.id)); }

  // what PULSE says about the right company's build if this card ships (and if the fix is taken)
  preview(cardId) {
    const k = this.sprint + ':' + cardId; if (this.cache[k]) return this.cache[k];
    const card = CARDS.find((c) => c.id === cardId); const ctx = { first: this.first, prev: this.prev };
    const seed = 'p' + this.sprint;
    const cfg = buildConfig([...this.right, cardId], { fixes: this.fixes });
    const chk = pulseCheck(cfg, seed, ctx);
    let fixChk = null, fixCfg = null;
    if (card.fix) { fixCfg = buildConfig([...this.right, cardId], { fixes: { ...this.fixes, [cardId]: true } }); fixChk = pulseCheck(fixCfg, seed, ctx); }
    return (this.cache[k] = { card, cfg, chk, fixCfg, fixChk });
  }

  ship(cardId, useFix) {
    const i = this.sprint; const p = this.preview(cardId); const card = p.card;
    // ---- left: CI only
    const candL = [...this.left, cardId];
    const ciL = run(buildConfig(candL), CI_RUNS, 'ci' + i);
    const rolledL = ciL.misses > 0; if (!rolledL) this.left = candL; else this.score.L.rollbacks++;
    const cfgL = buildConfig(this.left);
    const fieldL = run(cfgL, FIELD_RUNS, 'fd' + i);
    // ---- right: CI + PULSE
    const fixed = !!(useFix && card.fix);
    const fixesNext = fixed ? { ...this.fixes, [cardId]: true } : this.fixes;
    const candR = [...this.right, cardId];
    const ciR = run(buildConfig(candR, { fixes: fixesNext }), CI_RUNS, 'ci' + i);
    const rolledR = ciR.misses > 0;
    if (!rolledR) { this.right = candR; this.fixes = fixesNext; } else this.score.R.rollbacks++;
    const cfgR = buildConfig(this.right, { fixes: this.fixes });
    const fieldR = run(cfgR, FIELD_RUNS, 'fd' + i);
    const normR = run(cfgR, 1000, 'r' + i); this.first ||= normR; this.prev = normR;
    if (p.chk.v !== 'pass' && fixed) { this.score.R.catches++; this.score.R.fixDays += card.fix.cost; }

    for (const [s, f, live] of [['L', fieldL, this.left], ['R', fieldR, this.right]]) {
      this.score[s].fails += f.misses; this.score[s].runs += f.n;
      this.score[s].value = live.reduce((a, id) => a + CARDS.find((c) => c.id === id).value, 0);
    }
    const side = (cfg, ci, rolled, field) => {
      const lat = Math.min(DRIVE_CAP, field.worst);
      return { cfg, ci, rolled, field, lat, gap: stopGap(lat), worstFrame: field.worstFrame };
    };
    const h = { i, card, fixed, pulse: p.chk, fixPulse: p.fixChk, L: side(cfgL, ciL, rolledL, fieldL), R: side(cfgR, ciR, rolledR, fieldR) };
    this.history.push(h); this.sprint++;
    return h;
  }

  // scheduler trace of the worst field frame, for the chip view
  trace(h, s) { const x = h[s]; return traceFrame(x.cfg, FIELD_RUNS, 'fd' + h.i, x.worstFrame); }
}

// evidence file in the team's contract format (contracts/evidence.schema.json, schema 1.0). origin = synthetic.
export function evidence(h, s) {
  const x = h[s]; const f = x.field; const us = (ms) => Math.ceil(Math.min(ms, 1000) * 1000);
  let m = 0; for (const v of f.lat) m += Math.min(v, 1000); m /= f.lat.length;
  let v2 = 0; for (const v of f.lat) v2 += (Math.min(v, 1000) - m) ** 2;
  const loads = x.cfg.tasks.filter((t) => t.kind === 'load').map((t) => `qnx_load_${t.id}`);
  return {
    schema_version: '1.0', run_id: `run-${String(h.i + 1).padStart(4, '0')}-${s === 'L' ? 'ci' : 'pulse'}`, build_id: `sprint-${h.i + 1}-${h.card.key}`,
    origin: 'synthetic', target: 'synthetic', qnx_version: '8.0', started_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), duration_s: Math.round((f.n * 33.333) / 1000),
    faults_injected: loads,
    tasks: [{ task_id: 'brake_ctrl', priority: 55, period_us: 33334, deadline_us: DEADLINE * 1000, samples: f.n,
      latency_us: { min: us(Math.min(...f.lat)), p50: us(f.p50), p99: us(f.p99), max: us(f.worst) }, jitter_us: Math.ceil(Math.sqrt(v2 / f.lat.length) * 1000), deadline_misses: f.misses }],
    anomalies: s === 'R' && h.pulse.v !== 'pass' ? h.pulse.reasons.map((r) => ({ task_id: 'brake_ctrl', kind: h.pulse.v === 'fail' ? 'deadline_miss' : 'deadline_risk', message: r.slice(0, 500) })) : [],
    producer: { name: 'pulse-parallel-sim', version: '1.0' },
  };
}
