// Resolver handlers (contracts/resolvers.md). Platform-independent: index.js wraps them in a
// @forge/resolver Resolver. Every handler returns { ok: true, data } or
// { ok: false, error, detail? }, so the UI never has to parse a thrown error.

import { randomBytes } from 'node:crypto';
import { QUERIES, QueryError } from './queries.js';
import { SCHEMA_VERSION } from './validate.js';
import { PUSH_TOKEN_SECRET, loadAll } from './store.js';

/** Push token: the PULSE_TOKEN Forge variable if set (development), else the per-install secret. */
export async function expectedPushToken(store, override) {
  if (typeof override === 'string' && override.length > 0) return override;
  return store.getSecret(PUSH_TOKEN_SECRET);
}

/** Creates the per-install push token if none exists. Returns the token. */
export async function ensurePushToken(store, { rotate = false } = {}) {
  const existing = rotate ? undefined : await store.getSecret(PUSH_TOKEN_SECRET);
  if (existing) return existing;
  const token = randomBytes(24).toString('base64url');
  await store.setSecret(PUSH_TOKEN_SECRET, token);
  return token;
}

/** Queries for the admin page only. Never bind these to a non-admin module. */
export function adminQueries({ getIngestUrl, tokenOverride = process.env.PULSE_TOKEN }) {
  const config = async (token) => ({
    ingest_url: await getIngestUrl(),
    token,
    token_source: tokenOverride ? 'forge_variable' : 'install',
    schema_version: SCHEMA_VERSION,
  });
  return {
    async getPushConfig(store) {
      return config(tokenOverride || (await ensurePushToken(store)));
    },
    async rotatePushToken(store) {
      if (tokenOverride) throw new QueryError('conflict', 'PULSE_TOKEN is set for this environment; unset it to use the per-install token');
      return config(await ensurePushToken(store, { rotate: true }));
    },
  };
}

/**
 * @param store store interface (store.js)
 * @param {Record<string, Function>} [queries] defaults to the read-only QUERIES; admin functions
 *   take (store, payload) instead of (data, payload)
 */
export function makeResolverHandlers(store, queries) {
  const admin = queries !== undefined;
  const table = queries ?? QUERIES;
  return Object.fromEntries(
    Object.entries(table).map(([name, query]) => [
      name,
      async ({ payload } = {}) => {
        try {
          const data = admin ? await query(store, payload ?? {}) : query(await loadAll(store), payload ?? {});
          return { ok: true, data };
        } catch (err) {
          if (err instanceof QueryError) {
            return err.detail ? { ok: false, error: err.code, detail: err.detail } : { ok: false, error: err.code };
          }
          console.error(`resolver ${name} failed`, err);
          return { ok: false, error: 'internal' };
        }
      },
    ]),
  );
}
