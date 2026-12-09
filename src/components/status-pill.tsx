import type { StatusLabel } from '@/lib/status';

/** A status in a pill, coloured by what the cashier has to do next. */
export function StatusPill({ label, tone }: StatusLabel): React.JSX.Element {
  return (
    <span className={`pill tone-${tone}`}>
      <span className="pill-dot" aria-hidden="true" />
      {label}
    </span>
  );
}
