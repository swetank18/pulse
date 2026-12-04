// Small shared parts: sections, tiles, filter chips, tips, tags, buttons.

import { useEffect, useId, useState, type ReactNode } from 'react';
import type { Status } from '../api/types';
import { formatCount } from '../lib/format';
import { STATUS_WORD, TIPS } from '../lib/words';
import { IconInfo, StatusIcon } from './icons';

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="block">
      <header className="block-head">
        <h3 className="block-title">{title}</h3>
        {aside && <div className="block-aside">{aside}</div>}
      </header>
      {children}
    </section>
  );
}

export function StatTile({
  status,
  count,
  selected = false,
  onClick,
}: {
  status: Status;
  count: number;
  selected?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="tile-label">
        <StatusIcon status={status} size={14} />
        {STATUS_WORD[status]}
      </span>
      <span className="tile-count">{formatCount(count)}</span>
    </>
  );
  if (!onClick) return <div className={`tile status-${status}`}>{body}</div>;
  return (
    <button
      type="button"
      className={`tile tile--button status-${status} ${selected ? 'is-selected' : ''}`}
      aria-pressed={selected}
      aria-label={`${STATUS_WORD[status]}: ${count}. ${selected ? 'Showing these. Click to show all.' : 'Click to show these.'}`}
      onClick={onClick}
    >
      {body}
    </button>
  );
}

export interface FilterOption {
  key: string;
  label: string;
  count: number;
  status?: Status;
}

export function FilterChips({
  options,
  value,
  onChange,
  label,
}: {
  options: FilterOption[];
  value: string;
  onChange: (key: string) => void;
  label: string;
}) {
  return (
    <div className="filters" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          className={`filter ${o.status ? `status-${o.status}` : ''} ${value === o.key ? 'is-selected' : ''}`}
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
        >
          {o.status && <StatusIcon status={o.status} size={12} />}
          <span>{o.label}</span>
          <span className="filter-count">{formatCount(o.count)}</span>
        </button>
      ))}
    </div>
  );
}

/** "What's this?" tip: shows on hover, focus or click; Escape hides it. */
export function InfoTip({ label, text }: { label: string; text: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <span className={`tip ${open ? 'is-open' : ''}`} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        className="tip-button"
        aria-label={`What's this: ${label}`}
        aria-describedby={id}
        onClick={() => setOpen((v) => !v)}
        onBlur={() => setOpen(false)}
      >
        <IconInfo size={14} />
      </button>
      <span role="tooltip" id={id} className="tip-text">
        {text}
      </span>
    </span>
  );
}

export function DemoTag() {
  return (
    <span className="demo-tag" title={TIPS.demo}>
      Demo data
    </span>
  );
}

export function Button({
  children,
  variant = 'secondary',
  onClick,
  icon,
}: {
  children: ReactNode;
  variant?: 'primary' | 'secondary';
  onClick?: () => void;
  icon?: ReactNode;
}) {
  return (
    <button type="button" className={`button button--${variant}`} onClick={onClick}>
      {icon}
      <span>{children}</span>
    </button>
  );
}
