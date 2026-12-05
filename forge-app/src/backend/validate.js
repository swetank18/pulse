// Evidence and requirement validation (contracts/verdict_rules.md section 1).
// Mirrors contracts/tools/validate.py: same check order, same error codes. `detail` is for
// humans only and may differ in wording between the two implementations.

import Ajv2020 from 'ajv/dist/2020.js';
import { evidenceSchema, requirementSchema } from './contract-schemas.js';

export const SCHEMA_VERSION = '1.0';

// Formats are not asserted (validate.py does not either). started_at gets its own check below.
const ajv = new Ajv2020({ allErrors: false, validateFormats: false, strictTypes: false });
const checkEvidenceSchema = ajv.compile(evidenceSchema);
const checkRequirementSchema = ajv.compile(requirementSchema);

const RFC3339_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?Z$/;

/** True for an ISO 8601 / RFC 3339 UTC timestamp with a Z suffix and a real calendar date. */
export function isRfc3339Utc(value) {
  const m = typeof value === 'string' && RFC3339_UTC.exec(value);
  if (!m) return false;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  );
}

function schemaDetail(errors) {
  const err = errors?.[0];
  if (!err) return 'does not match the schema';
  return `${err.instancePath || '(root)'}: ${err.message}`;
}

/**
 * Checks a parsed evidence record. JSON parsing (`invalid_json`) is the caller's job.
 * @returns {{ code: string, detail: string } | null} the first failing check, or null if valid
 */
export function validateEvidence(doc) {
  const fail = (code, detail) => ({ code, detail });

  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || doc.schema_version !== SCHEMA_VERSION) {
    return fail('unsupported_schema_version', `expected schema_version "${SCHEMA_VERSION}"`);
  }
  if (!checkEvidenceSchema(doc)) return fail('schema_invalid', schemaDetail(checkEvidenceSchema.errors));
  if (!isRfc3339Utc(doc.started_at)) {
    return fail('schema_invalid', '/started_at: must be an ISO 8601 UTC timestamp ending in Z');
  }

  const seen = new Set();
  for (const t of doc.tasks) {
    if (seen.has(t.task_id)) return fail('duplicate_task_id', t.task_id);
    seen.add(t.task_id);
  }
  for (const t of doc.tasks) {
    if (t.samples === 0) {
      if (t.latency_us !== null || t.jitter_us !== 0) {
        return fail('latency_samples_mismatch', `${t.task_id}: samples 0 needs latency_us null and jitter_us 0`);
      }
    } else if (t.latency_us === null) {
      return fail('latency_samples_mismatch', `${t.task_id}: samples > 0 needs a latency_us object`);
    }
  }
  for (const t of doc.tasks) {
    const l = t.latency_us;
    if (l && !(l.min <= l.p50 && l.p50 <= l.p99 && l.p99 <= l.max)) {
      return fail('latency_order', `${t.task_id}: needs min <= p50 <= p99 <= max`);
    }
  }
  for (const a of doc.anomalies) {
    if (!seen.has(a.task_id)) return fail('anomaly_unknown_task', a.task_id);
  }
  for (const id of doc.trace?.task_ids ?? []) {
    if (!seen.has(id)) return fail('trace_unknown_task', id);
  }
  return null;
}

/** @returns {string | null} a human readable problem, or null if the requirement is valid */
export function validateRequirement(doc) {
  return checkRequirementSchema(doc) ? null : schemaDetail(checkRequirementSchema.errors);
}
