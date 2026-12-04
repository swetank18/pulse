// Screen 3: project dashboard, a tab next to Summary / List / Board (UI-BUILD section 4.3).
// Four blocks: title, build tiles, builds list, what changed. Picking a build on the
// left updates its tiles and changes on the right.

import { useEffect, useState } from 'react';
import type { BuildChange, BuildRequirement, BuildSummary, PulseApi } from '../api/pulseApi';
import type { Status } from '../api/types';
import { StatusChip } from '../components/StatusChip';
import { Button, DemoTag, Section, StatTile } from '../components/bits';
import { IconArrowRight, IconTrendDown, IconTrendUp, StatusIcon } from '../components/icons';
import { ErrorState, LoadingState } from '../components/states';
import { formatCount, formatDateTime, formatShortDate, formatUs } from '../lib/format';
import { openIssue } from '../lib/host';
import { STATUS_WORD, reasonsText } from '../lib/words';

interface Props {
  api: PulseApi;
  projectKey: string;
  siteUrl: string | null;
  timeZone?: string;
}

const PAGE = 10;
const ORDER: Status[] = ['pass', 'at_risk', 'fail', 'no_data'];

interface Detail {
  buildId: string;
  changes: BuildChange[];
  requirements: BuildRequirement[];
}

export function Dashboard({ api, projectKey, siteUrl, timeZone }: Props) {
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading');
  const [builds, setBuilds] = useState<BuildSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [tile, setTile] = useState<Status | null>(null);
  const [moreError, setMoreError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .listBuilds(PAGE)
      .then((page) => {
        if (cancelled) return;
        setBuilds(page.builds);
        setTotal(page.total);
        setSelectedId(page.builds[0]?.build_id ?? null);
        setState('ready');
      })
      .catch(() => !cancelled && setState('error'));
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    setTile(null);
    Promise.all([api.getBuildChanges(selectedId), api.listBuildRequirements(selectedId)])
      .then(([changes, requirements]) => {
        if (!cancelled) setDetail({ buildId: selectedId, changes, requirements });
      })
      .catch(() => !cancelled && setState('error'));
    return () => {
      cancelled = true;
    };
  }, [api, selectedId]);

  const showMore = () => {
    setMoreError(false);
    api
      .listBuilds(PAGE, builds.length)
      .then((page) => {
        setBuilds((prev) => [...prev, ...page.builds]);
        setTotal(page.total);
      })
      .catch(() => setMoreError(true));
  };

  if (state === 'loading') return <LoadingState text="Loading PULSE builds…" />;
  if (state === 'error')
    return (
      <ErrorState
        text="PULSE couldn't load the build results."
        action="Refresh the page. If it keeps happening, ask your Jira admin to check that the PULSE app is installed."
      />
    );

  const synthetic = builds.some((b) => b.origin === 'synthetic');
  const selected = builds.find((b) => b.build_id === selectedId) ?? null;
  const isLatest = selected !== null && selected.build_id === builds[0]?.build_id;
  const isOldest = selected !== null && builds.length === total && selected.build_id === builds[builds.length - 1]?.build_id;
  const ready = detail !== null && detail.buildId === selectedId ? detail : null;
  const open = (issue: string | null) => (issue ? () => void openIssue(siteUrl, issue) : undefined);
  // Each requirement is compared with its own closest earlier build with data (contract
  // section 6), so the builds can differ per row. One shared build goes in the header.
  const comparedWith = ready ? [...new Set(ready.changes.map((c) => c.compared_with))] : [];
  const perRowCompare = comparedWith.length > 1;
  const changesAside = perRowCompare
    ? 'vs each one’s previous build'
    : comparedWith.length === 1
      ? `vs build ${comparedWith[0]}`
      : undefined;

  return (
    <main className="dash">
      {/* 1. Title */}
      <header className="dash-head">
        <div>
          <h2 className="dash-title">PULSE · Timing dashboard</h2>
          <p className="subtle">
            Project <span className="mono">{projectKey}</span> · {formatCount(total)}{' '}
            {total === 1 ? 'build' : 'builds'} measured
          </p>
        </div>
        {synthetic && <DemoTag />}
      </header>

      {builds.length === 0 ? (
        <p className="subtle dash-empty">
          No runs yet. Demo data loads when PULSE is installed, and real results appear after the first test run.
        </p>
      ) : (
        <div className="dash-grid">
          {/* 3. Builds, newest first */}
          <Section title="Builds" aside="Newest first">
            <ol className="build-list" aria-label="Builds, newest first. Pick one to see its results.">
              {builds.map((b) => (
                <li key={b.build_id}>
                  <button
                    type="button"
                    className={`build-row ${b.build_id === selectedId ? 'is-selected' : ''}`}
                    aria-current={b.build_id === selectedId ? 'true' : undefined}
                    title={formatDateTime(b.started_at, timeZone)}
                    onClick={() => setSelectedId(b.build_id)}
                  >
                    <span className="mono build-id">{b.build_id}</span>
                    <span className="subtle build-date">{formatShortDate(b.started_at, timeZone)}</span>
                    <span className="visually-hidden">{countsLabel(b)}</span>
                    <span className="build-counts" aria-hidden="true">
                      {ORDER.filter((s) => b.counts[s] > 0).map((s) => (
                        <span key={s} className={`build-count status-${s}`}>
                          <StatusIcon status={s} size={12} />
                          {formatCount(b.counts[s])}
                        </span>
                      ))}
                    </span>
                    <span className="build-marker">
                      {b.worse > 0 ? (
                        <span className="marker marker--worse">
                          <IconTrendDown size={12} />
                          {b.worse} worse
                        </span>
                      ) : b.better > 0 ? (
                        <span className="marker marker--better">
                          <IconTrendUp size={12} />
                          {b.better} better
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            {builds.length < total && (
              <div className="build-more">
                <Button onClick={showMore}>Show {Math.min(PAGE, total - builds.length)} older builds</Button>
                {moreError && <span className="subtle">Couldn't load older builds. Try again.</span>}
              </div>
            )}
          </Section>

          <div className="dash-detail">
            {/* 2. Tiles for the selected build */}
            <Section
              title="Selected build"
              aside={
                selected ? (
                  <>
                    <span className="mono">{selected.build_id}</span> · {formatDateTime(selected.started_at, timeZone)}
                    {isLatest && <span className="latest-tag">Latest</span>}
                  </>
                ) : undefined
              }
            >
              {selected && (
                <div className="tiles">
                  {ORDER.map((s) => (
                    <StatTile
                      key={s}
                      status={s}
                      count={selected.counts[s]}
                      selected={tile === s}
                      onClick={() => setTile(tile === s ? null : s)}
                    />
                  ))}
                </div>
              )}
              {tile === null ? (
                <p className="dash-hint subtlest">Click a tile to see which requirements it counts.</p>
              ) : ready ? (
                <ul className="dash-list">
                  {ready.requirements
                    .filter((r) => r.status === tile)
                    .map((r) => (
                      <li key={r.req_id}>
                        <button type="button" className="dash-row" onClick={open(r.jira_issue)} disabled={!r.jira_issue}>
                          <span className="dash-row-main">
                            <span className="dash-row-title">{r.title}</span>
                            <span className="dash-row-sub" title={reasonsText(r.reasons) || undefined}>
                              <span className="mono">{r.req_id}</span> · {reasonsText(r.reasons) || 'Within the limit'}
                            </span>
                          </span>
                          <span className="num subtle">{formatUs(r.worst_case_us)}</span>
                          <span className="dash-row-issue">{r.jira_issue ?? 'Not linked'}</span>
                        </button>
                      </li>
                    ))}
                  {ready.requirements.every((r) => r.status !== tile) && (
                    <li className="subtle dash-none">No requirements in “{STATUS_WORD[tile]}” in this build.</li>
                  )}
                </ul>
              ) : (
                <LoadingState text="Loading requirements…" />
              )}
            </Section>

            {/* 4. What changed */}
            <Section title="What changed" aside={changesAside}>
              {!ready ? (
                <LoadingState text="Loading changes…" />
              ) : ready.changes.length === 0 ? (
                <p className="subtle dash-none">
                  {isOldest
                    ? 'This is the first build, so there is nothing to compare it with.'
                    : 'No requirement changed status compared with the build before.'}
                </p>
              ) : (
                <ul className="dash-list">
                  {ready.changes.map((c) => (
                    <li key={c.req_id}>
                      <button type="button" className="dash-row change-row" onClick={open(c.jira_issue)} disabled={!c.jira_issue}>
                        <span className={`change-dir change-dir--${c.direction}`}>
                          {c.direction === 'worse' ? <IconTrendDown size={14} /> : <IconTrendUp size={14} />}
                          {c.direction === 'worse' ? 'Worse' : 'Better'}
                        </span>
                        <span className="dash-row-main">
                          <span className="dash-row-title">{c.title}</span>
                          <span className="dash-row-sub">
                            <span className="mono">{c.req_id}</span>
                            {perRowCompare && (
                              <>
                                {' '}
                                · vs <span className="mono">{c.compared_with}</span>
                              </>
                            )}
                          </span>
                        </span>
                        <span className="change-flow">
                          <StatusChip status={c.from} size="small" />
                          <IconArrowRight size={12} />
                          <StatusChip status={c.to} size="small" />
                        </span>
                        <span className="dash-row-issue">{c.jira_issue ?? 'Not linked'}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        </div>
      )}
    </main>
  );
}

function countsLabel(b: BuildSummary): string {
  return ORDER.filter((s) => b.counts[s] > 0)
    .map((s) => `${b.counts[s]} ${STATUS_WORD[s].toLowerCase()}`)
    .join(', ');
}
