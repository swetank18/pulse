// Forge entry points for the PULSE backend. Keep platform wiring here and logic in
// sibling modules so it stays testable with `node --test`.

import { kvs } from '@forge/kvs';
import { webTrigger } from '@forge/api';
import ResolverModule from '@forge/resolver';
import { handlePush } from './ingest.js';
import { kvsStore } from './store.js';
import { adminQueries, ensurePushToken, expectedPushToken, makeResolverHandlers } from './resolvers.js';

// @forge/resolver is CommonJS with `exports.default`. The Forge bundler unwraps it, plain Node ESM
// does not. Accept both so the module also loads under `node --test`.
const Resolver = ResolverModule.default ?? ResolverModule;
const store = kvsStore(kvs);
const INGEST_TRIGGER_KEY = 'pulse-ingest';

/** Web trigger `pulse-ingest` (manifest.yml). See contracts/push_api.md. */
export async function ingest(request) {
  try {
    return await handlePush(request, {
      store,
      expectedToken: await expectedPushToken(store, process.env.PULSE_TOKEN),
    });
  } catch (err) {
    console.error('pulse-ingest failed', err);
    return {
      statusCode: 500,
      headers: { 'Content-Type': ['application/json'] },
      body: JSON.stringify({ accepted: false, error: 'internal' }),
    };
  }
}

function toResolver(handlers) {
  const resolver = new Resolver();
  for (const [name, fn] of Object.entries(handlers)) resolver.define(name, fn);
  return resolver.getDefinitions();
}

/** Function `resolver`: read-only queries for every UI module (contracts/resolvers.md). */
export const resolver = toResolver(makeResolverHandlers(store));

/** Function `admin-resolver`: bound only to the admin page module, which Jira shows to admins only. */
export const adminResolver = toResolver(
  makeResolverHandlers(store, adminQueries({ getIngestUrl: () => webTrigger.getUrl(INGEST_TRIGGER_KEY) })),
);

/** Trigger on avi:forge:installed:app. Creates the per-install push token. Phase 4 adds the demo loader. */
export async function onInstall() {
  await ensurePushToken(store);
}
