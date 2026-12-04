// The one data interface the screens use. Phase 1: mockApi.ts. Phase 2: the same
// methods backed by Forge resolvers (invoke). Screens never know which one they get.
//
// The first five names come from PULSE_full_context.md section 7.5. The result
// shapes are a proposal until contracts/resolvers.md is written.

import type { Anomaly, Evidence, Requirement, Status, StatusResult, Task } from './types';

/** The requirement's status in its latest build with data (contract section 6). */
export interface CurrentStatus extends StatusResult {
  /** Build the status comes from; null when no build has data for this requirement. */
  build_id: string | null;
  /** Worst case latency across that build's runs; null when there is no measurement. */
  worst_case_us: number | null;
}

export interface RunSummary {
  run_id: string;
  build_id: string;
  target: string;
  origin: Evidence['origin'];
  started_at: string;
  task: Task;
}

export interface RequirementStatus {
  requirement: Requirement;
  current: CurrentStatus;
  /** Latest run that measured this task inside the current build. */
  latest_run: RunSummary | null;
  /** Anomalies for this task in latest_run. */
  anomalies: Anomaly[];
  /** The newest build overall, and this requirement's verdict in it. */
  latest_build: { build_id: string; status: Status } | null;
}

export interface HistoryPoint {
  run_id: string;
  build_id: string;
  target: string;
  started_at: string;
  origin: Evidence['origin'];
  max_us: number | null;
  p99_us: number | null;
  status: Status;
}

export interface RequirementRow {
  requirement: Requirement;
  current: CurrentStatus;
  origin: Evidence['origin'] | null;
}

export interface StatusCounts {
  pass: number;
  at_risk: number;
  fail: number;
  no_data: number;
}

export interface BuildSummary {
  build_id: string;
  started_at: string;
  counts: StatusCounts;
  worse: number;
  better: number;
  origin: Evidence['origin'];
}

export interface BuildChange {
  req_id: string;
  title: string;
  jira_issue: string | null;
  from: Status;
  to: Status;
  direction: 'worse' | 'better';
  compared_with: string;
}

/** One requirement's verdict inside one build (dashboard tiles, filtered). */
export interface BuildRequirement {
  req_id: string;
  title: string;
  jira_issue: string | null;
  owner_name: string | null;
  status: Status;
  reasons: StatusResult['reasons'];
  worst_case_us: number | null;
}

export interface PulseApi {
  getRequirementStatus(reqId: string): Promise<RequirementStatus>;
  getRequirementHistory(reqId: string, limit?: number): Promise<HistoryPoint[]>;
  listRequirements(project: string): Promise<RequirementRow[]>;
  getRun(runId: string): Promise<Evidence>;
  listRuns(limit: number): Promise<Evidence[]>;

  // Not in the MD's resolver list yet: to agree with Dev 3 (UI-BUILD.md section 8).
  findRequirementByIssue(issueKey: string): Promise<Requirement | null>;
  listBuilds(limit: number, offset?: number): Promise<{ builds: BuildSummary[]; total: number }>;
  getBuildChanges(buildId: string): Promise<BuildChange[]>;
  listBuildRequirements(buildId: string): Promise<BuildRequirement[]>;
}
