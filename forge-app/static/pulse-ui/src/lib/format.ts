// Number, date and target formatting. Every number on screen carries a unit.

/** Under 1000 µs: whole µs. From 1000 µs: ms with 3 significant figures. */
export function formatUs(us: number | null | undefined): string {
  if (us === null || us === undefined) return '–';
  if (us < 1000) return `${Math.round(us)} µs`;
  const ms = us / 1000;
  if (ms >= 1000) return `${Math.round(ms).toLocaleString('en-GB')} ms`;
  const rounded = Number(ms.toPrecision(3));
  if (rounded >= 1000) return `${Math.round(rounded).toLocaleString('en-GB')} ms`;
  const decimals = Math.max(0, 2 - Math.floor(Math.log10(rounded)));
  return `${rounded.toFixed(decimals)} ms`;
}

/**
 * Share of the limit used, as a whole percent. Rounded so the number never crosses a
 * line the status has not crossed: up to the limit it rounds down (1599 of 2000 shows
 * 79%, below the 80% where "at risk" starts), above it rounds up (2001 shows 101%).
 */
export function percentOf(valueUs: number, limitUs: number): number {
  const exact = (valueUs * 100) / limitUs;
  return valueUs > limitUs ? Math.ceil(exact) : Math.floor(exact);
}

/** Latency where "at risk" begins (contract: max * 100 >= limit * (100 - margin)). */
export function atRiskFromUs(limitUs: number, marginPct: number): number {
  return Math.ceil((limitUs * (100 - marginPct)) / 100);
}

export function formatCount(n: number): string {
  return n.toLocaleString('en-GB');
}

/** "5 Dec 2026, 14:02" in the viewer's timezone (or the given one). */
export function formatDateTime(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')} ${get('month')} ${get('year')}, ${get('hour')}:${get('minute')}`;
}

/** "5 Dec" for compact lists. */
export function formatShortDate(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(new Date(iso));
}

export function formatTarget(target: string): string {
  if (target.startsWith('qemu')) return 'QEMU';
  if (target.startsWith('rpi5')) return 'Raspberry Pi 5';
  if (target === 'synthetic') return 'Synthetic';
  return target;
}
