// Screen 2: Confluence macro (UI-BUILD section 4.2). Four blocks:
// title + latest build, status filter, table (worst first), hint.

import { useEffect, useState } from 'react';
import type { BuildSummary, PulseApi, RequirementRow } from '../api/pulseApi';
import type { Status } from '../api/types';
import { StatusChip } from '../components/StatusChip';
import { DemoTag, FilterChips } from '../components/bits';
import { IconArrowRight } from '../components/icons';
import { ErrorState, LoadingState } from '../components/states';
import { formatDateTime, formatUs } from '../lib/format';
import { openIssue } from '../lib/host';
import { STATUS_RANK, STATUS_WORD, ownerText } from '../lib/words';

interface Props {
  api: PulseApi;
  projectKey: string;
  siteUrl: string | null;
  timeZone?: string;
}

type Load =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; rows: RequirementRow[]; latest: BuildSummary | null };

const ORDER: Status[] = ['pass', 'at_risk', 'fail', 'no_data'];

export function RequirementsTable({ api, projectKey, siteUrl, timeZone }: Props) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.listRequirements(projectKey), api.listBuilds(1)])
      .then(([rows, builds]) => {
        if (!cancelled) setLoad({ kind: 'ready', rows, latest: builds.builds[0] ?? null });
      })
      .catch(() => {
        if (!cancelled) setLoad({ kind: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [api, projectKey]);

  if (load.kind === 'loading') return <LoadingState text="Loading PULSE timing requirements…" />;
  if (load.kind === 'error')
    return (
      <ErrorState
        text="PULSE couldn't load the timing requirements."
        action="Refresh the page. If it keeps happening, ask your admin to check that the PULSE app is installed."
      />
    );

  const { rows, latest } = load;
  const synthetic = rows.some((r) => r.origin === 'synthetic');
  const count = (s: Status) => rows.filter((r) => r.current.status === s).length;
  const sorted = [...rows].sort(
    (a, b) =>
      STATUS_RANK[a.current.status] - STATUS_RANK[b.current.status] ||
      a.requirement.req_id.localeCompare(b.requirement.req_id),
  );
  const shown = sorted.filter((r) => filter === 'all' || r.current.status === filter);

  return (
    <main className="reqtable">
      {/* 1. Title + latest build */}
      <header className="reqtable-head">
        <div>
          <h2 className="reqtable-title">PULSE · Timing requirements</h2>
          {latest && (
            <p className="subtle">
              Latest build <span className="mono">{latest.build_id}</span> ·{' '}
              {formatDateTime(latest.started_at, timeZone)}
            </p>
          )}
        </div>
        {synthetic && <DemoTag />}
      </header>

      {rows.length === 0 ? (
        <p className="reqtable-empty subtle">
          No requirements or runs yet. Demo data loads when PULSE is installed, and real results appear after the
          first test run.
        </p>
      ) : (
        <>
          {/* 2. Status filter */}
          <FilterChips
            label="Show requirements by status"
            value={filter}
            onChange={setFilter}
            options={[
              { key: 'all', label: 'All', count: rows.length },
              ...ORDER.map((s) => ({ key: s, label: STATUS_WORD[s], count: count(s), status: s })),
            ]}
          />

          {/* 3. Table */}
          <div className="reqtable-scroll">
            <table className="reqtable-table">
              <caption className="visually-hidden">
                Timing requirements, worst status first. {shown.length} shown.
              </caption>
              <thead>
                <tr>
                  <th scope="col">ID</th>
                  <th scope="col">Title</th>
                  <th scope="col" className="num-col">
                    Limit
                  </th>
                  <th scope="col" className="num-col">
                    Worst case
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col" className="owner-col">
                    Owner
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map(({ requirement: req, current }) => {
                  const issue = req.jira_issue;
                  const open = issue ? () => void openIssue(siteUrl, issue) : undefined;
                  return (
                    <tr key={req.req_id} className={issue ? 'is-linked' : 'is-unlinked'} onClick={open}>
                      <td className="mono reqtable-id">{req.req_id}</td>
                      <td>
                        <span className="reqtable-name">{req.title}</span>
                        {issue ? (
                          <button
                            type="button"
                            className="reqtable-issue"
                            onClick={(e) => {
                              e.stopPropagation();
                              open?.();
                            }}
                            aria-label={`Open ${issue} in Jira: ${req.title}`}
                          >
                            {issue}
                            <IconArrowRight size={12} />
                          </button>
                        ) : (
                          <span className="reqtable-issue reqtable-issue--none">Not linked</span>
                        )}
                      </td>
                      <td className="num num-col">{formatUs(req.max_latency_us)}</td>
                      <td className="num num-col">{formatUs(current.worst_case_us)}</td>
                      <td>
                        <StatusChip status={current.status} size="small" />
                      </td>
                      <td className="owner-col subtle">{ownerText(req)}</td>
                    </tr>
                  );
                })}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={6} className="reqtable-none subtle">
                      No requirements in “{STATUS_WORD[filter as Status]}” right now.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* 4. Hint */}
          <p className="reqtable-hint subtlest">Click a row to open its Jira work item.</p>
        </>
      )}
    </main>
  );
}
