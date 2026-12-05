// The simulation side of the app. Runs inside a Web Worker (worker.js) so the 3D worlds never freeze,
// or inline as a fallback. Every result is plain data (no functions) so it can cross to the page.
import { Game, evidence } from './game.js';
import { buildConfig, run, traceFrame } from './model.js';

const lite = (c) => c && { id: c.id, key: c.key, title: c.title, value: c.value, desc: c.desc, fix: c.fix ? { title: c.fix.title, cost: c.fix.cost } : null };
const side = (x) => ({ ci: x.ci, rolled: x.rolled, field: x.field, lat: x.lat, gap: x.gap, worstFrame: x.worstFrame });

export function makeHandler() {
  const game = new Game();
  const state = () => ({ sprint: game.sprint, left: [...game.left], right: [...game.right], fixes: { ...game.fixes }, score: JSON.parse(JSON.stringify(game.score)), remaining: game.remaining().map((c) => c.id) });
  const preview = (id) => { const p = game.preview(id); return { card: lite(p.card), chk: p.chk, fixChk: p.fixChk }; };
  const ship = (id, fix) => {
    const h = game.ship(id, fix);
    return { i: h.i, card: lite(h.card), fixed: h.fixed, pulse: h.pulse, fixPulse: h.fixPulse, L: side(h.L), R: side(h.R),
      trace: { L: game.trace(h, 'L'), R: game.trace(h, 'R') }, evidence: evidence(h, 'R'), state: state() };
  };
  return {
    state,
    baseline() { return run(buildConfig([]), 400, 'base').lat; },
    reset() { game.reset(); return state(); },
    preview,
    ship,
    // one tour sprint: check it, take PULSE's fix if it has one, ship it
    tourStep(id) { const p = preview(id); const fix = p.chk.v !== 'pass' && !!p.card.fix; return { p, fix, h: ship(id, fix) }; },
    stress(k) {
      const cfg = { L: buildConfig(game.left, { load: k }), R: buildConfig(game.right, { fixes: game.fixes, load: k }) };
      const seed = 'st' + k + game.sprint; const out = { k, res: {}, trace: {} };
      for (const s of ['L', 'R']) { const r = run(cfg[s], 1000, seed); out.res[s] = { misses: r.misses, worst: r.worst, n: r.n }; out.trace[s] = traceFrame(cfg[s], 1000, seed, r.worstFrame); }
      return out;
    },
  };
}
