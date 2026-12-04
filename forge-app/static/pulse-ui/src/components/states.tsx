// Loading and error states: always words, never a bare spinner.

import { IconWarning } from './icons';

export function LoadingState({ text }: { text: string }) {
  return (
    <div className="state state--loading" role="status">
      <span className="state-pulse" aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}

export function ErrorState({ text, action }: { text: string; action: string }) {
  return (
    <div className="state state--error" role="alert">
      <IconWarning size={18} />
      <div>
        <p className="state-text">{text}</p>
        <p className="subtle">{action}</p>
      </div>
    </div>
  );
}
