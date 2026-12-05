// Types for the shared contracts (contracts/evidence.schema.json,
// contracts/requirement.schema.json, contracts/verdict_rules.md v1.0).

export type Status = 'pass' | 'at_risk' | 'fail' | 'no_data';

export type ReasonCode =
  | 'task_missing'
  | 'no_samples'
  | 'latency_exceeded'
  | 'deadline_misses_exceeded'
  | 'near_limit'
  | 'anomaly';

export interface LatencyStats {
  min: number;
  p50: number;
  p99: number;
  max: number;
}

export interface Task {
  task_id: string;
  priority: number;
  period_us: number;
  deadline_us: number;
  samples: number;
  latency_us: LatencyStats | null;
  jitter_us: number;
  deadline_misses: number;
}

export interface Anomaly {
  task_id: string;
  kind: string;
  message: string;
  score?: number;
  detector?: string;
}

export interface Evidence {
  schema_version: '1.0';
  run_id: string;
  build_id: string;
  origin: 'device' | 'synthetic';
  target: string;
  qnx_version: string;
  started_at: string;
  duration_s: number;
  faults_injected: string[];
  tasks: Task[];
  anomalies: Anomaly[];
  trace?: { file: string; task_ids: string[] };
  producer?: { name: string; version: string };
}

export interface Requirement {
  req_id: string;
  title: string;
  task_id: string;
  max_latency_us: number;
  max_deadline_misses: number;
  at_risk_margin_pct: number;
  owner: string | null;
  owner_name?: string;
  jira_issue: string | null;
  source_note?: string;
}

export interface Verdict {
  req_id: string;
  run_id: string;
  build_id: string;
  status: Status;
  reasons: ReasonCode[];
}

export interface StatusResult {
  status: Status;
  reasons: ReasonCode[];
}
