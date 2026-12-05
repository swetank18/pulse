// The Forge entry module loads outside Forge and exposes the handlers manifest.yml names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as entry from '../src/backend/index.js';

test('every manifest function handler is exported by backend/index.js', () => {
  const manifest = readFileSync(join(import.meta.dirname, '..', 'manifest.yml'), 'utf8');
  const handlers = [...manifest.matchAll(/handler:\s*backend\/index\.(\w+)/g)].map((m) => m[1]);
  assert.deepEqual(handlers.sort(), ['adminResolver', 'ingest', 'onInstall', 'resolver']);
  for (const name of handlers) assert.equal(typeof entry[name], 'function', name);
});

test('ingest without a configured token rejects with 401 before touching storage', async () => {
  const saved = process.env.PULSE_TOKEN;
  process.env.PULSE_TOKEN = 'smoke';
  try {
    const res = await entry.ingest({ method: 'GET', userPath: '/health', headers: { 'x-pulse-token': ['wrong'] } });
    assert.equal(res.statusCode, 401);
    const ok = await entry.ingest({ method: 'GET', userPath: '/health', headers: { 'x-pulse-token': ['smoke'] } });
    assert.equal(ok.statusCode, 200);
  } finally {
    if (saved === undefined) delete process.env.PULSE_TOKEN; else process.env.PULSE_TOKEN = saved;
  }
});
