// Six timing rules from different machines (from Heartwood): builds, PULSE early warning (median+MAD baseline + CUSUM)
// and the extreme-value tail estimate. Deterministic (seeded).

export const BUILDS = 12;
export const RUNS_PER_BUILD = 200;

function hash(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; }
export function rng(seed) { let a = (typeof seed === 'string' ? hash(seed) : seed) >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (R) => { let u = 0, v = 0; while (!u) u = R(); while (!v) v = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

// Six timing rules. Limits are our assumptions, chosen from the sourced context in `why`.
export const REQS = [
  {
    id: 'REQ-AEB-002', short: 'Highway braking', title: 'Brake decision chain', machine: 'Car · emergency braking at 100 km/h', icon: 'car',
    limit: 50, mu: 26, sigma: 0.05, tailP: 0.012, tailMs: 3, pattern: 'drift', owner: 'Priya Nair', issue: 'PULSE-12', hue: 0.52,
    rule: 'From camera frame to brake command in 50 ms or less, every time.',
    why: 'US law (FMVSS 127) requires emergency braking in new cars from 2029, tested at up to 100 km/h. At that speed the car moves 2.8 cm every millisecond.',
    physical: { per: 2.78, unit: 'cm', label: 'further travelled before braking (at 100 km/h)' },
    chain: [['Camera frame', 0.22], ['Perception', 0.48], ['Decision', 0.2], ['Brake command', 0.1]], drift: 'Perception',
  },
  {
    id: 'REQ-BUS-002', short: 'Mars Pathfinder', title: 'Spacecraft data-bus task', machine: 'Mars Pathfinder lander · 1997', icon: 'lander',
    limit: 100, mu: 55, sigma: 0.05, tailP: 0.004, tailMs: 4, pattern: 'pathfinder', owner: 'Flight software team', issue: 'PULSE-7', hue: 0.08,
    rule: 'The high-priority bus task must finish inside every bus cycle.',
    why: 'In 1997 a low-priority weather task held a lock the bus task needed. The bus task missed its cycle and the lander kept resetting. Engineers fixed it from Earth by turning on priority inheritance, which QNX mutexes have on by default.',
    physical: { per: 1, unit: 'ms', label: 'late inside the bus cycle' },
    chain: [['Bus scheduler', 0.2], ['Lock wait', 0.35], ['Data distribution', 0.45]], drift: 'Lock wait',
  },
  {
    id: 'REQ-SAF-003', short: 'Press safety guard', title: 'Light-curtain stop signal', machine: 'Factory press · light curtain', icon: 'press',
    limit: 10, mu: 5.2, sigma: 0.05, tailP: 0.004, tailMs: 0.5, pattern: 'stable', owner: 'Arjun Mehta', issue: 'PULSE-15', hue: 0.33,
    rule: 'When a hand breaks the light curtain, the stop signal goes out in 10 ms or less.',
    why: 'The safety standard ISO 13855 sets guard distance from response time: every extra millisecond moves the guard 2 mm further from the machine.',
    physical: { per: 2, unit: 'mm', label: 'more guard distance needed' },
    chain: [['Light curtain', 0.3], ['Safety logic', 0.45], ['Stop output', 0.25]], drift: 'Safety logic',
  },
  {
    id: 'REQ-AIR-004', short: 'Airbag', title: 'Airbag fire decision', machine: 'Car · airbag controller', icon: 'airbag',
    limit: 5, mu: 2.6, sigma: 0.1, tailP: 0.006, tailMs: 0.25, pattern: 'noisy', owner: 'Kenji Sato', issue: 'PULSE-18', hue: 0.92,
    rule: 'Crash detected to fire command in 5 ms or less.',
    why: 'A front airbag needs about 30 ms to inflate, so the decision has only a few milliseconds to spare. This one is noisy but safe: PULSE must not cry wolf.',
    physical: { per: 1, unit: 'ms', label: 'of the 30 ms inflation budget used' },
    chain: [['Crash sensor', 0.35], ['Crash algorithm', 0.5], ['Fire command', 0.15]], drift: 'Crash algorithm',
  },
  {
    id: 'REQ-ROB-005', short: 'Robot arm', title: 'Joint control loop', machine: 'Robot arm · 1 kHz control loop', icon: 'robot',
    limit: 1.0, mu: 0.52, sigma: 0.05, tailP: 0.004, tailMs: 0.05, pattern: 'step', owner: 'Lena Fischer', issue: 'PULSE-21', hue: 0.72,
    rule: 'Every 1 ms control cycle finishes inside 1 ms.',
    why: 'Robot arms read sensors and move joints a thousand times a second (ros2_control). In build 11 a new logging task was given too high a priority.',
    physical: { per: 1, unit: 'ms', label: 'late in the control cycle' },
    chain: [['Read joints', 0.3], ['Control law', 0.45], ['Write motors', 0.25]], drift: 'Control law',
  },
  {
    id: 'REQ-PACE-006', short: 'Pacemaker', title: 'Pacing pulse timing', machine: 'Pacemaker · pacing output', icon: 'heart',
    limit: 2.0, mu: 0.9, sigma: 0.05, tailP: 0.004, tailMs: 0.08, pattern: 'improve', owner: 'Dr. Sara Okafor', issue: 'PULSE-24', hue: 0.0,
    rule: 'The pacing pulse leaves within 2 ms of its scheduled time.',
    why: 'Pacemakers keep the heart in rhythm with precise timing windows (public PACEMAKER system specification). This team made it faster over time.',
    physical: { per: 1, unit: 'ms', label: 'off the scheduled beat' },
    chain: [['Heart sense', 0.4], ['Timing logic', 0.4], ['Pace output', 0.2]], drift: 'Timing logic',
  },
];

// how much slower each build runs (1 = same as build 1)
function factor(req, b, mode, detect) {
  if (req.pattern === 'drift') {
    const unfixed = [1, 1, 1.01, 1, 1.08, 1.17, 1.27, 1.38, 1.5, 1.6, 1.7, 1.8][b];
    if (mode === 'with' && detect != null && b > detect) return 1.02;
    return unfixed;
  }
  if (req.pattern === 'step') return b >= 10 ? 1.45 : 1 + 0.005 * Math.sin(b);
  if (req.pattern === 'improve') return 1 - 0.015 * b;
  return 1 + 0.006 * Math.sin(b * 1.7);
}

export function runsFor(req, b, mode = 'with', opts = {}) {
  const n = opts.n || RUNS_PER_BUILD;
  const R = rng(`${req.id}|${b}|${n}|${opts.weather || ''}|${opts.salt || ''}`);
  const f = opts.factor ?? factor(req, b, mode, opts.detect);
  let tailP = req.tailP, tailMs = req.tailMs, f2 = f;
  if (req.pattern === 'pathfinder' && b === 2) { tailP = 0.08; tailMs = req.limit * 0.9; } // build 3: inheritance off -> blocking
  if (opts.weather === 'wind') f2 *= 1.01;                      // low-priority load: QNX preempts it, tiny effect
  if (opts.weather === 'lightning') { tailP = Math.max(tailP, 0.05); tailMs = req.limit * 0.7; } // task at wrong priority
  if (opts.weather === 'hail') { tailP *= 6; tailMs *= 2.5; }  // short bursts: only the tail grows
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let x = req.mu * f2 * Math.exp(req.sigma * gauss(R));
    if (R() < tailP) x += tailMs * -Math.log(1 - R());
    out[i] = x;
  }
  return out;
}

const q = (s, p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
export function stats(req, runs) {
  const s = Float64Array.from(runs).sort();
  const worst = s[s.length - 1];
  let misses = 0; for (const x of s) if (x > req.limit) misses++;
  return { p50: q(s, 0.5), p99: q(s, 0.99), worst, misses, margin: Math.max(0, 1 - worst / req.limit) };
}

// PULSE early warning: robust baseline (median + MAD) plus CUSUM on p99, across builds
export function history(req, mode = 'with') {
  const out = [];
  let detect = null, cusum = 0;
  const base = [];
  for (let b = 0; b < BUILDS; b++) {
    const st = stats(req, runsFor(req, b, mode, { detect }));
    let z = 0, flag = false;
    if (base.length >= 3) {
      const sorted = [...base].sort((a, c) => a - c);
      const med = sorted[Math.floor(sorted.length / 2)];
      const mad = [...base].map((v) => Math.abs(v - med)).sort((a, c) => a - c)[Math.floor(base.length / 2)] || med * 0.01;
      z = (st.p99 - med) / (1.4826 * mad + 1e-9);
      const k = Math.max(0.05, (2 * 1.4826 * mad) / med);
      cusum = Math.max(0, cusum + (st.p99 / med - 1) - k);
      flag = st.misses === 0 && st.p99 / med > 1.06 && (cusum > 0.1 || z > 6);
    }
    let verdict = st.misses > 0 ? 'fail' : st.worst >= 0.8 * req.limit || flag ? 'risk' : 'pass';
    if (flag && detect == null && mode === 'with' && verdict !== 'fail') detect = b;
    if (verdict === 'pass' && !flag) base.push(st.p99);
    if (base.length > 6) base.shift();
    out.push({ b, ...st, z, cusum, flag, verdict });
  }
  const firstFail = out.findIndex((h) => h.verdict === 'fail');
  const firstFlag = out.findIndex((h) => h.flag);
  return { builds: out, detect, firstFail: firstFail < 0 ? null : firstFail, firstFlag: firstFlag < 0 ? null : firstFlag };
}

// Tail estimate (extreme value theory, Gumbel fit by moments on per-run worst cases)
export function tailEstimate(req, runs) {
  const n = runs.length; let m = 0; for (const x of runs) m += x; m /= n;
  let v = 0; for (const x of runs) v += (x - m) ** 2; v /= n - 1;
  const beta = (Math.sqrt(6 * v) / Math.PI) || 1e-9, mu = m - 0.5772 * beta;
  const p = 1 - Math.exp(-Math.exp(-(req.limit - mu) / beta));
  return { perThousand: p * 1000, p, mu, beta };
}

// Map a real evidence record (PULSE contract schema) to a ring on the matching tree
export function ringFromEvidence(ev) {
  const keys = { brake: 'REQ-AEB-002', aeb: 'REQ-AEB-002', bus: 'REQ-BUS-002', guard: 'REQ-SAF-003', curtain: 'REQ-SAF-003', airbag: 'REQ-AIR-004', robot: 'REQ-ROB-005', joint: 'REQ-ROB-005', pace: 'REQ-PACE-006' };
  const rings = [];
  for (const t of ev.tasks || []) {
    const id = Object.entries(keys).find(([k]) => (t.task_id || '').toLowerCase().includes(k))?.[1] || REQS[0].id;
    const req = REQS.find((r) => r.id === id);
    const worst = (t.latency_us?.max ?? 0) / 1000;
    const limit = t.deadline_us ? t.deadline_us / 1000 : req.limit;
    rings.push({ id, task: t.task_id, worst, p99: (t.latency_us?.p99 ?? 0) / 1000, misses: t.deadline_misses || 0, limit,
      margin: Math.max(0, 1 - worst / limit), verdict: (t.deadline_misses || 0) > 0 || worst > limit ? 'fail' : worst >= 0.8 * limit ? 'risk' : 'pass', build: ev.build_id, target: ev.target });
  }
  return rings;
}
