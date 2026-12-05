// Runs every case in contracts/test_vectors/ against the Forge backend: verdict cases (v*.json)
// through the verdict engine, rejection cases (x*.json) through the evidence validator.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runVerdict } from '../src/backend/verdict.js';
import { validateEvidence, validateRequirement } from '../src/backend/validate.js';

const VECTORS = join(import.meta.dirname, '..', '..', 'contracts', 'test_vectors');
const files = readdirSync(VECTORS).filter((f) => f.endsWith('.json') && f !== 'vector.schema.json').sort();

for (const file of files) {
  const vector = JSON.parse(readFileSync(join(VECTORS, file), 'utf8'));
  if ('expected_error' in vector) {
    test(`${vector.name} (rejection)`, () => {
      assert.equal(validateEvidence(vector.evidence)?.code, vector.expected_error, file);
    });
    continue;
  }
  test(vector.name, () => {
    assert.equal(validateEvidence(vector.evidence), null, `${file}: evidence should be valid`);
    for (const requirement of vector.requirements) assert.equal(validateRequirement(requirement), null);
    for (const expected of vector.expected) {
      const requirement = vector.requirements.find((r) => r.req_id === expected.req_id);
      const got = runVerdict(requirement, vector.evidence);
      assert.deepEqual(
        { status: got.status, reasons: got.reasons },
        { status: expected.status, reasons: expected.reasons },
        `${file}: ${expected.req_id}`,
      );
    }
  });
}
