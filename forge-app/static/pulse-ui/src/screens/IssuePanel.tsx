// Screen 1: Jira issue panel (UI-BUILD section 4.1). Five blocks:
// header, margin ring, latest run, history, drift note + agent button.

import { useEffect, useState } from 'react';
import type { HistoryPoint, PulseApi, RequirementStatus } from '../api/pulseApi';
import { HistoryChart } from '../components/HistoryChart';
import { MarginRing } from '../components/MarginRing';
import { StatusChip } from '../components/StatusChip';
import { Button, DemoTag, InfoTip, Section } from '../components/bits';
import { IconSparkle, IconWarning } from '../components/icons';
import { ErrorState, LoadingState } from '../components/states';
import { atRiskFromUs, formatCount, formatDateTime, formatTarget, formatUs } from '../lib/format';
import { REASON_TEXT, TIPS, lastRunsText, ownerText } from '../lib/words';

interface Props {
  api: PulseApi;
  issueKey: string | null;
  timeZone?: string;
}

type Load =
  | { kind: 'loading' }
  | { kind: 'not-linked' }
  | { kind: 'error' }
  | { kind: 'ready'; status: RequirementStatus; history: HistoryPoint[] };

export function IssuePanel({ api, issueKey, timeZone }: Props) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    async function run() {
      try {
        const requirement = issueKey ? await api.findRequirementByIssue(issueKey) : null;
        if (!requirement) {
          if (!cancelled) setLoad({ kind: 'not-linked' });
          return;
        }
        const [status, history] = await Promise.all([
          api.getRequirementStatus(requirement.req_id),
          api.getRequirementHistory(requirement.req_id, 10),
        ]);
        if (!cancelled) setLoad({ kind: 'ready', status, history });
      } catch {
        if (!cancelled) setLoad({ kind: 'error' });
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [api, issueKey]);

  if (load.kind === 'loading') return <LoadingState text="Loading PULSE timing evidence…" />;
  if (load.kind === 'error')
    return (
      <ErrorState
        text="PULSE couldn't load the timing evidence for this work item."
        action="Refresh the page. If it keeps happening, ask your Jira admin to check that the PULSE app is installed."
      />
    );
  if (load.kind === 'not-linked')
    return <p className="panel-not-linked subtle">This work item isn't linked to a PULSE timing requirement.</p>;

  const { status, history } = load;
  const { requirement: req, current, latest_run: run, anomalies, latest_build: newest } = status;
  const synthetic = run?.origin === 'synthetic' || history.some((p) => p.origin === 'synthetic');
  const reasonLine = current.reasons.length
    ? current.reasons.map((r) => REASON_TEXT[r]).join(' · ')
    : 'Within the limit, with margin to spare';
  const missedLatest =
    newest !== null && newest.status === 'no_data' && current.build_id !== null && current.build_id !== newest.build_id;
  const task = run?.task;
  const charted = history.filter((p) => p.max_us !== null).length;

  return (
    <main className="panel">
      {/* 1. Header */}
      <section className="block panel-head">
        <div className="panel-title-row">
          <h2 className="panel-title">
            <span className="mono panel-req">{req.req_id}</span>
            <span className="panel-sep" aria-hidden="true">
              ·
            </span>
            <span>{req.title}</span>
          </h2>
          {synthetic && <DemoTag />}
        </div>
        <div className="panel-status-row">
          <StatusChip status={current.status} />
          <span className="panel-reason">{reasonLine}</span>
        </div>
        {missedLatest && (
          <p className="panel-note subtle">
            Not measured in the latest build <span className="mono">{newest.build_id}</span>. Showing build{' '}
            <span className="mono">{current.build_id}</span>.
          </p>
        )}
        <p className="panel-facts subtle">
          <span>
            Task <span className="mono">{req.task_id}</span>
          </span>
          <span>Limit {formatUs(req.max_latency_us)}</span>
          <span>
            {req.max_deadline_misses === 0
              ? 'No deadline misses allowed'
              : `${formatCount(req.max_deadline_misses)} ${req.max_deadline_misses === 1 ? 'miss' : 'misses'} allowed`}
          </span>
        </p>
        <p className="panel-owner subtle">Owner: {ownerText(req)}</p>
      </section>

      {/* 2. Margin */}
      <Section title="Margin">
        <div className="panel-margin">
          <MarginRing
            valueUs={current.worst_case_us}
            limitUs={req.max_latency_us}
            marginPct={req.at_risk_margin_pct}
            status={current.status}
          />
          <dl className="panel-margin-facts">
            <div>
              <dt className="subtle">Measured worst case</dt>
              <dd className="num">{formatUs(current.worst_case_us)}</dd>
            </div>
            <div>
              <dt className="subtle">Limit</dt>
              <dd className="num">{formatUs(req.max_latency_us)}</dd>
            </div>
            <div>
              <dt className="subtle">At risk from</dt>
              <dd className="num">
                {formatUs(atRiskFromUs(req.max_latency_us, req.at_risk_margin_pct))}{' '}
                <span className="subtlest">({100 - req.at_risk_margin_pct}% of limit)</span>
              </dd>
            </div>
          </dl>
        </div>
      </Section>

      {/* 3. Latest run */}
      <Section
        title="Latest run"
        aside={
          run ? (
            <>
              <span className="mono">{run.build_id}</span> · {formatTarget(run.target)} ·{' '}
              {formatDateTime(run.started_at, timeZone)}
            </>
          ) : undefined
        }
      >
        {task ? (
          <>
            <dl className="metrics">
              <div className="metric">
                <dt>
                  Worst case <InfoTip label="Worst case" text={TIPS.worstCase} />
                </dt>
                <dd className="num">{formatUs(task.latency_us?.max)}</dd>
              </div>
              <div className="metric">
                <dt>
                  p99 <InfoTip label="p99" text={TIPS.p99} />
                </dt>
                <dd className="num">{formatUs(task.latency_us?.p99)}</dd>
              </div>
              <div className="metric">
                <dt>
                  Jitter <InfoTip label="Jitter" text={TIPS.jitter} />
                </dt>
                <dd className="num">{task.latency_us ? formatUs(task.jitter_us) : '–'}</dd>
              </div>
              <div className="metric">
                <dt>Misses</dt>
                <dd className="num">
                  {formatCount(task.deadline_misses)}
                  <span className="metric-of subtlest">
                    {req.max_deadline_misses === 0 ? ' · none allowed' : ` of ${formatCount(req.max_deadline_misses)} allowed`}
                  </span>
                </dd>
              </div>
            </dl>
            {!task.latency_us && (
              <p className="panel-run-note subtle">{REASON_TEXT.no_samples}, so there are no timing numbers.</p>
            )}
          </>
        ) : (
          <p className="subtle">No run has measured this task yet.</p>
        )}
      </Section>

      {/* 4. History */}
      <Section title="History" aside={charted ? `Worst case, ${lastRunsText(charted)}` : undefined}>
        <HistoryChart points={history} limitUs={req.max_latency_us} timeZone={timeZone} />
      </Section>

      {/* 5. Drift note + agent */}
      <section className="block panel-foot">
        {anomalies.length > 0 ? (
          <p className="panel-drift">
            <IconWarning size={18} />
            <span>{anomalies[0].message}</span>
          </p>
        ) : (
          <span />
        )}
        {/* Wired to the Rovo agent in Phase 3 (Dev 3's agent). */}
        <Button variant="primary" icon={<IconSparkle size={16} />}>
          Ask PULSE agent
        </Button>
      </section>
    </main>
  );
}
