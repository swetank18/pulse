// PULSE push API handler core (contracts/push_api.md).
// Platform-independent: storage and the expected token are injected, so this runs under
// `node --test` with memoryStore() and in Forge with KVS (see index.js).

import { createHash, timingSafeEqual } from 'node:crypto';
import { SCHEMA_VERSION, validateEvidence, validateRequirement } from './validate.js';
import { reqKey, runKey } from './store.js';

export { SCHEMA_VERSION };
export const MAX_BODY_BYTES = 128 * 1024;
export const MAX_REQUIREMENTS_PER_CALL = 200;

const respond = (statusCode, payload) => ({
  statusCode,
  headers: { 'Content-Type': ['application/json'] },
  body: JSON.stringify(payload),
});
const reject = (statusCode, error, detail) =>
  respond(statusCode, detail ? { accepted: false, error, detail } : { accepted: false, error });

/** Case-insensitive header lookup. Forge passes header values as string arrays. */
export function getHeader(request, name) {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(request.headers ?? {})) {
    if (key.toLowerCase() === wanted) return Array.isArray(value) ? value[0] : value;
  }
  return undefined;
}

function tokenMatches(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || expected.length === 0) return false;
  // Hash both sides so timingSafeEqual always compares equal-length buffers.
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** JSON with object keys sorted, so equal values serialise identically. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Size check, then JSON parse. Returns { value } or { response } with the rejection. */
function parseBody(body) {
  if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) return { response: reject(413, 'too_large') };
  try {
    return { value: JSON.parse(body) };
  } catch (err) {
    return { response: reject(400, 'invalid_json', err.message) };
  }
}

/**
 * @param {object} request Forge web trigger request: { method, userPath, headers, body }
 * @param {{ store: ReturnType<import('./store.js').memoryStore>, expectedToken: string|undefined, now?: () => Date }} deps
 */
export async function handlePush(request, deps) {
  const method = (request.method ?? '').toUpperCase();
  const path = (request.userPath ?? '').replace(/\/+$/, '');

  if (!tokenMatches(getHeader(request, 'X-PULSE-Token'), deps.expectedToken)) {
    return reject(401, 'unauthorized');
  }

  if (method === 'GET' && path === '/health') {
    return respond(200, { ok: true, schema_version: SCHEMA_VERSION });
  }
  if (method === 'POST' && path === '/evidence') return ingestEvidence(request.body ?? '', deps);
  if (method === 'POST' && path === '/requirements') return upsertRequirements(request.body ?? '', deps);
  return reject(404, 'not_found');
}

async function ingestEvidence(body, deps) {
  const parsed = parseBody(body);
  if (parsed.response) return parsed.response;
  const evidence = parsed.value;

  const invalid = validateEvidence(evidence);
  if (invalid) return reject(400, invalid.code, invalid.detail);

  const hash = createHash('sha256').update(canonicalJson(evidence)).digest('hex');
  const key = runKey(evidence.run_id);
  const existing = await deps.store.get(key);
  if (existing) {
    if (existing.hash === hash) return respond(200, { accepted: true, run_id: evidence.run_id, duplicate: true });
    return reject(409, 'run_exists', `run_id ${evidence.run_id} is already stored with different content`);
  }

  const receivedAt = (deps.now?.() ?? new Date()).toISOString();
  await deps.store.set(key, { hash, received_at: receivedAt, evidence });
  return respond(200, { accepted: true, run_id: evidence.run_id, duplicate: false });
}

async function upsertRequirements(body, deps) {
  const parsed = parseBody(body);
  if (parsed.response) return parsed.response;
  const doc = parsed.value;

  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !Array.isArray(doc.requirements)) {
    return reject(400, 'schema_invalid', 'body must be { "requirements": [ ... ] }');
  }
  const items = doc.requirements;
  if (Object.keys(doc).length !== 1) return reject(400, 'schema_invalid', 'body allows only the "requirements" key');
  if (items.length > MAX_REQUIREMENTS_PER_CALL) {
    return reject(400, 'schema_invalid', `at most ${MAX_REQUIREMENTS_PER_CALL} requirements per call`);
  }

  // All or nothing: validate every item before writing any.
  const seen = new Set();
  for (const [i, item] of items.entries()) {
    const problem = validateRequirement(item);
    if (problem) return reject(400, 'schema_invalid', `requirements[${i}] ${problem}`);
    if (seen.has(item.req_id)) return reject(400, 'schema_invalid', `requirements[${i}]: duplicate req_id ${item.req_id}`);
    seen.add(item.req_id);
  }
  for (const item of items) await deps.store.set(reqKey(item.req_id), item);
  return respond(200, { accepted: true, upserted: items.length });
}
