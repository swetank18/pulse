// Storage layout in Forge KVS (contracts/resolvers.md, "Storage"). Everything goes through a
// small key-value interface so tests can swap in memoryStore().
//
//   run:<run_id>   { hash, received_at, evidence }   immutable once written
//   req:<req_id>   requirement record                 replaced by POST /requirements
//   secret pulse-push-token                           per-install push token (kvs.setSecret)
//
// Verdicts are not stored. They are computed from runs and requirements on every read, so an
// updated requirement can never leave stale verdicts behind.

import { WhereConditions } from '@forge/kvs';

export const runKey = (runId) => `run:${runId}`;
export const reqKey = (reqId) => `req:${reqId}`;
export const PUSH_TOKEN_SECRET = 'pulse-push-token';

const PAGE = 100; // KVS query page size limit

/**
 * Adapts @forge/kvs to the store interface: get, set, list(prefix), getSecret, setSecret.
 * @param {import('@forge/kvs').Kvs} kvs
 */
export function kvsStore(kvs) {
  return {
    get: (key) => kvs.get(key),
    set: (key, value) => kvs.set(key, value),
    getSecret: (key) => kvs.getSecret(key),
    setSecret: (key, value) => kvs.setSecret(key, value),
    async list(prefix) {
      const values = [];
      let cursor;
      do {
        let query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(PAGE);
        if (cursor) query = query.cursor(cursor);
        const page = await query.getMany();
        values.push(...page.results.map((r) => r.value));
        cursor = page.nextCursor;
      } while (cursor);
      return values;
    },
  };
}

/** In-memory store with the same interface, for tests and local scripts. */
export function memoryStore() {
  const data = new Map();
  const secrets = new Map();
  return {
    data,
    secrets,
    get: async (key) => structuredClone(data.get(key)),
    set: async (key, value) => void data.set(key, structuredClone(value)),
    getSecret: async (key) => secrets.get(key),
    setSecret: async (key, value) => void secrets.set(key, value),
    list: async (prefix) =>
      [...data.keys()].filter((k) => k.startsWith(prefix)).sort().map((k) => structuredClone(data.get(k))),
  };
}

/** Loads everything the read side needs in two prefix queries. */
export async function loadAll(store) {
  const [runRecords, requirements] = await Promise.all([store.list('run:'), store.list('req:')]);
  return { runRecords, runs: runRecords.map((r) => r.evidence), requirements };
}
