// Words shown on screen. Reason texts come from contracts/verdict_rules.md
// section 3; tip texts from the glossary in the project brief.

import type { ReasonCode, Status } from '../api/types';

export const STATUS_WORD: Record<Status, string> = {
  pass: 'On track',
  at_risk: 'At risk',
  fail: 'Fail',
  no_data: 'No data',
};

/** Worst first, used for sorting rows. */
export const STATUS_RANK: Record<Status, number> = {
  fail: 0,
  at_risk: 1,
  no_data: 2,
  pass: 3,
};

export const REASON_TEXT: Record<ReasonCode, string> = {
  task_missing: 'Task not measured in this run',
  no_samples: 'Task never completed a job during the run',
  latency_exceeded: 'Worst case latency above the limit',
  deadline_misses_exceeded: 'Too many deadline misses',
  near_limit: 'Worst case latency within the safety margin',
  anomaly: 'Anomaly detector flagged timing drift',
};

export function reasonsText(reasons: ReasonCode[]): string {
  return reasons.map((r) => REASON_TEXT[r]).join(' · ');
}

export const TIPS = {
  p99: 'The value that 99% of samples are below.',
  jitter: 'How much the latency varies from job to job.',
  worstCase: 'The slowest job measured in the run (the max latency).',
  demo: 'These runs are synthetic, generated for the demo. Real runs come from QNX.',
} as const;
