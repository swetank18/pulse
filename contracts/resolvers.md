# Resolvers (contract v1.0)

Owner: Dev 3. Client: the Forge UI modules (Dev 1). Server: `forge-app/src/backend/`
(`resolvers.js`, `queries.js`). The Phase 3 Rovo actions and MCP tools reuse the same queries.

## Calling

Two Forge functions serve resolvers. A module uses one of them in its `resolver.function`.

| Function key | Who may use it | Resolvers |
|---|---|---|
| `resolver` | Every UI module: Jira issue panel, Confluence macro, project dashboard | The seven read-only resolvers below |
| `admin-resolver` | **Only** the admin page module (`jira:adminPage`), which Jira shows to site admins only | `getPushConfig`, `rotatePushToken` |

```js
import { invoke } from '@forge/bridge';
const res = await invoke('getRequirementStatus', { jira_issue: 'PULSE-12' });
if (res.ok) render(res.data); else showError(res.error);
```

### Response envelope

Every resolver returns one of:

```json
{ "ok": true, "data": { ... } }
{ "ok": false, "error": "not_found", "detail": "no requirement for PULSE-99" }
```

| `error` | Meaning | UI should |
|---|---|---|
| `bad_request` | A payload field is missing, malformed or out of range | Treat as a bug in the caller |
| `not_found` | The id does not exist (yet) | Show the empty state |
| `conflict` | The action cannot run in this environment (admin only) | Show `detail` |
| `internal` | Storage or platform problem. Details are in the Forge logs | Show the error state with "try again" |

Branch on `error` only. `detail` is for humans and may change.

An **empty site is not an error**. The list resolvers return empty arrays.

## Shared shapes

* `Status`: `"pass" | "at_risk" | "fail" | "no_data"`. `Reason`: the closed list in
  `verdict_rules.md` §3. Times are integer µs, as in the evidence.
* `Requirement`: exactly as `requirement.schema.json`.
* `Evidence`: exactly as `evidence.schema.json`.
* **Newest first** means sorted by `started_at` descending, then `run_id` descending.
  **Build order** is `verdict_rules.md` §6.

```ts
type Current = {            // verdict_rules.md §6 "current status"
  status: Status;
  reasons: Reason[];
  build_id: string | null;  // null when status is no_data everywhere
};

type Measurement = {        // one requirement's task in one run, plus that run's verdict
  run_id: string; build_id: string; started_at: string;
  origin: "device" | "synthetic"; target: string;
  samples: number;
  latency_us: { min: number; p50: number; p99: number; max: number } | null;  // null when samples is 0
  jitter_us: number; deadline_misses: number;
  status: Status; reasons: Reason[];
  anomalies: Anomaly[];     // this run's anomalies for this task only
};

type RequirementRow = {
  requirement: Requirement;
  current: Current;
  latest: Measurement | null;  // newest run that measured the task; null if none did
};

type Counts = { pass: number; at_risk: number; fail: number; no_data: number };
```

`current` and `latest` can disagree, and that is correct. `current` is the **build** verdict
(the worst run of the latest build with data). `latest` is the **single newest run**. The
status badge shows `current`. The "latest run" numbers show `latest`.

## Read-only resolvers (function `resolver`)

### `listRequirements({ project?, status? })`

For the Confluence macro, and the dashboard's requirement list.

* `project`: a Jira project key, for example `PULSE`. Keeps requirements whose `jira_issue`
  starts with `PULSE-`. Unlinked requirements (`jira_issue: null`) only appear without a filter.
* `status`: keeps requirements whose `current.status` equals it.

→ `{ requirements: RequirementRow[] }`, sorted by `req_id`.

### `getRequirementStatus({ req_id } | { jira_issue })`

For the Jira issue panel. Pass exactly one of the two. The panel passes its issue key.

→ `RequirementRow`. `not_found` if no requirement has that id or issue.

### `getRequirementHistory({ req_id } | { jira_issue }, limit? )`

For the panel's history chart. `limit` is 1 to 200, default 50.

→
```ts
{
  req_id: string;
  max_latency_us: number;        // the limit line
  max_deadline_misses: number;
  runs: Measurement[];           // the newest `limit` runs that measured the task, OLDEST first (chart order)
  builds: {                      // every build with data for this requirement, in build order
    req_id: string; build_id: string; build_time: string;
    status: Status; reasons: Reason[];
    previous_build_id: string | null; previous_status: Status | null;
    regression: boolean;         // verdict_rules.md §6
  }[];
}
```

### `getRun({ run_id })`

→ `{ run: Evidence, received_at: string, verdicts: RunVerdict[] }`. `verdicts` has one entry per
stored requirement (`verdict_rules.md` §4 shape), sorted by `req_id`, including `no_data`.

### `listRuns({ limit?, build_id? })`

`limit` 1 to 100, default 20. `build_id` keeps that build's runs only.

→ `{ runs: RunRow[] }` newest first, where

```ts
type RunRow = {
  run_id: string; build_id: string; started_at: string; received_at: string;
  origin: "device" | "synthetic"; target: string; qnx_version: string; duration_s: number;
  faults_injected: string[]; anomaly_count: number;
  counts: Counts;   // run verdicts of every stored requirement
};
```

### `listBuilds({ limit? })`

For the dashboard. `limit` 1 to 100, default 20.

→ `{ builds: BuildRow[] }` **newest build first** (reverse build order), where

```ts
type BuildRow = {
  build_id: string; build_time: string;
  run_ids: string[];                 // oldest first
  previous_build_id: string | null;  // the build just before it in build order
  counts: Counts;                    // build verdicts of every stored requirement
  regressions: number;               // requirements that regressed in this build
};
```

The dashboard's "latest build" tiles are `builds[0].counts`.

### `getBuildChanges({ build_id })`

For "what changed in this build".

→
```ts
{
  build_id: string; build_time: string; previous_build_id: string | null;
  changes: {
    req_id: string; title: string; jira_issue: string | null;
    from: { status: Status; build_id: string } | null;  // closest earlier build with data; null = first data
    to: { status: Status; reasons: Reason[] };
    regression: boolean;
  }[];
}
```

`changes` lists requirements whose status in this build differs from their previous status
with data, sorted by `req_id`. A requirement with `no_data` in this build is not listed.
`from` is compared per requirement, so it may name an older build than `previous_build_id`.
`regression` is true when the status got worse. A change from `null` is never a regression.

## Admin resolvers (function `admin-resolver`)

### `getPushConfig()`

→ `{ ingest_url, token, token_source, schema_version }`. This is what the host collector
needs (`PULSE_PUSH_URL`, `PULSE_PUSH_TOKEN`). `token_source` is `"install"` (random token made
on install) or `"forge_variable"` (the `PULSE_TOKEN` override, development only). It creates
the install token if it is missing.

### `rotatePushToken()`

→ same shape, with a new token. The old token stops working at once. `conflict` when
`PULSE_TOKEN` is set, because the override always wins.

## Storage (for reference, not part of the contract)

Forge KVS, keys `run:<run_id>` (`{hash, received_at, evidence}`) and `req:<req_id>`; the push
token is a KVS secret. Verdicts are **not stored**. Every call computes them from runs and
requirements, so editing a requirement updates every screen at once. Each call reads all runs.
That is fine for the demo and hackathon scale (hundreds of runs). Past about 2,000 runs, add
a summary index.
