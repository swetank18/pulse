# pulse-ui

Custom UI for the PULSE Forge app: the Jira issue panel, the Confluence macro and the
project dashboard. One React + TypeScript build serves all three; the screen is chosen
from the Forge module key.

## Run it

```bash
npm install
npm run dev        # browser preview on http://localhost:3000
npm run build      # type check, then write build/ for forge deploy
npm run fixtures   # rebuild the demo dataset in src/mock/fixtures.json
```

Preview options: `?screen=panel|table|dashboard`, `?issue=PULSE-1`, `?mode=dark`, and
`?site=https://your-site.atlassian.net` so table and dashboard rows can open Jira work items.
With no `screen`, the page shows the shared parts on the demo data.

Inside Jira or Confluence, run `npm run build` here before `forge deploy` in `forge-app/`.

## Layout

| Path | What |
|---|---|
| `src/screens/` | The three screens: `IssuePanel`, `RequirementsTable` (Confluence), `Dashboard` |
| `src/api/` | Contract types, the data interface the screens use, and the mock behind it |
| `src/mock/fixtures.json` | Temporary demo data (all runs `origin: synthetic`) |
| `scripts/make-fixtures.mjs` | Builds the demo data; run verdicts come from `forge-app/src/backend/verdict.js` |
| `src/components/` | Status chip, margin ring, history chart, tiles, filters, tips |
| `src/lib/` | Number and date formatting, on-screen words, Forge host detection |
| `src/styles/` | CSS using Atlassian design tokens; no inline styles (Forge CSP) |
| `public/pulse-icon.svg` | Icon for the panel, the macro and the project page |

## Forge modules

One resource, `pulse-ui` (this folder's `build/`), serves every screen:

| Module | Key | Screen |
|---|---|---|
| `jira:issuePanel` | `pulse-issue-panel` | Issue panel |
| `macro` | `pulse-requirements` | Requirements table |
| `jira:projectPage` (layout `blank`) | `pulse-dashboard` | Dashboard |

## Notes

- The demo data is temporary. It is replaced by `demo-data/` and, in Phase 2, by the
  Forge resolvers listed in `contracts/resolvers.md`.
- Reason and status words follow `contracts/verdict_rules.md`.
- `@forge/bridge` is only loaded inside Forge; importing it in a normal browser tab throws.
