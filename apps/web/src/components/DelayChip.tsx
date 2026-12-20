import { delayLevel } from '@rotaie/shared';
import { delayText } from '../lib/format';

export function DelayChip({
  delay,
  cancelled = false,
  planned = false,
  short = false,
}: {
  delay: number | null | undefined;
  cancelled?: boolean;
  planned?: boolean;
  short?: boolean;
}) {
  const l = delayLevel(delay, cancelled);
  const text = cancelled ? 'Cancelled' : planned && !delay ? 'Scheduled' : delayText(delay, { short });
  return <span className={`chip chip-${l.key}${planned ? ' chip-planned' : ''}`}>{text}</span>;
}

export function Spinner() {
  return <span className="spinner" />;
}

export function Loading({ children = 'Loading…' }: { children?: React.ReactNode }) {
  return (
    <p className="empty-state">
      <Spinner /> {children}
    </p>
  );
}

export function Platform({ act, sched }: { act: string | null | undefined; sched: string | null | undefined }) {
  if (!act && !sched) return null;
  const changed = !!act && !!sched && act !== sched;
  return (
    <span className={`plat${changed ? ' changed' : ''}`} title={changed ? `Platform changed from ${sched}` : 'Platform'}>
      {act || sched}
    </span>
  );
}
