// Right-hand sheet. What it shows comes from the URL: ?train=, ?station=, ?number=, ?seg=.
import { useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Loading } from '../components/DelayChip';
import { useActions } from '../lib/actions';
import { NumberView } from './detail/NumberView';
import { SegmentView } from './detail/SegmentView';
import { StationView } from './detail/StationView';
import { TrainView } from './detail/TrainView';

export function DetailSheet() {
  const s = useSearch({ strict: false });
  let body: ReactNode = null;
  if (s.train) body = <TrainView key={`t:${s.train}`} id={s.train} />;
  else if (s.number) body = <NumberView key={`n:${s.number}`} num={s.number} cat={s.cat} />;
  else if (s.station) body = <StationView key={`s:${s.station}`} code={s.station} />;
  else if (s.seg?.includes('|')) {
    const [a = '', b = ''] = s.seg.split('|');
    body = <SegmentView key={`g:${s.seg}`} a={a} b={b} days={s.segDays ?? 30} />;
  }
  return (
    <aside className="detail" aria-live="polite" hidden={!body}>
      {body}
    </aside>
  );
}

/** Header of the sheet, with the close button. */
export function DetailHead({ children }: { children: ReactNode }) {
  const { closeDetail } = useActions();
  return (
    <div className="d-head">
      <button type="button" className="close" aria-label="Close" onClick={closeDetail}>
        ×
      </button>
      {children}
    </div>
  );
}

export function DetailLoading({ label }: { label: string }) {
  return (
    <DetailHead>
      <p className="d-title">{label}</p>
      <div className="d-sub">
        <Loading />
      </div>
    </DetailHead>
  );
}

export function DetailError({ label, error }: { label: string; error: Error }) {
  return (
    <>
      <DetailHead>
        <p className="d-title">{label}</p>
      </DetailHead>
      <div className="d-body">
        <p className="empty-state">{error.message}</p>
      </div>
    </>
  );
}
