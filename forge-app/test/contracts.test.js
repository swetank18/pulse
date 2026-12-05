import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '../scripts/sync-contracts.mjs';
import { isRfc3339Utc, validateEvidence } from '../src/backend/validate.js';

test('backend schema copy matches contracts/ (run `npm run sync-contracts` if this fails)', () => {
  const current = readFileSync(join(import.meta.dirname, '..', 'src', 'backend', 'contract-schemas.js'), 'utf8');
  assert.equal(current, render());
});

test('started_at must be a real UTC timestamp with Z', () => {
  assert.ok(isRfc3339Utc('2026-11-14T10:15:00Z'));
  assert.ok(isRfc3339Utc('2026-11-14T10:15:00.123Z'));
  for (const bad of ['2026-11-14T10:15:00+05:30', '2026-02-30T10:15:00Z', '2026-11-14 10:15:00Z', '2026-11-14T24:00:00Z', '2026-11-14T10:15:60Z', '2026-11-14T10:15Z', 7]) {
    assert.ok(!isRfc3339Utc(bad), String(bad));
  }
});

test('evidence checks the timestamp after the schema', () => {
  const v = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'contracts', 'test_vectors', 'v001_pass_clean.json'), 'utf8'));
  const res = validateEvidence({ ...v.evidence, started_at: '2026-11-14T10:15:00+01:00' });
  assert.equal(res.code, 'schema_invalid');
  assert.equal(validateEvidence([]).code, 'unsupported_schema_version');
  assert.equal(validateEvidence({ ...v.evidence, extra: 1 }).code, 'schema_invalid');
});
