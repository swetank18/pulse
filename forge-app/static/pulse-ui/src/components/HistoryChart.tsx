import { useEffect, useState, type KeyboardEvent } from 'react';
import type { HistoryPoint } from '../api/pulseApi';
import { formatDateTime, formatTarget, formatUs } from '../lib/format';
import { STATUS_WORD, lastRunsText } from '../lib/words';
import { StatusChip } from './StatusChip';

interface Props {
  points: HistoryPoint[];
  limitUs: number;
  timeZone?: string;
}

type Measured = HistoryPoint & { max_us: number };

const W = 560;
const H = 200;
const PAD = { left: 64, right: 20, top: 24, bottom: 36 };

function niceCeil(value: number): number {
  const exp = 10 ** Math.floor(Math.log10(value));
  const steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  const step = steps.find((s) => s * exp >= value) ?? 10;
  return step * exp;
}

/**
 * Worst case latency per run, oldest left, with the limit as a dashed line.
 * Hover, click or use the arrow keys to see one run's details under the chart.
 */
export function HistoryChart({ points, limitUs, timeZone }: Props) {
  const measured = points.filter((p): p is Measured => p.max_us !== null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const active = hovered ?? pinned;

  // New data (another requirement) clears the selection.
  useEffect(() => {
    setHovered(null);
    setPinned(null);
  }, [points]);

  const highest = Math.max(limitUs * 1.15, ...measured.map((p) => p.max_us * 1.08));
  const yMax = niceCeil(highest);
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (measured.length <= 1 ? plotW / 2 : (i / (measured.length - 1)) * plotW);
  const y = (us: number) => PAD.top + plotH - (us / yMax) * plotH;
  const tickY = PAD.top + plotH + 18;

  if (!measured.length) {
    return (
      <p className="history-empty subtle">No timing numbers yet. Points appear after a run measures this task.</p>
    );
  }

  const summary =
    measured.length === 1
      ? `Worst case latency for the last run: ${formatUs(measured[0].max_us)}. Limit ${formatUs(limitUs)}.`
      : `Worst case latency for the ${lastRunsText(measured.length)}, from ${formatUs(measured[0].max_us)} to ${formatUs(
          measured[measured.length - 1].max_us,
        )}. Limit ${formatUs(limitUs)}. Use the left and right arrow keys to read each run.`;

  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const last = measured.length - 1;
    let next: number;
    if (e.key === 'ArrowLeft') next = pinned === null ? last : Math.max(0, pinned - 1);
    else if (e.key === 'ArrowRight') next = pinned === null ? last : Math.min(last, pinned + 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    else if (e.key === 'Escape') {
      setPinned(null);
      return;
    } else return;
    e.preventDefault();
    setPinned(next);
  };

  const selected = active === null ? null : measured[active];

  return (
    <figure className="history">
      <svg
        className="history-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="group"
        aria-label={summary}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onMouseLeave={() => setHovered(null)}
      >
        <line className="history-axis" x1={PAD.left} y1={PAD.top + plotH} x2={W - PAD.right} y2={PAD.top + plotH} />
        <text className="history-label" x={PAD.left - 10} y={PAD.top + plotH + 4} textAnchor="end">
          0
        </text>
        <line className="history-limit" x1={PAD.left} y1={y(limitUs)} x2={W - PAD.right} y2={y(limitUs)} />
        <text className="history-label" x={PAD.left - 10} y={y(limitUs) + 4} textAnchor="end">
          {formatUs(limitUs)}
        </text>
        <text className="history-limit-label" x={W - PAD.right} y={y(limitUs) - 7} textAnchor="end">
          limit
        </text>
        {active !== null && selected && (
          <line className="history-guide" x1={x(active)} y1={PAD.top} x2={x(active)} y2={PAD.top + plotH} />
        )}
        {measured.length > 1 && (
          <polyline className="history-line" points={measured.map((p, i) => `${x(i)},${y(p.max_us)}`).join(' ')} />
        )}
        {measured.map((p, i) => (
          <g
            key={p.run_id}
            className={`history-point status-${p.status} ${active === i ? 'is-active' : ''} ${pinned === i ? 'is-pinned' : ''}`}
            onMouseEnter={() => setHovered(i)}
            onClick={() => setPinned(pinned === i ? null : i)}
          >
            <circle className="history-hit" cx={x(i)} cy={y(p.max_us)} r={16} />
            <circle className="history-dot" cx={x(i)} cy={y(p.max_us)} r={active === i ? 7.5 : 5.5}>
              <title>{`Build ${p.build_id} · ${formatTarget(p.target)} · ${formatUs(p.max_us)} · ${STATUS_WORD[p.status]}`}</title>
            </circle>
            <text className="history-tick" x={x(i)} y={tickY} textAnchor="middle">
              {p.build_id.slice(0, 5)}
            </text>
            {!p.target.startsWith('qemu') && (
              <text className="history-tick history-tick--target" x={x(i)} y={tickY + 13} textAnchor="middle">
                {formatTarget(p.target)}
              </text>
            )}
          </g>
        ))}
      </svg>

      <figcaption className="history-detail" aria-live="polite">
        {selected ? (
          <>
            <StatusChip status={selected.status} size="small" />
            <span className="history-detail-main num">{formatUs(selected.max_us)}</span>
            <span className="subtle">worst case</span>
            {selected.p99_us !== null && (
              <span className="subtle num">· p99 {formatUs(selected.p99_us)}</span>
            )}
            <span className="history-detail-meta subtlest">
              <span className="mono">{selected.build_id}</span> · {formatTarget(selected.target)} ·{' '}
              {formatDateTime(selected.started_at, timeZone)}
            </span>
          </>
        ) : (
          <span className="subtlest">Hover or click a point to see that run. Arrow keys work too.</span>
        )}
      </figcaption>
    </figure>
  );
}
