// Resolvers (contracts/resolvers.md) over an in-memory store, through the real handlers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore, reqKey, runKey } from '../src/backend/store.js';
import { adminQueries, expectedPushToken, makeResolverHandlers } from '../src/backend/resolvers.js';
import { requirement, run } from './helpers/fixtures.js';

const BRK = requirement();
const FUS = requirement({ req_id: 'REQ-FUS-001', title: 'Fusion', task_id: 'sensor_fusion', max_latency_us: 5000, jira_issue: 'OTHER-7' });
const LOG = requirement({ req_id: 'REQ-LOG-001', title: 'Logger', task_id: 'logger', max_latency_us: 100000, jira_issue: null });

async function seeded() {
  const store = memoryStore();
  for (const r of [BRK, FUS, LOG]) await store.set(reqKey(r.req_id), r);
  const runs = [
    run('run-1', 'b1', '2026-11-14T09:00:00Z', { max: 1000 }), // BRK pass
    run('run-2', 'b2', '2026-11-14T10:00:00Z', { max: 1700, anomaly: true }), // BRK at_risk
    run('run-3', 'b3', '2026-11-14T11:00:00Z', { max: 2500 }), // BRK fail
    run('run-4', 'b3', '2026-11-14T11:05:00Z', { max: 1000, tasks: ['sensor_fusion'] }), // BRK no_data
  ];
  for (const ev of runs) await store.set(runKey(ev.run_id), { hash: 'h', received_at: '2026-11-14T12:00:00.000Z', evidence: ev });
  return { store, handlers: makeResolverHandlers(store) };
}

test('listRequirements: current status, latest measurement, filters', async () => {
  const { handlers } = await seeded();
  const all = await handlers.listRequirements({ payload: {} });
  assert.equal(all.ok, true);
  assert.deepEqual(all.data.requirements.map((r) => r.requirement.req_id), ['REQ-BRK-001', 'REQ-FUS-001', 'REQ-LOG-001']);
  const brk = all.data.requirements[0];
  assert.deepEqual(brk.current, { status: 'fail', reasons: ['latency_exceeded'], build_id: 'b3' });
  assert.equal(brk.latest.run_id, 'run-3'); // run-4 has no brake_ctrl
  assert.equal(brk.latest.latency_us.max, 2500);

  const pulse = await handlers.listRequirements({ payload: { project: 'PULSE' } });
  assert.deepEqual(pulse.data.requirements.map((r) => r.requirement.req_id), ['REQ-BRK-001']);
  const failing = await handlers.listRequirements({ payload: { status: 'fail' } });
  assert.deepEqual(failing.data.requirements.map((r) => r.requirement.req_id), ['REQ-BRK-001']);
  assert.deepEqual(await handlers.listRequirements({ payload: { status: 'bad' } }), {
    ok: false, error: 'bad_request', detail: 'status must be one of pass, at_risk, fail, no_data',
  });
});

test('getRequirementStatus by req_id or by jira_issue', async () => {
  const { handlers } = await seeded();
  const byId = await handlers.getRequirementStatus({ payload: { req_id: 'REQ-BRK-001' } });
  const byIssue = await handlers.getRequirementStatus({ payload: { jira_issue: 'PULSE-1' } });
  assert.deepEqual(byId, byIssue);
  assert.equal((await handlers.getRequirementStatus({ payload: { jira_issue: 'PULSE-99' } })).error, 'not_found');
  assert.equal((await handlers.getRequirementStatus({ payload: {} })).error, 'bad_request');
  assert.equal((await handlers.getRequirementStatus({ payload: { req_id: 'REQ-BRK-001', jira_issue: 'PULSE-1' } })).error, 'bad_request');
});

test('getRequirementHistory: oldest first, limited, with build verdicts and regressions', async () => {
  const { handlers } = await seeded();
  const { data } = await handlers.getRequirementHistory({ payload: { req_id: 'REQ-BRK-001', limit: 2 } });
  assert.deepEqual(data.runs.map((r) => [r.run_id, r.status]), [['run-2', 'at_risk'], ['run-3', 'fail']]);
  assert.deepEqual(data.runs[0].anomalies.map((a) => a.kind), ['latency_drift']);
  assert.deepEqual(data.builds.map((b) => [b.build_id, b.status, b.regression]), [
    ['b1', 'pass', false], ['b2', 'at_risk', true], ['b3', 'fail', true],
  ]);
  assert.equal((await handlers.getRequirementHistory({ payload: { req_id: 'REQ-BRK-001', limit: 0 } })).error, 'bad_request');
});

test('getRun and listRuns', async () => {
  const { handlers } = await seeded();
  const one = await handlers.getRun({ payload: { run_id: 'run-3' } });
  assert.equal(one.data.run.run_id, 'run-3');
  assert.deepEqual(one.data.verdicts.map((v) => [v.req_id, v.status]), [
    ['REQ-BRK-001', 'fail'], ['REQ-FUS-001', 'pass'], ['REQ-LOG-001', 'pass'],
  ]);
  assert.equal((await handlers.getRun({ payload: { run_id: 'nope' } })).error, 'not_found');

  const list = await handlers.listRuns({ payload: { limit: 2 } });
  assert.deepEqual(list.data.runs.map((r) => r.run_id), ['run-4', 'run-3']);
  assert.deepEqual(list.data.runs[0].counts, { pass: 1, at_risk: 0, fail: 0, no_data: 2 });
  const b3 = await handlers.listRuns({ payload: { build_id: 'b1' } });
  assert.deepEqual(b3.data.runs.map((r) => r.run_id), ['run-1']);
});

test('listBuilds and getBuildChanges', async () => {
  const { handlers } = await seeded();
  const { data } = await handlers.listBuilds({ payload: {} });
  assert.deepEqual(data.builds.map((b) => [b.build_id, b.previous_build_id, b.regressions]), [
    ['b3', 'b2', 1], ['b2', 'b1', 1], ['b1', null, 0],
  ]);
  assert.deepEqual(data.builds[0].counts, { pass: 2, at_risk: 0, fail: 1, no_data: 0 });

  const changes = await handlers.getBuildChanges({ payload: { build_id: 'b1' } });
  // First data for every requirement: a change from null, never a regression.
  assert.deepEqual(changes.data.changes.map((c) => [c.req_id, c.from, c.regression]), [
    ['REQ-BRK-001', null, false], ['REQ-FUS-001', null, false], ['REQ-LOG-001', null, false],
  ]);
  const b3 = await handlers.getBuildChanges({ payload: { build_id: 'b3' } });
  assert.deepEqual(b3.data.changes, [{
    req_id: 'REQ-BRK-001', title: BRK.title, jira_issue: 'PULSE-1',
    from: { status: 'at_risk', build_id: 'b2' }, to: { status: 'fail', reasons: ['latency_exceeded'] }, regression: true,
  }]);
  assert.equal((await handlers.getBuildChanges({ payload: { build_id: 'zz' } })).error, 'not_found');
});

test('empty store gives empty lists, not errors', async () => {
  const handlers = makeResolverHandlers(memoryStore());
  assert.deepEqual(await handlers.listRequirements({}), { ok: true, data: { requirements: [] } });
  assert.deepEqual(await handlers.listBuilds({}), { ok: true, data: { builds: [] } });
});

test('unexpected errors become { ok: false, error: internal }', async () => {
  const store = memoryStore();
  store.list = async () => { throw new Error('kvs down'); };
  const original = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await makeResolverHandlers(store).listRuns({ payload: {} }), { ok: false, error: 'internal' });
  } finally {
    console.error = original;
  }
});

test('admin: push config creates one per-install token, rotation replaces it', async () => {
  const store = memoryStore();
  const admin = makeResolverHandlers(store, adminQueries({ getIngestUrl: async () => 'https://x.example/public/1', tokenOverride: undefined }));
  const first = (await admin.getPushConfig({})).data;
  assert.equal(first.ingest_url, 'https://x.example/public/1');
  assert.equal(first.token_source, 'install');
  assert.ok(first.token.length >= 32);
  assert.equal((await admin.getPushConfig({})).data.token, first.token);
  assert.equal(await expectedPushToken(store, undefined), first.token);
  const rotated = (await admin.rotatePushToken({})).data.token;
  assert.notEqual(rotated, first.token);
  assert.equal(await expectedPushToken(store, ''), rotated);
  assert.equal(await expectedPushToken(store, 'dev-override'), 'dev-override');

  const dev = makeResolverHandlers(store, adminQueries({ getIngestUrl: async () => 'u', tokenOverride: 'dev' }));
  assert.equal((await dev.getPushConfig({})).data.token_source, 'forge_variable');
  assert.equal((await dev.rotatePushToken({})).error, 'conflict');
});
