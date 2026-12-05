// Phase 1 implementation of PulseApi over the temporary demo dataset in
// src/mock/fixtures.json (built by scripts/make-fixtures.mjs). It only reads
// verdicts that the fixture script took from the backend engine; it never
// decides a status itself.

import fixtures from '../mock/fixtures.json';
import type {
  BuildChange,
  BuildRequirement,
  BuildSummary,
  CurrentStatus,
  HistoryPoint,
  PulseApi,
  RequirementRow,
  RequirementStatus,
  RunSummary,
  StatusCounts,
} from './pulseApi';
import type { Evidence, Requirement, Status, StatusResult, Verdict } from './types';

interface FixtureChange {
  req_id: string;
  from: Status;
  to: Status;
  compared_with: string;
  direction: 'worse' | 'better';
}

interface FixtureBuild {
  build_id: string;
  started_at: string;
  run_ids: string[];
  verdicts: Record<string, StatusResult>;
  counts: StatusCounts;
  changes: FixtureChange[];
}

interface Fixtures {
  requirements: Requirement[];
  runs: Evidence[];
  run_verdicts: Verdict[];
  builds: FixtureBuild[];
}

const data = fixtures as unknown as Fixtures;

/** Builds in contract build order: oldest first. */
const builds = data.builds;
const runsById = new Map(data.runs.map((r) => [r.run_id, r]));

function requirementOrThrow(reqId: string): Requirement {
  const req = data.requirements.find((r) => r.req_id === reqId);
  if (!req) throw new Error(`Unknown requirement ${reqId}`);
  return req;
}

function runsOfBuild(build: FixtureBuild): Evidence[] {
  return build.run_ids.map((id) => runsById.get(id)).filter((r): r is Evidence => Boolean(r));
}

function worstCase(build: FixtureBuild, taskId: string): number | null {
  const values = runsOfBuild(build)
    .map((run) => run.tasks.find((t) => t.task_id === taskId)?.latency_us?.max)
    .filter((v): v is number => typeof v === 'number');
  return values.length ? Math.max(...values) : null;
}

/** Contract section 6: latest build whose verdict is not no_data. */
function currentStatus(req: Requirement): { current: CurrentStatus; build: FixtureBuild | null } {
  for (let i = builds.length - 1; i >= 0; i--) {
    const verdict = builds[i].verdicts[req.req_id];
    if (verdict && verdict.status !== 'no_data') {
      return {
        current: { ...verdict, build_id: builds[i].build_id, worst_case_us: worstCase(builds[i], req.task_id) },
        build: builds[i],
      };
    }
  }
  return {
    current: { status: 'no_data', reasons: ['task_missing'], build_id: null, worst_case_us: null },
    build: null,
  };
}

function latestRunOf(build: FixtureBuild, taskId: string): RunSummary | null {
  const runs = runsOfBuild(build)
    .filter((run) => run.tasks.some((t) => t.task_id === taskId))
    .sort((a, b) => byTime(b, a));
  const run = runs[0];
  if (!run) return null;
  const task = run.tasks.find((t) => t.task_id === taskId)!;
  return {
    run_id: run.run_id,
    build_id: run.build_id,
    target: run.target,
    origin: run.origin,
    started_at: run.started_at,
    task,
  };
}

/** Oldest first. Compares instants, so timestamps with different offsets sort correctly. */
function byTime(a: { started_at: string }, b: { started_at: string }): number {
  return Date.parse(a.started_at) - Date.parse(b.started_at);
}

function delay<T>(value: T): Promise<T> {
  // A short wait so loading states can be seen in the preview.
  return new Promise((resolve) => setTimeout(() => resolve(value), 150));
}

export const mockApi: PulseApi = {
  async getRequirementStatus(reqId) {
    const requirement = requirementOrThrow(reqId);
    const { current, build } = currentStatus(requirement);
    const latest_run = build ? latestRunOf(build, requirement.task_id) : null;
    const run = latest_run ? runsById.get(latest_run.run_id) : undefined;
    const newest = builds[builds.length - 1];
    const result: RequirementStatus = {
      requirement,
      current,
      latest_run,
      anomalies: run ? run.anomalies.filter((a) => a.task_id === requirement.task_id) : [],
      latest_build: newest ? { build_id: newest.build_id, status: newest.verdicts[reqId]?.status ?? 'no_data' } : null,
    };
    return delay(result);
  },

  async getRequirementHistory(reqId, limit = 10) {
    const requirement = requirementOrThrow(reqId);
    const points: HistoryPoint[] = data.runs
      .filter((run) => run.tasks.some((t) => t.task_id === requirement.task_id))
      .sort(byTime)
      .map((run) => {
        const task = run.tasks.find((t) => t.task_id === requirement.task_id)!;
        const verdict = data.run_verdicts.find((v) => v.req_id === reqId && v.run_id === run.run_id);
        return {
          run_id: run.run_id,
          build_id: run.build_id,
          target: run.target,
          started_at: run.started_at,
          origin: run.origin,
          max_us: task.latency_us?.max ?? null,
          p99_us: task.latency_us?.p99 ?? null,
          status: verdict?.status ?? 'no_data',
        };
      });
    return delay(points.slice(-limit));
  },

  async listRequirements() {
    const rows: RequirementRow[] = data.requirements.map((requirement) => {
      const { current, build } = currentStatus(requirement);
      const origin = build ? (runsOfBuild(build)[0]?.origin ?? null) : null;
      return { requirement, current, origin };
    });
    return delay(rows);
  },

  async getRun(runId) {
    const run = runsById.get(runId);
    if (!run) throw new Error(`Unknown run ${runId}`);
    return delay(run);
  },

  async listRuns(limit) {
    const newestFirst = [...data.runs].sort((a, b) => byTime(b, a));
    return delay(newestFirst.slice(0, limit));
  },

  async findRequirementByIssue(issueKey) {
    return delay(data.requirements.find((r) => r.jira_issue === issueKey) ?? null);
  },

  async listBuilds(limit, offset = 0) {
    const newestFirst = [...builds].reverse();
    const page: BuildSummary[] = newestFirst.slice(offset, offset + limit).map((b) => ({
      build_id: b.build_id,
      started_at: b.started_at,
      counts: b.counts,
      worse: b.changes.filter((c) => c.direction === 'worse').length,
      better: b.changes.filter((c) => c.direction === 'better').length,
      origin: runsOfBuild(b)[0]?.origin ?? 'synthetic',
    }));
    return delay({ builds: page, total: builds.length });
  },

  async getBuildChanges(buildId) {
    const build = builds.find((b) => b.build_id === buildId);
    if (!build) throw new Error(`Unknown build ${buildId}`);
    const changes: BuildChange[] = build.changes
      .map((c) => {
        const req = requirementOrThrow(c.req_id);
        return { ...c, title: req.title, jira_issue: req.jira_issue };
      })
      .sort((a, b) => (a.direction === b.direction ? a.req_id.localeCompare(b.req_id) : a.direction === 'worse' ? -1 : 1));
    return delay(changes);
  },

  async listBuildRequirements(buildId) {
    const build = builds.find((b) => b.build_id === buildId);
    if (!build) throw new Error(`Unknown build ${buildId}`);
    const rows: BuildRequirement[] = data.requirements.map((req) => {
      const verdict = build.verdicts[req.req_id];
      return {
        req_id: req.req_id,
        title: req.title,
        jira_issue: req.jira_issue,
        owner_name: req.owner_name ?? null,
        status: verdict.status,
        reasons: verdict.reasons,
        worst_case_us: worstCase(build, req.task_id),
      };
    });
    return delay(rows);
  },
};
