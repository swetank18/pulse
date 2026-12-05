// verdict_rules.md sections 5 and 6: build verdicts, build order, current status, regressions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHistory, buildOrder, buildVerdict, currentStatus } from '../src/backend/verdict.js';
import { requirement, run } from './helpers/fixtures.js';

const R = requirement();

test('build order: earliest started_at, ties by build_id byte order', () => {
  const runs = [
    run('r3', 'bbb', '2026-11-14T12:00:00Z'),
    run('r1', 'bbb', '2026-11-14T09:00:00Z'), // pulls bbb earlier
    run('r2', 'aaa', '2026-11-14T10:00:00Z'),
    run('r4', 'B', '2026-11-14T11:00:00Z'),
    run('r5', 'a', '2026-11-14T11:00:00Z'), // same time as B: 'B' < 'a' in byte order
  ];
  assert.deepEqual(
    buildOrder(runs).map((b) => [b.build_id, b.build_time, b.run_ids]),
    [
      ['bbb', '2026-11-14T09:00:00Z', ['r1', 'r3']],
      ['aaa', '2026-11-14T10:00:00Z', ['r2']],
      ['B', '2026-11-14T11:00:00Z', ['r4']],
      ['a', '2026-11-14T11:00:00Z', ['r5']],
    ],
  );
});

test('build verdict: worst status wins, reasons merged from runs with that status in rule order', () => {
  const runs = [
    run('r1', 'b1', '2026-11-14T09:00:00Z', { max: 1700 }), // at_risk near_limit
    run('r2', 'b1', '2026-11-14T09:01:00Z', { misses: 3 }), // fail deadline_misses_exceeded
    run('r3', 'b1', '2026-11-14T09:02:00Z', { max: 2500 }), // fail latency_exceeded
    run('r4', 'b1', '2026-11-14T09:03:00Z', { tasks: ['logger'] }), // no_data, dropped
  ];
  assert.deepEqual(buildVerdict(R, 'b1', runs), {
    req_id: 'REQ-BRK-001',
    build_id: 'b1',
    status: 'fail',
    reasons: ['latency_exceeded', 'deadline_misses_exceeded'],
  });
});

test('build verdict: only no_data runs give no_data', () => {
  const runs = [run('r1', 'b1', '2026-11-14T09:00:00Z', { tasks: ['logger'] })];
  assert.deepEqual(buildVerdict(R, 'b1', runs).status, 'no_data');
  assert.deepEqual(buildVerdict(R, 'missing', runs).reasons, ['task_missing']);
});

test('regressions compare with the closest earlier build that has data', () => {
  const runs = [
    run('r1', 'b1', '2026-11-14T09:00:00Z', { max: 1000 }), // pass
    run('r2', 'b2', '2026-11-14T10:00:00Z', { tasks: ['logger'] }), // no_data: skipped
    run('r3', 'b3', '2026-11-14T11:00:00Z', { max: 1700 }), // at_risk: regression vs b1
    run('r4', 'b4', '2026-11-14T12:00:00Z', { max: 1700, anomaly: true }), // at_risk: not a regression
    run('r5', 'b5', '2026-11-14T13:00:00Z', { max: 1000 }), // pass: improvement
    run('r6', 'b6', '2026-11-14T14:00:00Z', { tasks: ['logger'] }), // no_data: never a regression
  ];
  const h = buildHistory(R, runs);
  assert.deepEqual(
    h.map((b) => [b.build_id, b.status, b.previous_build_id, b.regression]),
    [
      ['b1', 'pass', null, false],
      ['b2', 'no_data', 'b1', false],
      ['b3', 'at_risk', 'b1', true],
      ['b4', 'at_risk', 'b3', false],
      ['b5', 'pass', 'b4', false],
      ['b6', 'no_data', 'b5', false],
    ],
  );
  // Current status skips the trailing no_data build.
  assert.deepEqual(currentStatus(R, runs), { status: 'pass', reasons: [], build_id: 'b5' });
});

test('current status with no data anywhere is no_data', () => {
  assert.deepEqual(currentStatus(R, []), { status: 'no_data', reasons: ['task_missing'], build_id: null });
});
