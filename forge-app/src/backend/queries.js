// Read-side queries behind the resolvers in contracts/resolvers.md. Pure functions over
// { runRecords, runs, requirements } (store.loadAll), so the Rovo actions and MCP tools in
// Phase 3 can reuse them unchanged.

import { buildHistory, buildOrder, currentStatus, runVerdict } from './verdict.js';

export class QueryError extends Error {
  constructor(code, detail) {
    super(detail ?? code);
    this.code = code;
    this.detail = detail;
  }
}

const STATUSES = ['pass', 'at_risk', 'fail', 'no_data'];
const PROJECT_KEY = /^[A-Z][A-Z0-9_]+$/;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-[1-9][0-9]*$/;
const REQ_ID = /^REQ-[A-Z0-9]+(-[A-Z0-9]+)*$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const compareBytes = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** Newest first: started_at descending, then run_id descending. */
const newestFirst = (a, b) => Date.parse(b.started_at) - Date.parse(a.started_at) || compareBytes(b.run_id, a.run_id);
const emptyCounts = () => ({ pass: 0, at_risk: 0, fail: 0, no_data: 0 });

function intArg(value, name, { dflt, min, max }) {
  if (value === undefined || value === null) return dflt;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new QueryError('bad_request', `${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}
function idArg(value, name, pattern) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new QueryError('bad_request', `${name} is missing or malformed`);
  return value;
}

/** The task's numbers in one run plus that run's verdict for the requirement. */
function measurement(requirement, run) {
  const task = run.tasks.find((t) => t.task_id === requirement.task_id);
  const { status, reasons } = runVerdict(requirement, run);
  return {
    run_id: run.run_id,
    build_id: run.build_id,
    started_at: run.started_at,
    origin: run.origin,
    target: run.target,
    samples: task.samples,
    latency_us: task.latency_us,
    jitter_us: task.jitter_us,
    deadline_misses: task.deadline_misses,
    status,
    reasons,
    anomalies: run.anomalies.filter((a) => a.task_id === requirement.task_id),
  };
}

/** Requirement row shared by listRequirements and getRequirementStatus. */
function requirementRow(requirement, data, order) {
  const latestRun = data.runs.filter((r) => r.tasks.some((t) => t.task_id === requirement.task_id)).sort(newestFirst)[0];
  return {
    requirement,
    current: currentStatus(requirement, data.runs, order),
    latest: latestRun ? measurement(requirement, latestRun) : null,
  };
}

function findRequirement(data, payload) {
  const { req_id: reqId, jira_issue: issue } = payload ?? {};
  if ((reqId === undefined) === (issue === undefined)) {
    throw new QueryError('bad_request', 'give exactly one of req_id or jira_issue');
  }
  const requirement =
    reqId !== undefined
      ? data.requirements.find((r) => r.req_id === idArg(reqId, 'req_id', REQ_ID))
      : data.requirements.find((r) => r.jira_issue === idArg(issue, 'jira_issue', ISSUE_KEY));
  if (!requirement) throw new QueryError('not_found', `no requirement for ${reqId ?? issue}`);
  return requirement;
}

// --- resolvers --------------------------------------------------------------------------------

export function listRequirements(data, payload = {}) {
  const project = payload.project === undefined ? undefined : idArg(payload.project, 'project', PROJECT_KEY);
  const status = payload.status;
  if (status !== undefined && !STATUSES.includes(status)) {
    throw new QueryError('bad_request', `status must be one of ${STATUSES.join(', ')}`);
  }
  const order = buildOrder(data.runs);
  const rows = data.requirements
    .filter((r) => project === undefined || (r.jira_issue ?? '').startsWith(`${project}-`))
    .sort((a, b) => compareBytes(a.req_id, b.req_id))
    .map((r) => requirementRow(r, data, order))
    .filter((row) => status === undefined || row.current.status === status);
  return { requirements: rows };
}

export function getRequirementStatus(data, payload) {
  return requirementRow(findRequirement(data, payload), data, buildOrder(data.runs));
}

export function getRequirementHistory(data, payload) {
  const requirement = findRequirement(data, payload);
  const limit = intArg(payload.limit, 'limit', { dflt: 50, min: 1, max: 200 });
  const runs = data.runs
    .filter((r) => r.tasks.some((t) => t.task_id === requirement.task_id))
    .sort(newestFirst)
    .slice(0, limit)
    .reverse()
    .map((r) => measurement(requirement, r));
  return {
    req_id: requirement.req_id,
    max_latency_us: requirement.max_latency_us,
    max_deadline_misses: requirement.max_deadline_misses,
    runs,
    builds: buildHistory(requirement, data.runs).filter((b) => b.status !== 'no_data'),
  };
}

export function getRun(data, payload) {
  const runId = idArg(payload?.run_id, 'run_id', ID);
  const record = data.runRecords.find((r) => r.evidence.run_id === runId);
  if (!record) throw new QueryError('not_found', `no run ${runId}`);
  return {
    run: record.evidence,
    received_at: record.received_at,
    verdicts: [...data.requirements]
      .sort((a, b) => compareBytes(a.req_id, b.req_id))
      .map((r) => runVerdict(r, record.evidence)),
  };
}

export function listRuns(data, payload = {}) {
  const limit = intArg(payload.limit, 'limit', { dflt: 20, min: 1, max: 100 });
  const buildId = payload.build_id === undefined ? undefined : idArg(payload.build_id, 'build_id', ID);
  const received = new Map(data.runRecords.map((r) => [r.evidence.run_id, r.received_at]));
  const runs = data.runs
    .filter((r) => buildId === undefined || r.build_id === buildId)
    .sort(newestFirst)
    .slice(0, limit)
    .map((run) => {
      const counts = emptyCounts();
      for (const req of data.requirements) counts[runVerdict(req, run).status]++;
      return {
        run_id: run.run_id,
        build_id: run.build_id,
        started_at: run.started_at,
        received_at: received.get(run.run_id),
        origin: run.origin,
        target: run.target,
        qnx_version: run.qnx_version,
        duration_s: run.duration_s,
        faults_injected: run.faults_injected,
        anomaly_count: run.anomalies.length,
        counts,
      };
    });
  return { runs };
}

/** Per build: verdict counts and regressions. Used by listBuilds and getBuildChanges. */
function buildTable(data) {
  const order = buildOrder(data.runs);
  const histories = data.requirements.map((r) => ({ requirement: r, history: buildHistory(r, data.runs, order) }));
  return order.map((build, i) => ({
    ...build,
    previous_build_id: i > 0 ? order[i - 1].build_id : null,
    verdicts: histories.map(({ requirement, history }) => ({ requirement, ...history[i] })),
  }));
}

export function listBuilds(data, payload = {}) {
  const limit = intArg(payload.limit, 'limit', { dflt: 20, min: 1, max: 100 });
  const builds = buildTable(data)
    .reverse()
    .slice(0, limit)
    .map(({ build_id, build_time, run_ids, previous_build_id, verdicts }) => {
      const counts = emptyCounts();
      for (const v of verdicts) counts[v.status]++;
      return { build_id, build_time, run_ids, previous_build_id, counts, regressions: verdicts.filter((v) => v.regression).length };
    });
  return { builds };
}

export function getBuildChanges(data, payload) {
  const buildId = idArg(payload?.build_id, 'build_id', ID);
  const build = buildTable(data).find((b) => b.build_id === buildId);
  if (!build) throw new QueryError('not_found', `no build ${buildId}`);
  const changes = build.verdicts
    .filter((v) => v.status !== 'no_data' && v.status !== v.previous_status)
    .sort((a, b) => compareBytes(a.req_id, b.req_id))
    .map((v) => ({
      req_id: v.req_id,
      title: v.requirement.title,
      jira_issue: v.requirement.jira_issue,
      from: v.previous_status === null ? null : { status: v.previous_status, build_id: v.previous_build_id },
      to: { status: v.status, reasons: v.reasons },
      regression: v.regression,
    }));
  return { build_id: build.build_id, build_time: build.build_time, previous_build_id: build.previous_build_id, changes };
}

export const QUERIES = {
  listRequirements,
  getRequirementStatus,
  getRequirementHistory,
  getRun,
  listRuns,
  listBuilds,
  getBuildChanges,
};
