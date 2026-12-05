import type { Status } from '../api/types';
import { STATUS_WORD } from '../lib/words';
import { StatusIcon } from './icons';

interface Props {
  status: Status;
  size?: 'small' | 'medium';
}

/** Colour + icon + word, never colour alone. */
export function StatusChip({ status, size = 'medium' }: Props) {
  return (
    <span className={`chip chip--${size} status-${status}`}>
      <StatusIcon status={status} size={size === 'small' ? 12 : 14} />
      <span className="chip-word">{STATUS_WORD[status]}</span>
    </span>
  );
}
