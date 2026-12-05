// PULSE: PARALLEL — the release game. Two worlds, one deck of Jira stories, one live QNX scheduler model.
import { World } from './city.js';
import { drawTimeline } from './timeline.js';
import { makeHandler } from './engine.js';
import { SPRINTS, CI_RUNS } from './game.js';
import { CARDS, DEADLINE, FIELD_RUNS, LOADS, STORY_PICKS, stopGap } from './model.js';
import { drawDust, drawTrend, cusum } from './views.js';
import { REQS, BUILDS, history as ruleHistory, ringFromEvidence } from './rules.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f1 = (x) => (x >= 999 ? '∞' : x.toFixed(1));
const cm = (m) => Math.round(Math.abs(m) * 100);
const SIDES = ['L', 'R'];
const TOUR_LEN = 140; // seconds (measured ~2:19)
const OWNER = REQS[0].owner; // the braking rule's owner (Teamwork Graph)

/* ------------------------------------------------------------------ simulation engine (Web Worker, inline fallback) */
const engine = (() => {
  let w = null, local = null, seq = 0; const pend = new Map();
  const loc = () => (local ||= makeHandler());
  try {
    w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    w.onmessage = (e) => { const p = pend.get(e.data.id); if (!p) return; pend.delete(e.data.id); e.data.ok ? p.res(e.data.data) : p.rej(new Error(e.data.err)); };
    w.onerror = (e) => { e.preventDefault?.(); w = null; for (const [, p] of pend) { try { p.res(loc()[p.op](...p.args)); } catch (x) { p.rej(x); } } pend.clear(); };
  } catch { w = null; }
  return {
    call(op, ...args) {
      if (!w) return new Promise((res, rej) => setTimeout(() => { try { res(loc()[op](...args)); } catch (x) { rej(x); } }, 0));
      const id = ++seq; return new Promise((res, rej) => { pend.set(id, { res, rej, op, args }); w.postMessage({ id, op, args }); });
    },
  };
})();

const W = { L: new World($('#cvL'), { tint: '#7cc7ff', seed: 7 }), R: new World($('#cvR'), { tint: '#4ff0d2', seed: 7 }) };
const ui = { st: { sprint: 0, remaining: CARDS.map((c) => c.id), score: { L: { value: 0, fails: 0, runs: 0, rollbacks: 0 }, R: { value: 0, fails: 0, runs: 0, rollbacks: 0, catches: 0, fixDays: 0 } }, left: [], right: [] },
  hist: [], sel: null, selTok: 0, chipView: 'timeline', lastP: null, base: null, busy: false, tour: false, chipSide: 'R', chip: { L: null, R: null }, reveal: { L: 1, R: 1 }, drive: { L: null, R: null } };
const done = () => ui.st.sprint >= SPRINTS;
const card = (id) => CARDS.find((c) => c.id === id);

/* ------------------------------------------------------------------ top beads */
function sideColor(h, s) { const x = h[s]; return x.field.misses > 0 ? 'fail' : x.rolled ? 'risk' : 'pass'; }
function renderBeads() {
  $('#beads').innerHTML = Array.from({ length: SPRINTS }, (_, i) => {
    const h = ui.hist[i]; const cls = h ? 'done' : i === ui.st.sprint ? 'cur' : '';
    const dot = (s) => (h ? `b-${sideColor(h, s)}` : '');
    return `<span class="bead ${cls}" title="Sprint ${i + 1}: left dot = Company A, right dot = Company B"><i><b class="${dot('L')}"></b><b class="${dot('R')}"></b></i>[0${i + 1}]</span>`;
  }).join('');
}

/* ------------------------------------------------------------------ board */
function renderBoard() {
  const n = Math.min(ui.st.sprint + 1, SPRINTS);
  $('#board-beat').textContent = `[0${n}]`;
  $('#board-title').textContent = done() ? 'All six sprints shipped' : `Sprint ${n} of ${SPRINTS} · pick a story`;
  $('#cards').innerHTML = done() ? '<div class="empty">Six sprints done. Press “Play again” or take the tour.</div>' : ui.st.remaining.map(card).map((c) => `
    <button class="card ${ui.sel === c.id ? 'sel' : ''}" data-id="${c.id}" ${ui.busy ? 'disabled' : ''}>
      <span class="k">${c.key}</span><span class="v">${c.value} pts</span>
      <div class="ttl">${c.title}</div><div class="d">${c.desc}</div></button>`).join('');
  $$('#cards .card').forEach((b) => b.addEventListener('click', () => !ui.tour && select(b.dataset.id)));
}

/* ------------------------------------------------------------------ PULSE panel */
function tab(t) { $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === t)); $$('.tab').forEach((x) => x.classList.toggle('on', x.id === 't-' + t)); $(`#tabs [data-t="${t}"]`).classList.remove('dot'); }
$$('#tabs button').forEach((b) => b.addEventListener('click', () => tab(b.dataset.t)));
const VLABEL = { pass: '✓ ON TRACK', risk: '▲ AT RISK', fail: '✕ WILL MISS' };

let termQ = Promise.resolve();
function term(lines, { clear = false } = {}) {
  termQ = termQ.then(async () => {
    const el = $('#term'); if (clear) el.innerHTML = '';
    for (const [cls, text] of lines) {
      const span = document.createElement('span'); span.className = cls; el.appendChild(span); el.appendChild(document.createTextNode('\n'));
      if (cls === 'c') { for (let i = 0; i <= text.length; i += 4) { span.textContent = text.slice(0, i); await sleep(10); } }
      span.textContent = text; el.parentElement.scrollTop = 1e6; await sleep(cls === 'c' ? 60 : 30);
    }
  });
  return termQ;
}

async function select(id, pre) {
  if (ui.busy || done()) return;
  const tok = ++ui.selTok; ui.sel = id; renderBoard();
  SIDES.forEach((s) => { if (W[s].state.phase !== 'idle') W[s].idle(); setReadout(s, null); });
  const c = card(id);
  $('#t-check').innerHTML = `<div class="story-line"><span class="k">${c.key}</span><b>${c.title}</b></div>
    <div class="verdict busy"><span class="spin"></span>PULSE is testing this build…</div>
    <div class="ac">1,000 runs on the QNX scheduler · 1,000 more under <code>qnx-load --burst</code> · drift vs earlier sprints · kernel trace</div>`;
  tab('check');
  term([['c', `> pulse.run_suite --build sprint-${ui.st.sprint + 1} --story ${c.key} --runs 1000`]], { clear: true });
  const p = await (pre || engine.call('preview', id));
  if (tok !== ui.selTok) return p;
  ui.lastP = p; const N = p.chk.normal, S = p.chk.stress;
  const lines = [['o', `  1,000 runs · p50 ${f1(N.p50)} ms · p99 ${f1(N.p99)} ms · worst ${f1(N.worst)} ms · ${N.misses} missed`],
    ['c', '> qnx-load --burst 4ms/40ms --prio 52   # stress'], ['o', `  1,000 runs under load · worst ${f1(S.worst)} ms · ${S.misses} missed`],
    ['c', '> pulse.check_drift --baseline sprint-1'], ['o', `  tail estimate ≈${N.tail.perThousand.toFixed(2)} misses / 1,000`]];
  if (id === 'telemetry') lines.push(['c', '> pulse.trace --kernel --mutex can'], ['o', `  brake (55) blocked ${f1(Math.max(N.maxBlock.brake?.ms || 0, S.maxBlock.brake?.ms || 0))} ms by telemetry (20)`]);
  for (const r of p.chk.reasons) lines.push([p.chk.v === 'fail' ? 'e' : 'w', `  ! ${r}`]);
  lines.push(['c', `> jira.update ${c.key} --pulse-status ${p.chk.v === 'pass' ? 'on-track' : p.chk.v === 'risk' ? 'at-risk' : 'will-miss'}`], [p.chk.v === 'pass' ? 'g' : 'w', `  ${VLABEL[p.chk.v]}`]);
  term(lines);
  renderCheck(p); renderRovo(p);
  if (p.chk.v !== 'pass') $('#tabs [data-t="rovo"]').classList.add('dot');
  return p;
}

function nums(x) { return `<div class="nums"><div><b>${f1(x.normal.p50)}</b><span>p50 ms</span></div><div><b>${f1(x.normal.p99)}</b><span>p99 ms</span></div><div><b>${f1(x.normal.worst)}</b><span>worst ms</span></div><div><b>${f1(x.stress.worst)}</b><span>under load</span></div></div>`; }
function renderCheck(p) {
  const { card: c, chk, fixChk } = p;
  let html = `<div class="story-line"><span class="k">${c.key}</span><b>${c.title}</b></div>
    <div class="ac">Acceptance: <code>brake within ${DEADLINE} ms of the camera frame (REQ-AEB-001)</code></div>
    <div class="links" title="Teamwork Graph links PULSE writes"><span><small>Rule</small>REQ-AEB-001</span><i></i><span><small>Owner</small>${OWNER}</span><i></i><span><small>Confluence</small>AEB timing spec</span><i></i><span><small>Evidence</small>run-${String(ui.st.sprint + 1).padStart(4, '0')}-pulse.json</span></div>
    <span class="verdict ${chk.v}">${VLABEL[chk.v]}</span>${nums(chk)}`;
  if (chk.reasons.length) html += `<ul class="reasons ${chk.v}">${chk.reasons.map((r) => `<li>${r}</li>`).join('')}</ul>`;
  else html += '<div class="ac">No deadline misses, no drift, no lock trouble. Safe to merge.</div>';
  html += '<div class="acts">';
  if (chk.v === 'pass') html += `<button class="act primary" data-fix="0">Ship it<small>both companies merge ${c.key}</small></button>`;
  else if (c.fix) {
    html += `<button class="act primary" data-fix="1">Ship with PULSE's fix<small>${c.fix.title}${c.fix.cost ? ` · +${c.fix.cost} day` : ' · free'} → ${VLABEL[fixChk.v].toLowerCase()}, worst ${f1(fixChk.normal.worst)} ms</small></button>`;
    html += '<button class="act" data-fix="0">Ship anyway<small>ignore PULSE</small></button>';
  } else html += '<button class="act" data-fix="0">Ship anyway<small>no fix known</small></button>';
  html += '</div><div class="ac" style="margin-top:8px">Company A merges the same story without the fix. It only sees its 200 CI runs.</div>';
  $('#t-check').innerHTML = html;
  $$('#t-check .act').forEach((b) => b.addEventListener('click', () => !ui.tour && ship(c.id, b.dataset.fix === '1')));
}

function renderRovo(p) {
  const { card: c, chk, fixChk } = p; const N = chk.normal;
  const say = {
    night: `Night mode makes perception about <b>4.5 ms slower on every frame</b>. Nothing fails yet, but the slowest run is now ${f1(N.worst)} ms, close to the 50 ms limit. The next feature will push it over. Pairing it with the SIMD perception build wins back 5 ms.`,
    logger: 'The debug logger runs at <b>priority 48, above perception (40)</b>. Every 10 ms it can cut in front of the brake chain. 200 CI runs easily miss its rare slow moments; the 99th percentile already jumped. Logs can wait, brakes can\'t: run it at priority 12.',
    telemetry: 'The new “fast” lock turns off <b>priority inheritance</b>. When telemetry (priority 20) holds the CAN lock, the brake (55) has to wait while other work runs in between. That is a priority inversion, the bug that kept resetting NASA\'s Mars Pathfinder. The QNX mutex lends telemetry the brake\'s priority until it lets go.',
    cyclist: 'Cyclist detection adds <b>3.5 ms to every frame</b>. On top of everything shipped so far, perception has no room left. Running it every 2nd frame keeps most of the benefit and gives back 2 ms.',
    maps: 'Live maps are heavy (38 ms of work every 200 ms) but run at <b>priority 10</b>. QNX\'s scheduler only gives them time the brake chain doesn\'t need, so braking is unchanged.',
  };
  const intro = chk.v === 'pass' ? `<p><b>${c.key} is safe to merge.</b> Over 1,000 runs the slowest brake command took ${f1(N.worst)} ms, ${f1(DEADLINE - N.worst)} ms under the limit. Under qnx-load bursts it stays at ${f1(chk.stress.worst)} ms.</p>`
    : `<p><b>${c.key} is ${chk.v === 'risk' ? 'at risk' : 'going to miss'}.</b> ${chk.reasons[0]}.</p>`;
  const why = say[c.id] ? `<p>${say[c.id]}</p>` : '';
  const fix = chk.v !== 'pass' && c.fix ? `<p>Suggested fix: <b>${c.fix.title}</b>. PULSE re-ran it: ${VLABEL[fixChk.v].toLowerCase()}, worst ${f1(fixChk.normal.worst)} ms.</p>` : '';
  $('#t-rovo').innerHTML = `<div class="rovo"><span class="av"></span><div>${intro}${why}${fix}<p style="color:var(--dim);font-size:11.5px">Rovo reads PULSE's evidence and the linked Jira story. It explains; it never changes code by itself.</p></div></div>${askBox()}`;
}
const QS = [['ship', 'Can we ship this?'], ['why', 'Why this verdict?'], ['changed', 'What changed since last sprint?'], ['worse', 'Which rules got worse?']];
function askBox() { return `<div class="ask"><div class="chips">${QS.map(([k, q]) => `<button data-q="${k}">${q}</button>`).join('')}</div><div class="answer" id="answer"></div></div>`; }
$('#t-rovo').addEventListener('click', (e) => { const b = e.target.closest('[data-q]'); if (b && !ui.tour) ask(b.dataset.q); });
const ANSWERS = {
  ship() { const p = ui.lastP; if (!p) return 'Pick a story first. I answer from PULSE\'s evidence.';
    if (p.chk.v === 'pass') return `<b style="color:var(--teal)">Yes.</b> ${p.card.key} passed 1,000 runs and 1,000 under load, with no drift. Slowest run ${f1(p.chk.normal.worst)} ms.`;
    return `<b style="color:var(--amber)">Not as is.</b> ${p.chk.reasons[0]}.${p.card.fix ? ` Take the fix, <b>${p.card.fix.title}</b>: PULSE re-ran it and the slowest run drops to ${f1(p.fixChk.normal.worst)} ms.` : ' There is no tested fix yet, so get the owner, ' + OWNER + ', to sign off first.'}`; },
  why() { const p = ui.lastP; if (!p) return 'Pick a story first.'; return p.chk.reasons.length ? `<ul>${p.chk.reasons.map((r) => `<li>${r}</li>`).join('')}</ul>` : `No misses in 2,000 runs, the slowest is ${f1(DEADLINE - p.chk.normal.worst)} ms under the limit, and the 99th percentile hasn't jumped. Nothing to flag.`; },
  changed() { const h = ui.hist; if (h.length < 1) return 'Nothing shipped yet, so there is nothing to compare.'; const b = h[h.length - 1], a = h[h.length - 2];
    if (!a) return `Sprint 1 set the baseline: Company B's 99th percentile is ${f1(b.R.field.p99)} ms.`;
    const d = (x, y) => `${f1(x)} → <b>${f1(y)} ms</b> (${y >= x ? '+' : '−'}${Math.round(Math.abs(y / x - 1) * 100)}%)`;
    return `Since sprint ${a.i + 1}: Company A's 99th percentile went ${d(a.L.field.p99, b.L.field.p99)}. Company B's went ${d(a.R.field.p99, b.R.field.p99)}.${b.L.field.misses ? ` A's car was late <b style="color:var(--ember)">${b.L.field.misses}</b> times this sprint.` : ''}`; },
  worse() { const rows = REQS.map((r) => { const H = ruleHistory(r, 'with'); const last = H.builds[BUILDS - 1]; return { r, H, W0: ruleHistory(r, 'without'), last }; });
    const bad = rows.filter((x) => x.H.firstFlag != null || x.last.verdict !== 'pass' || x.r.pattern === 'pathfinder');
    const car = ui.hist.length ? `<li><b>This car (REQ-AEB-001)</b>: Company A's slowest drive is ${f1(ui.hist[ui.hist.length - 1].L.field.worst)} ms, Company B's ${f1(ui.hist[ui.hist.length - 1].R.field.worst)} ms. Owner ${OWNER}.</li>` : '';
    return `<ul>${car}${bad.map(({ r, H, W0, last }) => `<li><b>${r.short}</b> (${r.id}): ${ruleStory(r, W0, H)} Now ${f1(last.worst)} of ${f1(r.limit)} ms. Owner ${r.owner}, ${r.issue}.</li>`).join('')}</ul><span style="color:var(--dim)">The airbag is noisy but never flagged: PULSE doesn't cry wolf.</span>`; },
};
function ask(k) { const box = $('#answer'); if (!box) return; const q = QS.find((x) => x[0] === k)[1];
  $$('#t-rovo .chips button').forEach((b) => b.classList.toggle('on', b.dataset.q === k));
  box.innerHTML = `<div class="q">${q}</div><span style="color:var(--mute)">Reading the evidence…</span>`;
  setTimeout(() => { const b2 = $('#answer'); if (b2) b2.innerHTML = `<div class="q">${q}</div><div>${ANSWERS[k]()}</div>`; }, 450); }

const LOAD_BTN = '<div class="acts"><button class="act" data-evload>Load a QNX run (.json)<small>an evidence file from PULSE on QNX 8.0 hardware</small></button><button class="act" data-evsample>Load the sample run<small>example file in the same format</small></button></div>';
function renderEvidence(h) {
  const ev = h.evidence; const txt = JSON.stringify(ev, null, 2);
  $('#t-evidence').innerHTML = `<div class="ev"><div class="story-line"><span class="k">${h.card.key}</span><b>evidence attached</b></div>
    <pre>${txt.replace(/</g, '&lt;')}</pre><div class="acts"><button class="act" id="dl">Download evidence.json<small>PULSE contract schema 1.0</small></button>
    <button class="act" data-evload>Load a QNX run<small>.json from the hardware rig</small></button><button class="act" data-evsample>Sample run<small>example file</small></button></div></div>`;
  $('#dl').addEventListener('click', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'application/json' })); a.download = `${ev.run_id}-evidence.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); });
}
$('#t-evidence').addEventListener('click', async (e) => {
  if (e.target.closest('[data-evload]')) $('#evfile').click();
  if (e.target.closest('[data-evsample]')) { try { loadEvidence(await (await fetch('demo-data/sample_evidence.json')).json(), 'sample'); } catch { /* offline file:// */ } }
});

/* real evidence from the QNX hardware rig: show it, and drive Company B's car with its slowest brake time */
$('#evfile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  let ev; try { ev = JSON.parse(await f.text()); } catch { $('#t-evidence').innerHTML = `<div class="empty" style="color:var(--ember)">That file isn't valid JSON.</div>${LOAD_BTN}`; return; }
  loadEvidence(ev, 'file');
});
async function loadEvidence(ev, kind) {
  const tasks = Array.isArray(ev.tasks) ? ev.tasks.filter((t) => t.latency_us && t.deadline_us) : [];
  if (!tasks.length) { $('#t-evidence').innerHTML = `<div class="empty" style="color:var(--ember)">No tasks with latency_us and deadline_us found. Expected the PULSE evidence schema 1.0.</div>${LOAD_BTN}`; return; }
  const brake = tasks.find((t) => /brake/i.test(t.task_id)) || tasks[0];
  const rules = ringFromEvidence(ev);
  const rows = tasks.map((t) => { const ok = (t.deadline_misses || 0) === 0 && t.latency_us.max <= t.deadline_us; const rule = REQS.find((r) => r.id === rules.find((x) => x.task === t.task_id)?.id);
    return `<div class="row"><span>${String(t.task_id).replace(/</g, '&lt;')}<small>${rule ? rule.short + ' · ' + rule.owner : ''}</small></span><span class="mono">p99 ${(t.latency_us.p99 / 1000).toFixed(1)} · max ${(t.latency_us.max / 1000).toFixed(1)} / ${(t.deadline_us / 1000).toFixed(1)} ms</span><b style="color:${ok ? 'var(--teal)' : 'var(--ember)'}">${ok ? '✓' : '✕ ' + (t.deadline_misses || 0)}</b></div>`; }).join('');
  const esc = (x) => String(x ?? '—').replace(/</g, '&lt;');
  $('#t-evidence').innerHTML = `<div class="ev"><div class="story-line"><span class="k">${kind === 'sample' ? 'SAMPLE RUN' : ev.origin === 'synthetic' ? 'SYNTHETIC' : 'REAL RUN'}</span><b>${esc(ev.run_id)} · ${esc(ev.target)} · QNX ${esc(ev.qnx_version)}</b></div>
    <div class="ac">build ${esc(ev.build_id)} · ${esc(ev.duration_s)} s · load: ${(ev.faults_injected || []).map(esc).join(', ') || 'none'}</div><div class="evrows">${rows}</div>
    <div class="ac">Company B's car now brakes with <b>${esc(brake.task_id)}</b>'s slowest real time, scaled to this street's ${DEADLINE} ms deadline.</div>${LOAD_BTN}</div>`;
  tab('evidence');
  if (ui.busy) return;
  const lat = Math.min(110, (brake.latency_us.max / brake.deadline_us) * DEADLINE);
  ui.busy = true; await driveSides({ R: lat }, { R: `${kind === 'sample' ? 'sample' : 'QNX'} run ${ev.run_id || ''}` }, brake.samples || 0); ui.busy = false;
}

/* ------------------------------------------------------------------ world HUDs */
function setReadout(s, mode, x = {}) {
  const el = $('#ro' + s); el.className = 'readout';
  if (!mode) return;
  el.classList.add('on');
  if (mode === 'deciding') {
    const pct = Math.min(1, x.ms / DEADLINE) * 100; const over = x.ms > DEADLINE;
    el.innerHTML = `<div class="lbl">${over ? 'still deciding — past the deadline' : 'car computer deciding'}</div><div class="rv" style="color:${over ? 'var(--ember)' : 'var(--ink)'}">${f1(x.ms)} <small>/ ${DEADLINE} ms</small></div><div class="bar"><i style="width:${pct}%;background:${over ? 'var(--ember)' : 'var(--teal)'}"></i><u></u></div>`;
  } else if (mode === 'brake') {
    el.innerHTML = `<div class="lbl">brake command sent at ${f1(x.lat)} ms</div><div class="rv">Braking…</div>`;
  } else if (mode === 'stop') {
    const ok = x.gap >= 0; el.classList.add(ok ? 'pass' : 'fail');
    const runs = x.runs ? `worst of ${x.runs.toLocaleString()} drives` : 'slowest real run';
    el.innerHTML = `<div class="lbl">${ok ? 'stopped in time' : 'stopped too late'}</div><div class="rv">${cm(x.gap)} cm ${ok ? 'before' : 'past'} the line</div><div class="sub">brake at ${f1(x.lat)} ms · ${runs}${x.note ? ' · ' + x.note : ''}</div>`;
  }
}
for (const s of SIDES) {
  W[s].on('deciding', (ms) => { const d = ui.drive[s]; if (!d) return; ui.reveal[s] = Math.min(1, ms / d.lat); setReadout(s, 'deciding', { ms }); });
  W[s].on('phase', (ph) => { const d = ui.drive[s]; if (!d) return;
    if (ph === 'decide') ui.reveal[s] = 0;
    if (ph === 'brake') { ui.reveal[s] = 1; setReadout(s, 'brake', d); }
    if (ph === 'stop') { setReadout(s, 'stop', d); if (d.gap < 0) { const w = $('#w' + s); w.classList.remove('flash'); void w.offsetWidth; w.classList.add('flash'); } } });
}
function chipEl(id, cls, text) { const e = $(id); e.className = 'chip ' + (cls || ''); e.textContent = text; }
async function ciCount() { for (let k = 0; k <= CI_RUNS; k += 10) { for (const s of SIDES) chipEl('#ci' + s, 'run', `CI ${k}/${CI_RUNS}…`); await sleep(18); } }
function ciResult(h) {
  for (const s of SIDES) {
    const x = h[s];
    if (x.rolled) chipEl('#ci' + s, 'fail', `CI ✕ ${x.ci.misses}/${CI_RUNS} missed → rolled back`);
    else chipEl('#ci' + s, 'pass', s === 'R' ? `CI ✓ ${CI_RUNS}/${CI_RUNS} · PULSE ${h.fixed ? 'fix applied' : h.pulse.v === 'pass' ? '✓' : 'ignored'}` : `CI ✓ ${CI_RUNS}/${CI_RUNS} passed`);
    chipEl('#fd' + s, 'run', `Field: ${FIELD_RUNS.toLocaleString()} drives…`);
  }
}
function scores() {
  for (const s of SIDES) { $('#val' + s).textContent = ui.st.score[s].value; $('#fail' + s).textContent = ui.st.score[s].fails; }
  $('#failL').classList.toggle('bad', ui.st.score.L.fails > 0);
}
function ghosts() {
  for (const s of SIDES) W[s].setGhosts(ui.hist.map((h) => ({ gap: h[s].gap, v: h[s].gap < 0 ? 'fail' : h[s].gap < 0.15 ? 'risk' : 'pass', label: 'S' + (h.i + 1), i: h.i })));
}

async function driveSides(lats, notes = {}, runs = FIELD_RUNS) {
  const ss = SIDES.filter((s) => lats[s] != null);
  for (const s of ss) { ui.drive[s] = { lat: lats[s], gap: stopGap(lats[s]), note: notes[s], runs }; ui.reveal[s] = 0; setReadout(s, null); }
  await Promise.all(ss.map((s) => W[s].drive(lats[s])));
}

async function ship(id, useFix, pre) {
  if (ui.busy) return; ui.busy = true; renderBoard();
  $$('#t-check .act').forEach((b) => (b.disabled = true));
  term([['c', `> git merge ${card(id).key}  # both companies`]]);
  const [h] = await Promise.all([pre || engine.call('ship', id, useFix), ciCount()]);
  ui.hist.push(h); ui.st = h.state; ciResult(h);
  ui.chip = { ...h.trace }; if (h.L.gap < 0 && !ui.tour) ui.chipSide = 'L'; syncSeg(); $('#chip-empty').style.display = 'none';
  term([['o', `  A: CI ${h.L.rolled ? 'failed, rolled back' : 'passed'} · B: ${h.R.rolled ? 'CI failed, rolled back' : 'merged' + (h.fixed ? ' with PULSE fix' : '')}`], ['c', `> fleet.drive --runs ${FIELD_RUNS}   # show the worst stop`]]);
  await driveSides({ L: h.L.lat, R: h.R.lat });
  for (const s of SIDES) { const f = h[s].field; chipEl('#fd' + s, f.misses ? 'fail' : 'pass', f.misses ? `Field ✕ ${f.misses}/${FIELD_RUNS.toLocaleString()} late` : `Field ✓ 0/${FIELD_RUNS.toLocaleString()} late`); }
  scores(); ghosts(); renderBeads(); renderEvidence(h);
  $('#t-check').insertAdjacentHTML('beforeend', `<div class="ac" style="color:var(--teal)">Shipped. Evidence attached to ${h.card.key}.</div>`);
  term([[h.L.field.misses ? 'e' : 'o', `  A: ${h.L.field.misses} of ${FIELD_RUNS} drives braked late`], ['g', `  B: ${h.R.field.misses} of ${FIELD_RUNS} drives braked late`]]);
  ui.sel = null; ui.busy = false; renderBoard();
  if (done() && !ui.tour) setTimeout(showEnd, 2200);
  return h;
}

/* ------------------------------------------------------------------ chip view */
function syncSeg() { $$('#chip-side button').forEach((b) => b.classList.toggle('on', b.dataset.s === ui.chipSide)); }
$$('#chip-side button').forEach((b) => b.addEventListener('click', () => { ui.chipSide = b.dataset.s; syncSeg(); }));
const chipMax = (on) => { document.body.classList.toggle('chipmax', on ?? !document.body.classList.contains('chipmax')); placeCap(); };
$('#chip-max').addEventListener('click', () => chipMax());
$('#btn-chip').addEventListener('click', () => chipMax());
const VIEW_T = { timeline: ['Inside the chip', 'one camera frame on the QNX scheduler'], runs: ['Averages lie', '200 CI runs vs PULSE\'s tail fit vs 3,000 drives'], trend: ['The trend', 'six sprints, both companies'] };
function setView(v) { ui.chipView = v; $$('#chip-view button').forEach((b) => b.classList.toggle('on', b.dataset.v === v)); $('#chip-h').innerHTML = `${VIEW_T[v][0]} <small>${VIEW_T[v][1]}</small>`; $('#chip-side').style.visibility = v === 'trend' ? 'hidden' : ''; }
$$('#chip-view button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.v)));
function drawChip() {
  const cv = $('#tl'), big = document.body.classList.contains('chipmax'), s = ui.chipSide, last = ui.hist[ui.hist.length - 1];
  if (ui.chipView === 'runs') drawDust(cv, last && { ci: last[s].ci, field: last[s].field, label: `${s === 'L' ? 'Company A' : 'Company B'}, sprint ${last.i + 1}` }, { big });
  else if (ui.chipView === 'trend') drawTrend(cv, ui.hist, { big });
  else drawTimeline(cv, ui.chip[s], { reveal: ui.reveal[s], big });
}
(function loop() { drawChip(); requestAnimationFrame(loop); })();
setInterval(() => { if (document.hidden) drawChip(); }, 200);

/* ------------------------------------------------------------------ stress tests */
const LOAD_TXT = {
  hog: 'Burns every spare cycle at priority 5. QNX runs higher priorities first, so the brake chain should not notice.',
  rogue: 'A bug: a thread at priority 58, above the whole brake chain, that runs 22 ms. Nothing can hide this one.',
  burst: 'Short 4 ms bursts at priority 52, above perception. PULSE runs this on every build.',
};
$('#loads').innerHTML = Object.entries(LOADS).map(([k, l]) => `<button class="load" data-k="${k}"><b>${l.name}</b><code>${l.cmd}</code><p>${LOAD_TXT[k]}</p></button>`).join('');
$$('.load').forEach((b) => b.addEventListener('click', () => !ui.tour && stress(b.dataset.k)));
async function stress(k, pre) {
  if (ui.busy) return; ui.busy = true;
  $$('.load').forEach((b) => b.classList.toggle('on', b.dataset.k === k));
  $('#stress-out').innerHTML = '<span class="spin" style="display:inline-block"></span> running 1,000 frames on both current builds…';
  const out = await (pre || engine.call('stress', k)); const res = out.res;
  $('#stress-out').innerHTML = `<b style="color:var(--ink)">${LOADS[k].cmd}</b><div class="cmp">${SIDES.map((s) => `<div><span>${s === 'L' ? 'Company A' : 'Company B'}</span><b style="color:${res[s].misses ? 'var(--ember)' : 'var(--teal)'}">${res[s].misses} / 1,000 late</b><span>worst ${f1(res[s].worst)} ms</span></div>`).join('')}</div>
    <p>${res.R.misses ? 'Even PULSE’s build misses here. That is the point of stress testing: PULSE finds this in the lab, before a car ever drives it.' : res.L.misses ? 'Company B’s build holds. Company A’s does not.' : 'Both builds hold. QNX priorities keep low-priority load away from the brakes.'}</p>`;
  ui.chip = { ...out.trace }; $('#chip-empty').style.display = 'none';
  for (const s of SIDES) chipEl('#fd' + s, res[s].misses ? 'fail' : 'pass', `qnx-load ${k}: ${res[s].misses}/1,000 late`);
  await sleep(ui.tour ? 2100 : 1100); closeOverlays();
  await driveSides({ L: Math.min(110, res.L.worst), R: Math.min(110, res.R.worst) }, { L: `qnx-load ${k}`, R: `qnx-load ${k}` }, 1000);
  ui.busy = false; return out;
}

/* ------------------------------------------------------------------ overlays */
const overlay = (id, on) => $(id).classList.toggle('on', on);
function closeOverlays() { $$('.drawer').forEach((d) => d.classList.remove('on')); }
$('#btn-sources').addEventListener('click', () => overlay('#sources', true));
$('#btn-stress').addEventListener('click', () => overlay('#stress', true));
$$('[data-close]').forEach((b) => b.addEventListener('click', closeOverlays));
$$('.drawer').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) closeOverlays(); }));

function showEnd() {
  const L = ui.st.score.L, R = ui.st.score.R;
  $('#end-grid').innerHTML = `
    <div class="eg"><h4>Company A · CI only</h4>
      <div class="row"><span>Value live</span><b>${L.value} pts</b></div><div class="row"><span>Features live</span><b>${ui.st.left.length} / ${SPRINTS}</b></div>
      <div class="row"><span>Rollbacks</span><b>${L.rollbacks}</b></div><div class="row"><span>Late stops in the field</span><b class="${L.fails ? 'bad' : 'good'}">${L.fails}</b></div></div>
    <div class="eg r"><h4>Company B · PULSE</h4>
      <div class="row"><span>Value live</span><b>${R.value} pts</b></div><div class="row"><span>Features live</span><b>${ui.st.right.length} / ${SPRINTS}</b></div>
      <div class="row"><span>Risks caught before merge</span><b>${R.catches}</b></div><div class="row"><span>Late stops in the field</span><b class="${R.fails ? 'bad' : 'good'}">${R.fails}</b></div></div>`;
  const dv = R.value - L.value;
  $('#end-p').innerHTML = `Out of ${L.runs.toLocaleString()} simulated field drives each, Company A's car braked late <b style="color:var(--ember)">${L.fails}</b> times. Company B's braked late <b style="color:var(--teal)">${R.fails}</b> times, and shipped ${dv >= 0 ? dv + ' more' : -dv + ' fewer'} points of features${R.fixDays ? `, for ${R.fixDays} extra days of fixes` : ''}.`;
  overlay('#end', true);
}
$('#again').addEventListener('click', () => { overlay('#end', false); restart(); });
$('#end-chip').addEventListener('click', () => {
  overlay('#end', false); if (!ui.hist.length) return;
  const worst = ui.hist.reduce((a, h) => (h.L.lat > a.L.lat ? h : a), ui.hist[0]);
  ui.chip = { ...worst.trace }; ui.chipSide = 'L'; ui.reveal.L = ui.reveal.R = 1; syncSeg(); chipMax(true);
});

async function restart() {
  ui.st = await engine.call('reset'); ui.hist = []; ui.sel = null; ui.busy = false; ui.chip = { L: null, R: null }; $('#chip-empty').style.display = '';
  for (const s of SIDES) { W[s].idle(); W[s].setGhosts([]); setReadout(s, null); chipEl('#ci' + s, '', 'CI —'); chipEl('#fd' + s, '', 'Field —'); }
  $('#t-check').innerHTML = '<div class="empty">Pick a story card. PULSE tests it before it merges.</div>';
  $('#t-rovo').innerHTML = '<div class="empty">Rovo explains PULSE\'s findings in plain words.</div>';
  $('#t-evidence').innerHTML = `<div class="empty">Ship a build to get its evidence file.</div>${LOAD_BTN}`; $('#term').innerHTML = '';
  scores(); renderBeads(); renderBoard();
}

/* ------------------------------------------------------------------ guided tour: 2 minutes, hands-free */
let tourRun = 0, spotSel = null, tourT0 = 0;
class Abort extends Error {}
function spot(sel) {
  spotSel = sel; const el = $('#spot');
  if (!sel) { el.classList.remove('on'); placeCap(); return; }
  const r = $(sel).getBoundingClientRect(); const p = 5;
  Object.assign(el.style, { left: r.left - p + 'px', top: r.top - p + 'px', width: r.width + 2 * p + 'px', height: r.height + 2 * p + 'px' });
  el.classList.add('on'); placeCap();
}
function placeCap() {
  const c = $('#caption'); c.style.top = c.style.bottom = '';
  if (document.body.classList.contains('chipmax')) { c.style.top = 'auto'; c.style.bottom = '26px'; return; }
  const r = spotSel && $(spotSel).getBoundingClientRect();
  if (r && r.top > innerHeight * 0.45) { c.style.top = 'auto'; c.style.bottom = innerHeight - r.top + 16 + 'px'; }
  else c.style.top = `calc(var(--top) + ${r && r.top < innerHeight * 0.2 && r.height < innerHeight * 0.5 ? r.bottom - 40 : 14}px)`;
}
addEventListener('resize', () => { if (spotSel) spot(spotSel); });
function cap(beat, html) { $('#cap-beat').textContent = beat || ''; $('#cap-text').innerHTML = html || ''; $('#caption').classList.toggle('on', !!html); placeCap(); }

async function tour() {
  const id = ++tourRun; const live = () => { if (id !== tourRun) throw new Abort(); };
  const W8 = async (ms) => { await sleep(ms); live(); };
  ui.tour = true; document.body.classList.add('tour'); $('#btn-story').classList.add('on');
  overlay('#title', false); overlay('#end', false); closeOverlays(); chipMax(false); spot(null); setView('timeline');
  SIDES.forEach((s) => W[s].setPace(true));
  await restart(); live();
  // queue every sprint's simulation in the worker right away; the tour plays them back as they finish
  const pre = {}; for (const pick of STORY_PICKS) pre[pick] = engine.call('tourStep', pick);
  const preStress = engine.call('stress', 'burst');
  tourT0 = performance.now();
  try {
    W.L.aerial(true); W.R.aerial(true);
    cap('PULSE · PARALLEL', 'Two companies build the same self-driving car. <b>Same team. Same code.</b>'); await W8(3200);
    W.L.aerial(false); W.R.aerial(false);
    spot('#wL'); cap('COMPANY A', 'Company A tests every build with CI: <i>200 runs, pass or fail.</i>'); await W8(2800);
    spot('#wR'); cap('COMPANY B', 'Company B also runs <b>PULSE</b>: 1,000 runs, stress tests, drift checks and the kernel trace.'); await W8(3300);
    spot('#pipe'); cap('LIVE PIPELINE', 'Every run on the QNX target becomes an <b>evidence file</b>. The PULSE collector checks it and files the verdict in <b>Jira</b>.'); await W8(3200);
    spot('#p-chip'); cap('INSIDE THE CHIP', 'In each car, a QNX-style scheduler runs live in your browser. It decides when the brake fires. <b>Nothing is scripted.</b>'); await W8(3900);
    spot('#worlds'); cap('THE TEST', 'A pedestrian steps out at 60 km/h. The brake must fire within <b>50 ms</b>. Every 1 ms late = <i>1.7 cm further</i>.'); await W8(3600);

    const step = async (pick, beat, lines) => {
      const P = pre[pick].then((x) => x.p), H = pre[pick].then((x) => x.h);
      spot('#p-board'); cap(beat, lines.pick); await select(pick, P); live(); const x = await pre[pick]; live();
      await W8(lines.pickMs || 2300);
      if (lines.check) { spot('#p-pulse'); cap(beat, lines.check(x)); await W8(lines.checkMs || 2800); }
      if (lines.rovo) { tab('rovo'); spot('#p-pulse'); cap(beat, lines.rovo); if (lines.ask) setTimeout(() => ask(lines.ask), 700); await W8(lines.rovoMs || 3200); }
      if (lines.links) { spot('#t-check .links'); cap(beat, lines.links); await W8(3000); }
      if (lines.mcp) { tab('mcp'); spot('#p-pulse'); cap(beat, lines.mcp); await W8(2800); }
      tab('check'); spot(null);
      cap(beat, x.fix ? `Company B ships with PULSE's fix: <b>${x.p.card.fix.title}</b>. Company A ships it as is.` : 'Both companies ship it. Watch both cars.');
      const h = await ship(pick, x.fix, H); live();
      cap(beat, lines.after(h)); await W8(lines.afterMs || 2400);
      return h;
    };
    const res = (h) => `A stops <b>${cm(h.L.gap)} cm</b> before the line. B stops <b>${cm(h.R.gap)} cm</b> before it.`;
    await step('lane', '[01] SPRINT 1', { pick: 'Each sprint, both companies ship the same Jira story. Sprint 1: <b>Lane detection v2</b>.',
      check: () => 'Before merging, PULSE tests it: <b>on track</b>. The slowest of 1,000 runs is far under 50 ms.', after: res });
    await step('maps', '[02] SPRINT 2', { pick: 'Live maps: 38 ms of heavy work. But at <b>priority 10</b>, QNX keeps it away from the brakes.', pickMs: 3000, after: res, afterMs: 1500 });
    await step('night', '[03] SPRINT 3', { pick: 'Sprint 3: <b>Pedestrian night mode</b>. CI will pass it.',
      check: (x) => `PULSE says <i>at risk</i>: the slowest run is ${f1(x.p.chk.normal.worst)} ms, too close to 50.`,
      rovo: 'Ask Rovo <b>“Can we ship this?”</b> It answers from the evidence: not as is. Take the fix PULSE has already re-tested.', ask: 'ship', rovoMs: 4200, after: (h) => `Both stop in time, but A has only <i>${cm(h.L.gap)} cm</i> to spare. B has <b>${cm(h.R.gap)} cm</b>.` });
    await step('logger', '[04] SPRINT 4', { pick: 'Sprint 4: a <b>debug logger</b> at priority 48. CI: <i>200 of 200 passed.</i>',
      mcp: 'PULSE sees the 99th percentile jump in one sprint. Every check is an <b>MCP call</b>, so agents and CI can run PULSE too.',
      after: (h) => `CI said green. On the road, A's car is <u>late ${h.L.field.misses} times in ${FIELD_RUNS.toLocaleString()} drives</u>. Worst stop: ${cm(h.L.gap)} cm past the line.`, afterMs: 2800 });
    ui.chipSide = 'L'; syncSeg(); ui.reveal.L = ui.reveal.R = 1; chipMax(true);
    cap('INSIDE THE CHIP', 'Company A\'s worst frame. The logger (purple) keeps cutting in front of perception. The brake fires <u>after the red line</u>.'); await W8(4400);
    ui.chipSide = 'R'; syncSeg();
    cap('INSIDE THE CHIP', 'Company B, same moment: the logger runs at priority 12, after the brake chain. <b>Brake on time.</b>'); await W8(3200);
    { const h4 = ui.hist[3]; ui.chipSide = 'L'; syncSeg(); setView('runs');
      cap('AVERAGES LIE', `Company A's 200 CI runs: <b>${h4.L.ci.misses} missed</b>, so CI said pass. A tail fit on those same 200 runs says misses <i>will</i> happen (≈${f1(h4.L.ci.tail.perThousand)} per 1,000). The fleet: <u>${h4.L.field.misses} late in ${FIELD_RUNS.toLocaleString()}</u>.`); await W8(5600); }
    setView('timeline'); chipMax(false);
    await step('telemetry', '[05] SPRINT 5', { pick: 'Sprint 5: cloud telemetry brings a custom “fast” lock.',
      check: () => 'PULSE reads the kernel trace: <i>priority inversion</i>, the bug that froze NASA\'s Mars Pathfinder.', checkMs: 3000,
      links: `PULSE files it on <b>PULSE-35</b>, linked to the rule's owner (${OWNER}), its Confluence spec and the evidence: Atlassian's <b>Teamwork Graph</b>.`,
      after: (h) => h.L.rolled ? `A's CI catches this one and rolls back. But its logger is still on the road: <u>${h.L.field.misses} late stops</u>.` : res(h), afterMs: 2600 });
    await step('cyclist', '[06] SPRINT 6', { pick: 'Sprint 6: <b>cyclist detection</b>. Perception is out of room. PULSE suggests every 2nd frame.', pickMs: 2800,
      after: (h) => h.L.rolled ? `A's CI fails ${h.L.ci.misses} of 200 and rolls back. B ships it, safely.` : res(h) });
    { const al = cusum(ui.hist.map((x) => x.L.field.p99)).alarmAt; setView('trend'); chipMax(true);
      cap('THE TREND', `Six sprints at a glance. Company A's slowest runs crept up every sprint. A drift alarm (CUSUM) on A's <i>own</i> numbers would have fired at <i>sprint ${al != null ? al + 1 : 3}</i>, before its first late stop. Nobody was watching.`); await W8(5200);
      setView('timeline'); chipMax(false); }
    tab('evidence'); spot('#p-pulse'); cap('EVIDENCE', 'Every build leaves an <b>evidence file</b> on its Jira story. Real runs from QNX hardware load right here.'); await W8(3000);
    spot(null); overlay('#stress', true); cap('BREAK IT', 'Finally, qnx-load fires <i>bursts of load</i> at both cars.');
    const out = await stress('burst', preStress); live();
    cap('BREAK IT', `Company A's build breaks: <u>${out.res.L.misses} of 1,000 late</u>. Company B's holds: <b>${out.res.R.misses} late</b>.`); await W8(2000);
    overlay('#rules', true); cap('EVERY RULE', 'Brakes are one rule. PULSE watches them all: airbag, robot arm, pacemaker, factory guard, even Mars Pathfinder. The noisy airbag never trips a <b>false alarm</b>.'); await W8(5200);
    closeOverlays();
    cap('', ''); showEnd(); await W8(3600);
    cap('', '<b>Build with context. Ship with confidence.</b>'); await W8(2800);
    cap('', '');
  } catch (e) { if (!(e instanceof Abort)) console.error(e); }
  if (id === tourRun) stopTour(false);
}
function stopTour(abort = true) {
  if (abort) tourRun++;
  ui.tour = false; ui.busy = false; document.body.classList.remove('tour'); $('#btn-story').classList.remove('on'); cap('', ''); spot(null); chipMax(false); setView('timeline'); closeOverlays();
  SIDES.forEach((s) => W[s].setPace(false));
}
setInterval(() => {
  const t = ui.tour ? (performance.now() - tourT0) / 1000 : 0; $('#tourbar').style.width = ui.tour ? Math.min(100, (t / TOUR_LEN) * 100) + '%' : '0';
  const mm = (x) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
  $('#btn-story').innerHTML = ui.tour ? `<span class="sq"></span>Exit tour ${mm(t)} / ${mm(TOUR_LEN)}` : `<span class="rec"></span>Take the tour · ${mm(TOUR_LEN)}`;
}, 250);
$('#btn-story').addEventListener('click', () => (ui.tour ? stopTour() : tour()));
$('#go-story').addEventListener('click', tour);
$('#go-play').addEventListener('click', () => { overlay('#title', false); W.L.aerial(false); W.R.aerial(false); });

addEventListener('keydown', (e) => {
  if (e.target.closest('input,textarea')) return;
  if (e.key === 'Escape') { if (ui.tour) stopTour(); else if (document.body.classList.contains('chipmax')) chipMax(false); else closeOverlays(); }
  if ((e.key === 'c' || e.key === 'C') && !ui.tour) chipMax();
  if (e.key === 't' || e.key === 'T') ui.tour ? stopTour() : tour();
});

/* ------------------------------------------------------------------ every rule (six machines, Heartwood's model) */
function ruleStory(r, W0, W1) {
  if (r.pattern === 'noisy') return 'Noisy but always safe. PULSE never flags it: <b>no false alarms</b>.';
  if (r.pattern === 'improve') return 'Faster every build. Nothing to flag.';
  if (r.pattern === 'stable') return 'Steady and safe. Nothing to flag.';
  if (r.pattern === 'pathfinder') return 'Build 3: priority inheritance was off, and the bus task <u>missed its cycle</u>. Turning it back on (QNX\'s default) fixed it from build 4.';
  if (r.pattern === 'step') return `Build 11 gave a logging task too high a priority. PULSE flagged it at build <i>${W1.firstFlag + 1}</i>, the build it appeared${W0.firstFail != null ? `; CI alone saw a miss at build <u>${W0.firstFail + 1}</u>` : ''}.`;
  return `${W0.firstFail != null ? `Without PULSE: first missed deadline at build <u>${W0.firstFail + 1}</u>. ` : ''}${W1.firstFlag != null ? `With PULSE: flagged at build <i>${W1.firstFlag + 1}</i>, fixed the next build.` : ''}`;
}
function renderRules() {
  const dots = (H, mode) => H.builds.map((b) => { const v = mode === 'without' ? (b.misses ? 'fail' : 'pass') : b.verdict; return `<b class="b-${v}" title="build ${b.b + 1}: ${f1(b.worst)} ms"></b>`; }).join('');
  $('#rules-list').innerHTML = REQS.map((r) => {
    const W0 = ruleHistory(r, 'without'), W1 = ruleHistory(r, 'with');
    const story = ruleStory(r, W0, W1);
    return `<div class="rule"><div class="r-h"><b>${r.short}</b><span>${r.machine}</span><em>${f1(r.limit)} ms</em></div>
      <p class="r-rule">${r.rule}</p><p class="r-why">${r.why}</p>
      <div class="r-row"><span>CI only</span><i>${dots(W0, 'without')}</i></div><div class="r-row"><span>PULSE</span><i>${dots(W1, 'with')}</i></div>
      <p class="r-story">${story}</p><div class="r-meta">${r.id} · owner ${r.owner} · ${r.issue} · 1 ms = ${r.physical.per} ${r.physical.unit} ${r.physical.label}</div></div>`;
  }).join('');
}
renderRules();
$('#btn-rules').addEventListener('click', () => overlay('#rules', true));

/* ------------------------------------------------------------------ live pipeline strip */
let pipeN = 48213, pipeI = 0, evN = 1;
engine.call('baseline').then((x) => (ui.base = x));
setInterval(() => {
  const last = ui.hist[ui.hist.length - 1]; const lat = last ? last.R.field.lat : ui.base; if (!lat) return;
  const x = lat[pipeI++ % lat.length]; pipeN += 1 + (pipeI % 3);
  const v = x > DEADLINE ? 'fail' : x >= 0.8 * DEADLINE ? 'risk' : 'pass'; const pv = ui.sel && ui.lastP ? ui.lastP.chk.v : last ? (last.R.field.misses ? 'fail' : 'pass') : 'pass';
  $('#pp-qnx').innerHTML = `run ${pipeN.toLocaleString()} · <b class="${v}">${f1(x)} ms</b>`;
  if (pipeI % 6 === 0) $('#pp-ev').textContent = `run-${String(evN++ % 10000).padStart(4, '0')}.json`;
  $('#pp-col').innerHTML = `<b class="${pv}">${VLABEL[pv].toLowerCase()}</b>`;
  $('#pp-jira').textContent = `${ui.lastP ? ui.lastP.card.key : 'PULSE-31'} → ${OWNER}`;
}, 450);

/* ------------------------------------------------------------------ boot */
renderBeads(); renderBoard(); scores();
$('#t-evidence').innerHTML = `<div class="empty">Ship a build to get its evidence file.</div>${LOAD_BTN}`;
W.L.aerial(true); W.R.aerial(true);
if (location.hash === '#tour' || location.hash === '#story') tour();
else if (location.hash === '#play') { overlay('#title', false); W.L.aerial(false); W.R.aerial(false); }
window.__pp = { W, ui, tour, ship, select, engine };
