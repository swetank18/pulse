import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { handlePush, MAX_BODY_BYTES } from '../src/backend/ingest.js';
import { memoryStore } from '../src/backend/store.js';
import { requirement } from './helpers/fixtures.js';

const TOKEN = 'test-token';
const sample = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', '..', 'contracts', 'test_vectors', 'v001_pass_clean.json'), 'utf8'),
).evidence;

const call = async (deps, { method = 'POST', userPath = '/evidence', token = TOKEN, headerName = 'x-pulse-token', body } = {}) => {
  const headers = { 'content-type': ['application/json'] };
  if (token !== null) headers[headerName] = [token];
  const res = await handlePush({ method, userPath, headers, body }, deps);
  return { status: res.statusCode, json: JSON.parse(res.body) };
};

test('rejects missing and wrong tokens, and an unconfigured server token', async () => {
  const store = memoryStore();
  assert.equal((await call({ store, expectedToken: TOKEN }, { token: null })).status, 401);
  assert.equal((await call({ store, expectedToken: TOKEN }, { token: 'nope' })).status, 401);
  assert.equal((await call({ store, expectedToken: undefined }, { token: '' })).status, 401);
  assert.equal(store.data.size, 0);
});

test('token header name is case-insensitive', async () => {
  const res = await call({ store: memoryStore(), expectedToken: TOKEN }, { method: 'GET', userPath: '/health', headerName: 'X-PULSE-Token' });
  assert.deepEqual(res, { status: 200, json: { ok: true, schema_version: '1.0' } });
});

test('stores evidence, then reports identical re-posts as duplicates', async () => {
  const deps = { store: memoryStore(), expectedToken: TOKEN };
  const first = await call(deps, { body: JSON.stringify(sample) });
  assert.deepEqual(first, { status: 200, json: { accepted: true, run_id: 'run-0007', duplicate: false } });
  assert.equal(deps.store.data.get('run:run-0007').evidence.run_id, 'run-0007');

  // Same value, different key order and whitespace: still a duplicate.
  const reordered = JSON.stringify(Object.fromEntries(Object.entries(sample).reverse()), null, 2);
  const again = await call(deps, { body: reordered });
  assert.deepEqual(again, { status: 200, json: { accepted: true, run_id: 'run-0007', duplicate: true } });
});

test('rejects a different record under an existing run_id', async () => {
  const deps = { store: memoryStore(), expectedToken: TOKEN };
  await call(deps, { body: JSON.stringify(sample) });
  const changed = { ...sample, duration_s: 61 };
  const res = await call(deps, { body: JSON.stringify(changed) });
  assert.equal(res.status, 409);
  assert.equal(res.json.error, 'run_exists');
});

test('rejects bad bodies with the contract error codes', async () => {
  const deps = { store: memoryStore(), expectedToken: TOKEN };
  assert.equal((await call(deps, { body: '{nope' })).json.error, 'invalid_json');
  assert.equal((await call(deps, { body: JSON.stringify({ ...sample, schema_version: '2.0' }) })).json.error, 'unsupported_schema_version');
  assert.equal((await call(deps, { body: JSON.stringify({ ...sample, run_id: '../etc' }) })).json.error, 'schema_invalid');
  const big = await call(deps, { body: ' '.repeat(MAX_BODY_BYTES + 1) });
  assert.deepEqual([big.status, big.json.error], [413, 'too_large']);
  assert.equal(deps.store.data.size, 0);
});

test('unknown routes return 404', async () => {
  const res = await call({ store: memoryStore(), expectedToken: TOKEN }, { method: 'DELETE', userPath: '/evidence' });
  assert.deepEqual([res.status, res.json.error], [404, 'not_found']);
});

test('rejects schema and semantic errors with the verdict_rules.md codes, storing nothing', async () => {
  const deps = { store: memoryStore(), expectedToken: TOKEN };
  const missing = structuredClone(sample);
  delete missing.tasks[0].deadline_misses;
  assert.equal((await call(deps, { body: JSON.stringify(missing) })).json.error, 'schema_invalid');
  const dup = { ...sample, tasks: [sample.tasks[0], sample.tasks[0]] };
  assert.equal((await call(deps, { body: JSON.stringify(dup) })).json.error, 'duplicate_task_id');
  const anomaly = { ...sample, anomalies: [{ task_id: 'nope', kind: 'x', message: 'm' }] };
  const res = await call(deps, { body: JSON.stringify(anomaly) });
  assert.deepEqual([res.status, res.json.error, res.json.detail], [400, 'anomaly_unknown_task', 'nope']);
  assert.equal(deps.store.data.size, 0);
});

const postReqs = (deps, body) => call(deps, { userPath: '/requirements', body: JSON.stringify(body) });

test('POST /requirements upserts by req_id and leaves others alone', async () => {
  const deps = { store: memoryStore(), expectedToken: TOKEN };
  const a = requirement();
  const b = requirement({ req_id: 'REQ-FUS-001', task_id: 'sensor_fusion', jira_issue: 'PULSE-2' });
  assert.deepEqual(await postReqs(deps, { requirements: [a, b] }), { status: 200, json: { accepted: true, upserted: 2 } });
  await postReqs(deps, { requirements: [{ ...a, max_latency_us: 1500 }] });
  assert.equal(deps.store.data.get('req:REQ-BRK-001').max_latency_us, 1500);
  assert.equal(deps.store.data.get('req:REQ-FUS-001').task_id, 'sensor_fusion');
});

test('POST /requirements is all or nothing', async () => {
  const deps = { store: memoryStore(), expectedToken: TOKEN };
  const good = requirement();
  const bad = requirement({ req_id: 'REQ-X-1', max_latency_us: 0 });
  const res = await postReqs(deps, { requirements: [good, bad] });
  assert.deepEqual([res.status, res.json.error], [400, 'schema_invalid']);
  assert.match(res.json.detail, /^requirements\[1\]/);
  const twice = await postReqs(deps, { requirements: [good, good] });
  assert.match(twice.json.detail, /duplicate req_id/);
  assert.equal((await postReqs(deps, [good])).json.error, 'schema_invalid');
  assert.equal((await postReqs(deps, { requirements: Array(201).fill(good) })).json.error, 'schema_invalid');
  assert.equal((await call(deps, { userPath: '/requirements', body: '[' })).json.error, 'invalid_json');
  assert.equal(deps.store.data.size, 0);
});
