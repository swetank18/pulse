// A small model of a QNX 8.0-style real-time CPU, simulated in microseconds.
// - fixed-priority preemptive scheduling (higher number runs first, FIFO among equals)
// - periodic threads and chained threads (camera -> perception -> decision -> brake)
// - mutexes with or without priority inheritance (QNX mutexes inherit by default)
// Nothing about the car's behaviour is scripted: the brake time comes out of this.

function hash(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; }
export function rng(seed) {
  let a = (typeof seed === 'string' ? hash(seed) : seed) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (R) => { let u = 0, v = 0; while (!u) u = R(); while (!v) v = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

/*
  cfg = {
    tasks: [{ id, prio, period (ms, periodic) | undefined (chained), offset (ms), exec (ms), sigma, tailP, tailMs,
              next (task id to start when this one finishes), start (true = a frame starts here), end (true = the frame ends here),
              cs: { mutex, at (0..1 of exec before the lock), len (ms held) } }],
    mutexes: { can: { pi: true } },
    deadline: ms (end-to-end, from frame start to end task finishing)
  }
  opts = { frames, seed, trace: { from, to } (ms, absolute) }
*/
export function simulate(cfg, opts = {}) {
  const frames = opts.frames || 200;
  const R = rng(String(opts.seed ?? 'seed'));
  const tasks = cfg.tasks.map((t) => ({ ...t }));
  const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
  const mutexes = {};
  for (const [k, m] of Object.entries(cfg.mutexes || {})) mutexes[k] = { pi: m.pi !== false, owner: null, waiters: [] };
  const startTask = tasks.find((t) => t.start);
  const framePeriod = startTask.period * 1000;
  const end = frames * framePeriod + 400000; // us
  const tr = opts.trace ? { from: opts.trace.from * 1000, to: opts.trace.to * 1000, runs: [], jobs: [], blocks: [] } : null;

  let time = 0, seq = 0, framesReleased = 0, chainLive = 0;
  const maxBlock = {};
  const ready = [];
  const lat = []; // end-to-end latency per frame, ms
  const frameStart = [];
  for (const t of tasks) if (t.period) t.nextRel = (t.offset || 0) * 1000;

  const sampleExec = (t) => {
    let x = t.exec * Math.exp((t.sigma ?? 0.05) * gauss(R));
    if (t.tailP && R() < t.tailP) x += (t.tailMs || 0) * -Math.log(1 - R());
    return Math.max(0.005, x) * 1000;
  };
  const release = (t, at, origin, frame) => {
    const ex = sampleExec(t);
    let pre = ex, crit = 0, post = 0;
    if (t.cs) { pre = ex * t.cs.at; crit = t.cs.len * 1000; post = ex * (1 - t.cs.at); }
    if (frame >= 0) chainLive++;
    const j = { t, rel: at, origin, frame, prio: t.prio, eff: t.prio, phase: 0, left: pre, crit, post, seq: seq++, blocked: null, blockedAt: 0 };
    ready.push(j);
    return j;
  };
  const pick = () => {
    let best = null;
    for (const j of ready) if (!j.blocked && (!best || j.eff > best.eff || (j.eff === best.eff && j.seq < best.seq))) best = j;
    return best;
  };
  const boost = (m) => { // priority inheritance: the lock owner runs at the highest waiter's priority
    if (!m.pi || !m.owner) return;
    const top = m.waiters.reduce((a, w) => Math.max(a, w.eff), 0);
    m.owner.eff = Math.max(m.owner.prio, top);
  };
  const inTrace = (s, e) => tr && e >= tr.from && s <= tr.to;
  const finish = (j) => {
    ready.splice(ready.indexOf(j), 1);
    if (j.frame < 0) j.t.pending = 0; else chainLive--;
    if (inTrace(j.rel, time)) tr.jobs.push({ id: j.t.id, rel: j.rel / 1000, fin: time / 1000, frame: j.frame });
    if (j.t.end) { lat[j.frame] = (time - j.origin) / 1000; }
    if (j.t.next) release(byId[j.t.next], time, j.origin, j.frame);
  };
  const advance = (j) => {
    for (;;) {
      if (j.left > 1e-6) return;
      if (j.phase === 0) {
        if (!j.t.cs) { finish(j); return; }
        const m = mutexes[j.t.cs.mutex];
        if (!m.owner) { m.owner = j; j.phase = 1; j.left = j.crit; continue; }
        j.blocked = m; j.blockedAt = time; m.waiters.push(j); boost(m); return;
      }
      if (j.phase === 1) {
        const m = mutexes[j.t.cs.mutex];
        m.owner = null; j.eff = j.prio;
        if (m.waiters.length) {
          m.waiters.sort((a, b) => b.eff - a.eff || a.seq - b.seq);
          const w = m.waiters.shift();
          if (inTrace(w.blockedAt, time)) tr.blocks.push({ id: w.t.id, s: w.blockedAt / 1000, e: time / 1000 });
          const d = (time - w.blockedAt) / 1000; if (d > (maxBlock[w.t.id]?.ms || 0)) maxBlock[w.t.id] = { ms: d, by: j.t.id };
          w.blocked = null; m.owner = w; w.phase = 1; w.left = w.crit; boost(m);
        }
        j.phase = 2; j.left = j.post; continue;
      }
      finish(j); return;
    }
  };

  let guard = 0;
  while (time < end && guard++ < 5e6) {
    for (const t of tasks) {
      if (!t.period) continue;
      while (t.nextRel <= time + 1e-6) {
        if (t.start) { if (framesReleased >= frames) { t.nextRel = Infinity; break; } frameStart[framesReleased] = t.nextRel; release(t, t.nextRel, t.nextRel, framesReleased++); }
        else if (!t.pending) { release(t, t.nextRel, null, -1); t.pending = 1; } // a busy thread skips this release (overrun)
        t.nextRel += t.period * 1000;
      }
    }
    const cur = pick();
    let tNext = Infinity;
    for (const t of tasks) if (t.period && t.nextRel < tNext) tNext = t.nextRel;
    if (cur) tNext = Math.min(tNext, time + cur.left);
    if (!isFinite(tNext)) break;
    if (tNext > end) tNext = end;
    if (cur) {
      cur.left -= tNext - time;
      if (inTrace(time, tNext) && tNext > time) {
        const last = tr.runs[tr.runs.length - 1];
        const crit = cur.phase === 1;
        if (last && last.id === cur.t.id && last.seq === cur.seq && Math.abs(last.e - time / 1000) < 1e-6 && last.crit === crit) last.e = tNext / 1000;
        else tr.runs.push({ id: cur.t.id, s: time / 1000, e: tNext / 1000, crit, seq: cur.seq, eff: cur.eff, boosted: cur.eff > cur.prio });
      }
    }
    time = tNext;
    if (cur && cur.left <= 1e-6) advance(cur);
    if (framesReleased >= frames && !ready.some((j) => j.frame >= 0) && time > frameStart[frames - 1]) break;
    if (chainLive > 40) break; // overloaded: frames queue up forever, remaining frames are misses
  }
  // frames that never finished (overload) count as misses
  const out = new Float64Array(frames);
  for (let f = 0; f < frames; f++) out[f] = lat[f] ?? 1e3;
  return { lat: out, frameStart: frameStart.map((x) => x / 1000), trace: tr, maxBlock };
}

// summary numbers for a set of frame latencies
export function stats(lat, deadline) {
  const s = Float64Array.from(lat).sort();
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
  let misses = 0; for (const x of s) if (x > deadline) misses++;
  const worst = s[s.length - 1];
  let worstFrame = 0; for (let i = 0; i < lat.length; i++) if (lat[i] === worst) { worstFrame = i; break; }
  return { p50: q(0.5), p99: q(0.99), worst, misses, n: s.length, margin: Math.max(0, 1 - worst / deadline), worstFrame };
}

// extreme-value tail estimate (Gumbel fit by moments): expected misses per 1,000 frames
export function tail(lat, deadline) {
  const n = lat.length; let m = 0; for (const x of lat) m += x; m /= n;
  let v = 0; for (const x of lat) v += (x - m) ** 2; v /= n - 1;
  const beta = Math.sqrt(6 * v) / Math.PI || 1e-9, mu = m - 0.5772 * beta;
  const p = 1 - Math.exp(-Math.exp(-(deadline - mu) / beta));
  return { perThousand: p * 1000, mu, beta };
}
