// "Inside the chip": the QNX scheduler timeline for one camera frame, like a living System Profiler.
import { DEADLINE } from './model.js';

const KIND = { chain: '#4ff0d2', ctrl: '#7cc7ff', feature: '#b48cff', low: '#6f8796', load: '#ff5d4a' };
const fmt = (v) => (v >= 10 ? v.toFixed(1) : v.toFixed(2));

export function drawTimeline(cv, data, { reveal = 1, big = false } = {}) {
  const g = cv.getContext('2d'); const dpr = Math.min(2, devicePixelRatio || 1);
  const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  if (!data) return;
  const { t0, lat, trace, cfg } = data;
  const tasks = [...cfg.tasks].sort((a, b) => b.prio - a.prio);
  const L = big ? 190 : 150, Rr = w - 16, top = big ? 62 : 46, bottom = h - 22;
  const rowH = Math.min(big ? 46 : 22, (bottom - top) / tasks.length);
  const span = Math.max(DEADLINE + 8, Math.min(lat, 200) + 6);
  const X = (ms) => L + ((ms - (t0 - 1)) / (span + 1)) * (Rr - L);
  const rowOf = Object.fromEntries(tasks.map((t, i) => [t.id, i]));
  const Y = (id) => top + rowOf[id] * rowH;
  const cursor = t0 + Math.min(lat, 200) * reveal;

  // grid + time labels
  g.font = `500 ${big ? 11 : 10}px "JetBrains Mono", monospace`; g.textAlign = 'center';
  for (let ms = 0; ms <= span; ms += 10) {
    const x = X(t0 + ms); g.fillStyle = 'rgba(150,200,220,0.07)'; g.fillRect(x, top - 4, 1, tasks.length * rowH + 4);
    g.fillStyle = 'rgba(170,210,225,0.55)'; g.fillText(`${ms} ms`, x, top - 10);
  }
  // rows
  tasks.forEach((t, i) => {
    const y = top + i * rowH;
    if (i % 2 === 0) { g.fillStyle = 'rgba(255,255,255,0.018)'; g.fillRect(L, y, Rr - L, rowH); }
    g.textAlign = 'right'; g.fillStyle = t.kind === 'chain' ? '#dffcf6' : '#b9cdd6'; g.font = `${t.kind === 'chain' ? 600 : 500} ${big ? 12.5 : 11}px Inter, system-ui`;
    g.fillText(t.name, L - 40, y + rowH / 2 + 4);
    g.fillStyle = KIND[t.kind]; g.font = `600 ${big ? 11 : 10}px "JetBrains Mono", monospace`; g.fillText(String(t.prio), L - 10, y + rowH / 2 + 4);
  });
  // deadline zone
  const dx = X(t0 + DEADLINE);
  g.fillStyle = 'rgba(255,60,40,0.06)'; g.fillRect(dx, top - 4, Rr - dx, tasks.length * rowH + 4);
  g.save(); g.shadowColor = '#ff4a2a'; g.shadowBlur = 14; g.fillStyle = '#ff4a2a'; g.fillRect(dx - 1, top - 6, 2, tasks.length * rowH + 8); g.restore();
  g.fillStyle = '#ff8a6a'; g.font = '600 11px Inter, system-ui'; g.textAlign = 'center'; g.fillText(`deadline ${DEADLINE} ms`, dx, bottom + 14);
  // frame start
  g.fillStyle = 'rgba(79,240,210,0.7)'; g.fillRect(X(t0), top - 6, 1.5, tasks.length * rowH + 8);

  g.save(); g.beginPath(); g.rect(0, 0, X(cursor), h); g.clip();
  // job response windows of the frame's chain (faint)
  for (const j of trace.jobs) if (j.frame >= 0 && rowOf[j.id] != null) { g.fillStyle = 'rgba(79,240,210,0.07)'; g.fillRect(X(j.rel), Y(j.id) + 2, X(j.fin) - X(j.rel), rowH - 4); }
  // mutex waits
  for (const b of trace.blocks) if (rowOf[b.id] != null) {
    g.strokeStyle = '#ff5d4a'; g.setLineDash([4, 3]); g.lineWidth = 2; g.beginPath(); g.moveTo(X(b.s), Y(b.id) + rowH / 2); g.lineTo(X(b.e), Y(b.id) + rowH / 2); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#ff8a6a'; g.font = '600 10px Inter'; g.textAlign = 'left'; g.fillText(`waiting for lock ${fmt(b.e - b.s)} ms`, X(b.s) + 3, Y(b.id) + 9);
  }
  // execution
  for (const r of trace.runs) {
    if (rowOf[r.id] == null) continue;
    const t = cfg.tasks.find((x) => x.id === r.id); const x0 = X(r.s), x1 = Math.max(X(r.e), x0 + 1.2); const y = Y(r.id) + 3, hh = rowH - 6;
    const col = KIND[t.kind];
    g.fillStyle = col; g.globalAlpha = 0.85; g.fillRect(x0, y, x1 - x0, hh); g.globalAlpha = 1;
    if (r.crit) { g.fillStyle = 'rgba(255,182,39,0.9)'; g.fillRect(x0, y + hh - 3, x1 - x0, 3); }
    if (r.boosted) { g.strokeStyle = '#ffb627'; g.lineWidth = 1.5; g.strokeRect(x0, y, x1 - x0, hh); g.fillStyle = '#ffd27a'; g.font = '600 9.5px "JetBrains Mono"'; g.textAlign = 'left'; if (x1 - x0 > 30) g.fillText(`↑${r.eff}`, x0 + 2, y + hh - 4); }
  }
  g.restore();
  // end-to-end bracket
  const ex = X(Math.min(cursor, t0 + Math.min(lat, 200)));
  const late = lat > DEADLINE; const done = reveal >= 1;
  g.strokeStyle = done ? (late ? '#ff4a2a' : '#4ff0d2') : '#ffffff'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(X(t0), top - 32); g.lineTo(ex, top - 32); g.stroke();
  g.fillStyle = g.strokeStyle; g.beginPath(); g.arc(ex, top - 32, 3.5, 0, 7); g.fill();
  g.font = '600 11px "JetBrains Mono", monospace'; g.textAlign = 'left';
  const label = done ? `camera → brake ${fmt(lat)} ms${late ? `  · ${fmt(lat - DEADLINE)} ms LATE` : `  · ${fmt(DEADLINE - lat)} ms to spare`}` : `deciding… ${fmt((cursor - t0))} ms`;
  const tw = g.measureText(label).width; if (ex + 10 + tw > Rr) { g.textAlign = 'right'; g.fillText(label, ex - 10, top - 28); } else g.fillText(label, ex + 10, top - 28);
  // cursor
  if (!done) { g.fillStyle = 'rgba(255,255,255,0.8)'; g.fillRect(X(cursor), top - 4, 1.5, tasks.length * rowH + 4); }
  // legend
  if (big) {
    let lx = L; g.font = '500 11px Inter'; g.textAlign = 'left';
    for (const [k, label] of [['chain', 'brake chain'], ['ctrl', 'car control'], ['feature', 'new features'], ['low', 'low priority'], ['load', 'stress load']]) {
      g.fillStyle = KIND[k]; g.fillRect(lx, bottom + 6, 10, 10); g.fillStyle = '#b9cdd6'; g.fillText(label, lx + 14, bottom + 15); lx += g.measureText(label).width + 34;
    }
    g.fillStyle = '#ffb627'; g.fillRect(lx, bottom + 12, 10, 3); g.fillStyle = '#b9cdd6'; g.fillText('holding the CAN lock', lx + 14, bottom + 15);
  }
}
