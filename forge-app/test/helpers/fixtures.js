// Small builders for backend tests. Evidence is based on v013_no_data_task_missing.json
// (brake_ctrl, sensor_fusion and logger, no anomalies).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const vector = (name) =>
  JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'contracts', 'test_vectors', name), 'utf8'));
export const SAMPLE_EVIDENCE = vector('v013_no_data_task_missing.json').evidence;

/**
 * Evidence with brake_ctrl max latency `max` (µs) and optional deadline misses or anomaly.
 * Requirement REQ-BRK-001 limits brake_ctrl to 2000 µs with a 20% margin, so
 * max 1000 is pass, 1700 is at_risk and 2500 is fail.
 */
export function run(runId, buildId, startedAt, { max = 1000, misses = 0, anomaly = false, tasks } = {}) {
  const ev = structuredClone(SAMPLE_EVIDENCE);
  ev.run_id = runId;
  ev.build_id = buildId;
  ev.started_at = startedAt;
  const brake = ev.tasks.find((t) => t.task_id === 'brake_ctrl');
  brake.latency_us = { min: 10, p50: 20, p99: Math.min(30, max), max };
  brake.deadline_misses = misses;
  if (anomaly) ev.anomalies = [{ task_id: 'brake_ctrl', kind: 'latency_drift', message: 'drift' }];
  if (tasks) ev.tasks = ev.tasks.filter((t) => tasks.includes(t.task_id));
  return ev;
}

export function requirement(overrides = {}) {
  return {
    req_id: 'REQ-BRK-001',
    title: 'Brake control responds within 2 ms',
    task_id: 'brake_ctrl',
    max_latency_us: 2000,
    max_deadline_misses: 0,
    at_risk_margin_pct: 20,
    owner: null,
    owner_name: 'Test Owner',
    jira_issue: 'PULSE-1',
    ...overrides,
  };
}
