// Step 1 check page: every shared part, fed by the mock data, in light or dark.
// Only reachable in the browser preview (and as a fallback screen).

import { useEffect, useState } from 'react';
import { mockApi } from '../api/mockApi';
import type { BuildRequirement, BuildSummary, HistoryPoint, RequirementRow } from '../api/pulseApi';
import type { Status } from '../api/types';
import { HistoryChart } from '../components/HistoryChart';
import { MarginRing } from '../components/MarginRing';
import { StatusChip } from '../components/StatusChip';
import { Button, DemoTag, FilterChips, InfoTip, Section, StatTile } from '../components/bits';
import { IconSparkle } from '../components/icons';
import { formatShortDate, formatUs } from '../lib/format';
import { STATUS_RANK, TIPS, reasonsText } from '../lib/words';

const STATUSES: Status[] = ['pass', 'at_risk', 'fail', 'no_data'];

async function switchMode(mode: 'light' | 'dark') {
  const { setGlobalTheme } = await import('@atlaskit/tokens/set-global-theme');
  await setGlobalTheme({ colorMode: mode, light: 'light', dark: 'dark', spacing: 'spacing', typography: 'typography', shape: 'shape' });
}

export function Gallery() {
  const [mode, setMode] = useState<'light' | 'dark'>(
    new URLSearchParams(window.location.search).get('mode') === 'dark' ? 'dark' : 'light',
  );
  const [rows, setRows] = useState<RequirementRow[]>([]);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [builds, setBuilds] = useState<BuildSummary[]>([]);
  const [filter, setFilter] = useState('all');
  const [buildRows, setBuildRows] = useState<BuildRequirement[]>([]);
  const [tile, setTile] = useState<Status | null>(null);

  useEffect(() => {
    void switchMode(mode);
  }, [mode]);

  useEffect(() => {
    void mockApi.listRequirements('PULSE').then(setRows);
    void mockApi.getRequirementHistory('REQ-BRK-001', 10).then(setHistory);
    void mockApi.listBuilds(10).then((r) => setBuilds(r.builds));
  }, []);

  const latest = builds[0];

  useEffect(() => {
    if (latest) void mockApi.listBuildRequirements(latest.build_id).then(setBuildRows);
  }, [latest]);
  const sorted = [...rows].sort(
    (a, b) =>
      STATUS_RANK[a.current.status] - STATUS_RANK[b.current.status] ||
      a.requirement.req_id.localeCompare(b.requirement.req_id),
  );
  const count = (s: Status) => rows.filter((r) => r.current.status === s).length;

  return (
    <main className="gallery">
      <header className="gallery-head">
        <div>
          <h1 className="gallery-title">PULSE UI parts</h1>
          <p className="subtle">Step 1 check page. Shared parts on the temporary demo data.</p>
        </div>
        <div className="gallery-actions">
          <DemoTag />
          <Button onClick={() => setMode(mode === 'light' ? 'dark' : 'light')}>
            {mode === 'light' ? 'Switch to dark' : 'Switch to light'}
          </Button>
        </div>
      </header>

      <Section title="Status chips" aside="Colour + icon + word">
        <div className="gallery-row">
          {STATUSES.map((s) => (
            <StatusChip key={s} status={s} />
          ))}
          {STATUSES.map((s) => (
            <StatusChip key={`${s}-small`} status={s} size="small" />
          ))}
        </div>
      </Section>

      <Section title="Margin ring" aside="Limit 2.00 ms · at risk from 80%">
        <div className="gallery-row gallery-row--wide">
          <figure className="gallery-figure">
            <MarginRing valueUs={1040} limitUs={2000} marginPct={20} status="pass" />
            <figcaption>On track · {formatUs(1040)}</figcaption>
          </figure>
          <figure className="gallery-figure">
            <MarginRing valueUs={1700} limitUs={2000} marginPct={20} status="at_risk" />
            <figcaption>At risk · {formatUs(1700)}</figcaption>
          </figure>
          <figure className="gallery-figure">
            <MarginRing valueUs={2440} limitUs={2000} marginPct={20} status="fail" />
            <figcaption>Fail · {formatUs(2440)}</figcaption>
          </figure>
          <figure className="gallery-figure">
            <MarginRing valueUs={null} limitUs={2000} marginPct={20} status="no_data" />
            <figcaption>No data</figcaption>
          </figure>
        </div>
      </Section>

      <Section title="History" aside="REQ-BRK-001 · worst case, last 10 runs">
        <HistoryChart points={history} limitUs={2000} />
      </Section>

      <Section
        title="Latest build tiles"
        aside={latest ? `Build ${latest.build_id} · ${formatShortDate(latest.started_at)}` : 'Loading builds…'}
      >
        {latest && (
          <div className="tiles">
            {STATUSES.map((s) => (
              <StatTile
                key={s}
                status={s}
                count={latest.counts[s]}
                selected={tile === s}
                onClick={() => setTile(tile === s ? null : s)}
              />
            ))}
          </div>
        )}
        {tile === null ? (
          <p className="gallery-hint subtlest">Click a tile to see which requirements it counts.</p>
        ) : (
          <ul className="gallery-list">
            {buildRows
              .filter((r) => r.status === tile)
              .map((r) => (
                <li key={r.req_id}>
                  <span className="mono">{r.req_id}</span>
                  <span>{r.title}</span>
                  <span className="num">{formatUs(r.worst_case_us)}</span>
                  <StatusChip status={r.status} size="small" />
                  <span className="subtlest">{reasonsText(r.reasons) || 'Within limits'}</span>
                </li>
              ))}
          </ul>
        )}
      </Section>

      <Section title="Filter chips and current status" aside="Worst first, then ID">
        <FilterChips
          label="Filter requirements by status"
          value={filter}
          onChange={setFilter}
          options={[
            { key: 'all', label: 'All', count: rows.length },
            ...STATUSES.map((s) => ({
              key: s,
              label: { pass: 'On track', at_risk: 'At risk', fail: 'Fail', no_data: 'No data' }[s],
              count: count(s),
              status: s,
            })),
          ]}
        />
        <ul className="gallery-list">
          {sorted
            .filter((r) => filter === 'all' || r.current.status === filter)
            .map((r) => (
              <li key={r.requirement.req_id}>
                <span className="mono">{r.requirement.req_id}</span>
                <span>{r.requirement.title}</span>
                <span className="num">{formatUs(r.current.worst_case_us)}</span>
                <StatusChip status={r.current.status} size="small" />
                <span className="subtlest">{reasonsText(r.current.reasons) || 'Within limits'}</span>
              </li>
            ))}
        </ul>
      </Section>

      <Section title="Tips, numbers and buttons">
        <div className="gallery-row">
          <span>
            p99 <InfoTip label="p99" text={TIPS.p99} />
          </span>
          <span>
            Jitter <InfoTip label="Jitter" text={TIPS.jitter} />
          </span>
          <span className="num subtle">
            {[180, 999, 1000, 1700, 41200, 100000, 1234567].map((n) => formatUs(n)).join(' · ')}
          </span>
        </div>
        <div className="gallery-row">
          <Button variant="primary" icon={<IconSparkle size={16} />}>
            Ask PULSE agent
          </Button>
          <Button>Show more</Button>
        </div>
      </Section>
    </main>
  );
}
