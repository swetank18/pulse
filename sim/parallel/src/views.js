// Two more chip-panel views: "Averages lie" (200 CI runs vs PULSE's tail fit vs 3,000 drives) and "Trend" (six sprints + CUSUM drift alarm).
import { DEADLINE } from './model.js';

const C = { teal: '#4ff0d2', amber: '#ffb627', ember: '#ff4a2a', blue: '#7cc7ff', ink: '#eaf6f8', mute: '#94b0bb', dim: '#5d7a86' };
function setup(cv) {
  const g = cv.getContext('2d'); const dpr = Math.min(2, devicePixelRatio || 1);
  const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return null;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); return { g, w, h };
}
const f1 = (x) => (x >= 999 ? '∞' : x >= 10 ? x.toFixed(1) : x.toFixed(2));

// CUSUM drift alarm on a series of p99 values (same idea as Heartwood's trend detector):
// baseline = median of the first two sprints; S grows by (x/base - 1 - k) and alarms above h.
export function cusum(series, k = 0.05, hAlarm = 0.1) {
  if (series.length < 3) return { S: series.map(() => 0), alarmAt: null };
  const base = [...series.slice(0, 2)].sort((a, b) => a - b)[0] * 0.5 + [...series.slice(0, 2)].sort((a, b) => a - b)[1] * 0.5;
  let s = 0, alarmAt = null; const S = series.map((x, i) => { if (i < 2) return 0; s = Math.max(0, s + (x / base - 1) - k); if (alarmAt == null && s > hAlarm) alarmAt = i; return s; });
  return { S, alarmAt, base };
}

// "Averages lie": the fleet's 3,000 drives as dust, the 200 CI runs as ticks, PULSE's tail curve fitted on those 200
export function drawDust(cv, d, { big = false } = {}) {
  const s = setup(cv); if (!s || !d) return; const { g, w, h } = s;
  const { ci, field, label } = d; const n = field.lat.length;
  const top = big ? 96 : 70, L = 46, R = w - 18, B = h - (big ? 40 : 30);
  // stat boxes
  const boxes = [
    [`${f1(field.p50)} ms`, 'typical run: looks fine', C.ink],
    [`${ci.misses} / 200`, `CI test: ${ci.misses ? 'FAIL' : 'PASS'}`, ci.misses ? C.ember : C.teal],
    [`≈ ${ci.tail.perThousand < 0.05 ? '<0.1' : f1(ci.tail.perThousand)} / 1,000`, 'misses PULSE predicts from those 200', C.amber],
    [`${field.misses} / ${n.toLocaleString()}`, `what ${n.toLocaleString()} drives did`, field.misses ? C.ember : C.teal],
  ];
  const bw = (w - L - 18) / 4;
  boxes.forEach(([v, t, col], i) => {
    const x = L + i * bw; g.fillStyle = 'rgba(255,255,255,0.035)'; g.strokeStyle = i === 2 ? 'rgba(255,182,39,0.5)' : 'rgba(150,220,235,0.15)';
    g.beginPath(); g.roundRect(x, 6, bw - 8, top - 22, 8); g.fill(); g.stroke();
    g.fillStyle = col; g.font = `600 ${big ? 20 : 14}px "JetBrains Mono", monospace`; g.textAlign = 'left'; g.fillText(v, x + 10, 6 + (big ? 30 : 21));
    g.fillStyle = C.mute; g.font = `500 ${big ? 12 : 10.5}px Inter, system-ui`; g.fillText(t, x + 10, 6 + (big ? 52 : 37));
  });
  // axis
  let lo = Infinity, hi = 0; for (const x of field.lat) { const v = Math.min(x, 120); if (v < lo) lo = v; if (v > hi) hi = v; }
  lo = Math.floor(lo / 2) * 2; hi = Math.max(DEADLINE + 6, Math.ceil(Math.min(hi, 80) / 2) * 2 + 2);
  const X = (ms) => L + ((ms - lo) / (hi - lo)) * (R - L);
  const dx = X(DEADLINE);
  g.fillStyle = 'rgba(255,60,40,0.07)'; g.fillRect(dx, top, R - dx, B - top);
  g.strokeStyle = C.ember; g.setLineDash([5, 4]); g.lineWidth = 1.5; g.beginPath(); g.moveTo(dx, top); g.lineTo(dx, B); g.stroke(); g.setLineDash([]);
  g.fillStyle = '#ff8a6a'; g.font = '600 11px Inter'; g.textAlign = 'center'; g.fillText(`deadline ${DEADLINE} ms`, dx, top - 4);
  g.font = '500 10.5px "JetBrains Mono", monospace'; g.fillStyle = C.dim;
  const step = hi - lo > 40 ? 10 : 4;
  for (let ms = Math.ceil(lo / step) * step; ms <= hi; ms += step) { g.fillText(String(ms), X(ms), B + 14); g.fillStyle = 'rgba(150,200,220,0.06)'; g.fillRect(X(ms), top, 1, B - top); g.fillStyle = C.dim; }
  g.fillText('slowest moment of each run (ms)', (L + R) / 2, B + (big ? 30 : 26));
  // dust: bin per 5 px
  const binPx = big ? 6 : 5, bins = Math.max(10, Math.floor((R - L) / binPx)); const cnt = new Array(bins).fill(0);
  const bi = (ms) => Math.max(0, Math.min(bins - 1, Math.floor(((Math.min(ms, hi) - lo) / (hi - lo)) * bins)));
  for (const x of field.lat) cnt[bi(x)]++;
  const dot = binPx - 1.5, rows = Math.floor((B - top - 6) / binPx); const per = Math.max(1, Math.ceil(Math.max(...cnt) / rows));
  for (let b = 0; b < bins; b++) {
    const ms = lo + ((b + 0.5) / bins) * (hi - lo); const col = ms > DEADLINE ? C.ember : ms >= 0.8 * DEADLINE ? C.amber : C.teal;
    const k = Math.ceil(cnt[b] / per); g.fillStyle = col;
    for (let j = 0; j < k; j++) { g.globalAlpha = 0.55 + 0.45 * ((b * 7 + j * 3) % 5) / 5; g.beginPath(); g.arc(L + b * binPx + binPx / 2, B - 3 - j * binPx, dot / 2, 0, 7); g.fill(); }
  }
  g.globalAlpha = 1;
  // PULSE's Gumbel tail curve, fitted on the 200 CI runs, scaled to the same dot units
  const { mu, beta } = ci.tail; const bwMs = (hi - lo) / bins;
  g.strokeStyle = C.amber; g.lineWidth = 2; g.shadowColor = C.amber; g.shadowBlur = 8; g.beginPath();
  for (let px = L; px <= R; px += 2) { const ms = lo + ((px - L) / (R - L)) * (hi - lo); const z = (ms - mu) / beta; const f = Math.exp(-(z + Math.exp(-z))) / beta;
    const y = B - 3 - (n * f * bwMs / per) * binPx; px === L ? g.moveTo(px, Math.max(top, y)) : g.lineTo(px, Math.max(top, y)); }
  g.stroke(); g.shadowBlur = 0;
  // the 200 CI runs as white ticks on the floor
  g.fillStyle = 'rgba(255,255,255,0.75)'; for (const x of ci.lat) g.fillRect(X(Math.min(x, hi)) - 0.5, B + 1, 1, 4);
  g.textAlign = 'left'; g.font = '600 10.5px Inter'; g.fillStyle = C.amber; g.fillText('PULSE tail fit (from the 200 CI runs)', L + 6, top + 12);
  g.fillStyle = C.mute; g.fillText(`dots: ${n.toLocaleString()} drives${per > 1 ? ` (1 dot ≈ ${per})` : ''} · ticks: the 200 CI runs · ${label}`, L + 6, top + 27);
}

// The trend: slowest run and 99th percentile per sprint, both companies, PULSE flags, CUSUM alarm on A
export function drawTrend(cv, hist, { big = false } = {}) {
  const s = setup(cv); if (!s) return; const { g, w, h } = s;
  const L = 52, R = w - 24, top = big ? 40 : 26, B = h - (big ? 52 : 40);
  const lo = 15, hi = 66; const Y = (ms) => B - ((Math.min(ms, hi) - lo) / (hi - lo)) * (B - top); const X = (i) => L + ((i + 0.5) / 6) * (R - L);
  g.fillStyle = 'rgba(255,60,40,0.07)'; g.fillRect(L, top, R - L, Y(DEADLINE) - top);
  g.fillStyle = 'rgba(255,182,39,0.05)'; g.fillRect(L, Y(DEADLINE), R - L, Y(0.8 * DEADLINE) - Y(DEADLINE));
  g.font = '500 10.5px "JetBrains Mono", monospace'; g.textAlign = 'right';
  for (let ms = 20; ms <= 60; ms += 10) { g.fillStyle = 'rgba(150,200,220,0.07)'; g.fillRect(L, Y(ms), R - L, 1); g.fillStyle = C.dim; g.fillText(`${ms} ms`, L - 6, Y(ms) + 4); }
  g.strokeStyle = C.ember; g.lineWidth = 1.5; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(L, Y(DEADLINE)); g.lineTo(R, Y(DEADLINE)); g.stroke(); g.setLineDash([]);
  g.textAlign = 'left'; g.fillStyle = '#ff8a6a'; g.font = '600 11px Inter'; g.fillText(`deadline ${DEADLINE} ms: a car past the line`, L + 6, Y(DEADLINE) - 5);
  g.fillStyle = C.amber; g.fillText('at-risk zone (within 20%)', L + 6, Y(0.8 * DEADLINE) - 5);
  g.textAlign = 'center'; g.fillStyle = C.mute; g.font = '600 11px "JetBrains Mono", monospace';
  for (let i = 0; i < 6; i++) g.fillText(`S${i + 1}${hist[i] ? ' · ' + hist[i].card.key.replace('PULSE-', '#') : ''}`, X(i), B + 18);
  if (!hist.length) return;
  const line = (vals, col, dash, wd) => { g.strokeStyle = col; g.lineWidth = wd; g.setLineDash(dash); g.beginPath(); vals.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)))); g.stroke(); g.setLineDash([]); };
  const A = hist.map((x) => x.L.field), Bv = hist.map((x) => x.R.field);
  line(A.map((f) => f.p99), 'rgba(124,199,255,0.55)', [4, 4], 1.5); line(Bv.map((f) => f.p99), 'rgba(79,240,210,0.55)', [4, 4], 1.5);
  line(A.map((f) => f.worst), C.blue, [], 2.4); line(Bv.map((f) => f.worst), C.teal, [], 2.4);
  hist.forEach((x, i) => {
    const a = x.L.field, b = x.R.field;
    g.fillStyle = a.misses ? C.ember : C.blue; g.beginPath(); g.arc(X(i), Y(a.worst), 5, 0, 7); g.fill();
    if (a.misses) { g.fillStyle = C.ember; g.font = '600 11px Inter'; g.textAlign = 'center'; g.fillText(`${a.misses} late`, X(i), Y(a.worst) - 10); }
    if (x.L.rolled) { g.fillStyle = C.mute; g.font = '500 10px Inter'; g.textAlign = 'center'; g.fillText('A rolled back', X(i), Y(a.worst) + (a.misses ? 18 : -10)); }
    g.fillStyle = C.teal; g.beginPath(); g.arc(X(i), Y(b.worst), 5, 0, 7); g.fill();
    if (x.pulse.v !== 'pass') { const y = Y(b.worst) + 14; g.fillStyle = C.amber; g.beginPath(); g.moveTo(X(i), y - 5); g.lineTo(X(i) + 5, y); g.lineTo(X(i), y + 5); g.lineTo(X(i) - 5, y); g.fill();
      g.font = '600 10px Inter'; g.textAlign = 'center'; g.fillText(x.fixed ? 'PULSE flag → fixed' : 'PULSE flag', X(i), y + 17); }
  });
  const cs = cusum(A.map((f) => f.p99));
  if (cs.alarmAt != null) {
    const x = X(cs.alarmAt); g.strokeStyle = C.amber; g.lineWidth = 1.5; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(x, top); g.lineTo(x, B); g.stroke(); g.setLineDash([]);
    g.fillStyle = C.amber; g.font = '600 11px Inter'; g.textAlign = 'left'; g.fillText(`◆ drift alarm on A's own data (CUSUM): sprint ${cs.alarmAt + 1}`, Math.min(x + 6, R - 270), top + 14);
  }
  // legend
  g.font = '500 11px Inter'; g.textAlign = 'left'; let lx = L; const ly = h - 10;
  for (const [col, t, dash] of [[C.blue, 'A: slowest drive', 0], ['rgba(124,199,255,0.55)', 'A: 99th pct', 1], [C.teal, 'B: slowest drive', 0], ['rgba(79,240,210,0.55)', 'B: 99th pct', 1]]) {
    g.strokeStyle = col; g.lineWidth = 2; g.setLineDash(dash ? [4, 3] : []); g.beginPath(); g.moveTo(lx, ly - 4); g.lineTo(lx + 18, ly - 4); g.stroke(); g.setLineDash([]);
    g.fillStyle = C.mute; g.fillText(t, lx + 24, ly); lx += g.measureText(t).width + 46;
  }
}
