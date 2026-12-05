import type { Status } from '../api/types';
import { formatUs, percentOf } from '../lib/format';
import { STATUS_WORD } from '../lib/words';

interface Props {
  /** Measured worst case in µs; null when the task was not measured. */
  valueUs: number | null;
  limitUs: number;
  marginPct: number;
  status: Status;
  size?: number;
}

const STROKE = 14;

/**
 * Margin as a growth ring: fills clockwise from the top to worst case / limit,
 * in the status colour. A tick marks where "at risk" begins.
 */
export function MarginRing({ valueUs, limitUs, marginPct, status, size = 168 }: Props) {
  const c = size / 2;
  const r = c - STROKE / 2 - 2;
  const circumference = 2 * Math.PI * r;
  const pct = valueUs === null ? null : percentOf(valueUs, limitUs);
  const filled = valueUs === null ? 0 : Math.min(valueUs / limitUs, 1) * circumference;

  // Tick at the start of the at-risk zone, e.g. 80% of the limit.
  const threshold = (100 - marginPct) / 100;
  const angle = threshold * 2 * Math.PI - Math.PI / 2;
  const inner = r - STROKE / 2 - 3;
  const outer = r + STROKE / 2 + 1;

  const label =
    valueUs === null
      ? `No worst case measured. Limit ${formatUs(limitUs)}. ${STATUS_WORD[status]}.`
      : `Worst case ${formatUs(valueUs)} is ${pct}% of the ${formatUs(limitUs)} limit. ${STATUS_WORD[status]}.`;

  return (
    <svg
      className={`ring status-${status}`}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
    >
      {/* faint inner growth rings: decoration only */}
      <g className="ring-grain" aria-hidden="true">
        <circle cx={c} cy={c} r={r - STROKE - 6} />
        <circle cx={c} cy={c} r={r - STROKE - 14} />
        <circle cx={c} cy={c} r={r - STROKE - 22} />
      </g>
      <circle className="ring-track" cx={c} cy={c} r={r} strokeWidth={STROKE} />
      {filled > 0 && (
        <circle
          className="ring-fill"
          cx={c}
          cy={c}
          r={r}
          strokeWidth={STROKE}
          strokeDasharray={`${filled} ${circumference}`}
          transform={`rotate(-90 ${c} ${c})`}
        />
      )}
      {marginPct > 0 && marginPct < 100 && (
        <line
          className="ring-tick"
          x1={c + inner * Math.cos(angle)}
          y1={c + inner * Math.sin(angle)}
          x2={c + outer * Math.cos(angle)}
          y2={c + outer * Math.sin(angle)}
        />
      )}
      <text className="ring-value" x={c} y={c + 2} textAnchor="middle">
        {pct === null ? '–' : `${pct}%`}
      </text>
      <text className="ring-caption" x={c} y={c + 22} textAnchor="middle">
        {pct === null ? (status === 'no_data' ? 'no data' : 'no timing') : 'of limit'}
      </text>
    </svg>
  );
}
