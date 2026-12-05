// PULSE verdict engine. Implements contracts/verdict_rules.md section 3 exactly.
// Pure functions, no Forge imports, so the same code runs in Forge and in `node --test`.

export const SEVERITY = Object.freeze({ pass: 0, at_risk: 1, fail: 2 });

/**
 * Run verdict for one requirement against one (already validated) evidence record.
 * @returns {{req_id:string, run_id:string, build_id:string, status:string, reasons:string[]}}
 */
export function runVerdict(requirement, evidence) {
  const result = (status, reasons) => ({
    req_id: requirement.req_id,
    run_id: evidence.run_id,
    build_id: evidence.build_id,
    status,
    reasons,
  });

  const task = evidence.tasks.find((t) => t.task_id === requirement.task_id);
  if (!task) return result('no_data', ['task_missing']);

  const failReasons = [];
  if (task.samples === 0) failReasons.push('no_samples');
  if (task.samples > 0 && task.latency_us.max > requirement.max_latency_us) failReasons.push('latency_exceeded');
  if (task.deadline_misses > requirement.max_deadline_misses) failReasons.push('deadline_misses_exceeded');
  if (failReasons.length) return result('fail', failReasons);

  // Integer-only comparison, so JS and Python agree at every boundary.
  const riskReasons = [];
  if (task.latency_us.max * 100 >= requirement.max_latency_us * (100 - requirement.at_risk_margin_pct)) {
    riskReasons.push('near_limit');
  }
  if (evidence.anomalies.some((a) => a.task_id === requirement.task_id)) riskReasons.push('anomaly');
  if (riskReasons.length) return result('at_risk', riskReasons);

  return result('pass', []);
}

// ---------------------------------------------------------------------------------------------
// Builds (verdict_rules.md sections 5 and 6). `runs` are validated evidence records.

const REASON_ORDER = ['task_missing', 'no_samples', 'latency_exceeded', 'deadline_misses_exceeded', 'near_limit', 'anomaly'];
const byReasonOrder = (a, b) => REASON_ORDER.indexOf(a) - REASON_ORDER.indexOf(b);
const compareBytes = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // ids are ASCII, so this is byte order

/**
 * Builds in build order: earliest `started_at` of each build, ties broken by build_id.
 * @returns {{build_id:string, build_time:string, run_ids:string[]}[]} run_ids in started_at order
 */
export function buildOrder(runs) {
  const builds = new Map();
  for (const run of runs) {
    const b = builds.get(run.build_id) ?? { build_id: run.build_id, build_time: run.started_at, runs: [] };
    if (Date.parse(run.started_at) < Date.parse(b.build_time)) b.build_time = run.started_at;
    b.runs.push(run);
    builds.set(run.build_id, b);
  }
  return [...builds.values()]
    .sort((a, b) => Date.parse(a.build_time) - Date.parse(b.build_time) || compareBytes(a.build_id, b.build_id))
    .map(({ build_id, build_time, runs: rs }) => ({
      build_id,
      build_time,
      run_ids: rs
        .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at) || compareBytes(a.run_id, b.run_id))
        .map((r) => r.run_id),
    }));
}

/** Build verdict of one requirement over the runs of one build (section 5). */
export function buildVerdict(requirement, buildId, runs) {
  const verdicts = runs
    .filter((r) => r.build_id === buildId)
    .map((r) => runVerdict(requirement, r))
    .filter((v) => v.status !== 'no_data');
  const result = (status, reasons) => ({ req_id: requirement.req_id, build_id: buildId, status, reasons });
  if (verdicts.length === 0) return result('no_data', ['task_missing']);

  const worst = Math.max(...verdicts.map((v) => SEVERITY[v.status]));
  const status = Object.keys(SEVERITY).find((s) => SEVERITY[s] === worst);
  const reasons = new Set(verdicts.filter((v) => v.status === status).flatMap((v) => v.reasons));
  return result(status, [...reasons].sort(byReasonOrder));
}

/**
 * Build verdicts for one requirement across every build, in build order, each marked with the
 * previous build that had data (`previous_build_id`, `previous_status`) and `regression`.
 */
export function buildHistory(requirement, runs, order = buildOrder(runs)) {
  const out = [];
  let previous = null; // closest earlier build verdict that is not no_data
  for (const { build_id, build_time } of order) {
    const v = buildVerdict(requirement, build_id, runs);
    const hasData = v.status !== 'no_data';
    out.push({
      ...v,
      build_time,
      previous_build_id: previous?.build_id ?? null,
      previous_status: previous?.status ?? null,
      regression: hasData && previous !== null && SEVERITY[v.status] > SEVERITY[previous.status],
    });
    if (hasData) previous = v;
  }
  return out;
}

/** Current status (section 6): verdict of the latest build with data, else no_data. */
export function currentStatus(requirement, runs, order = buildOrder(runs)) {
  const history = buildHistory(requirement, runs, order);
  for (let i = history.length - 1; i >= 0; i--) {
    const { status, reasons, build_id } = history[i];
    if (status !== 'no_data') return { status, reasons, build_id };
  }
  return { status: 'no_data', reasons: ['task_missing'], build_id: null };
}
