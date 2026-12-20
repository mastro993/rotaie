// Header, loading and error states shared by the detail views.
import type { ReactNode } from 'react';
import { Loading } from '../../components/DelayChip';
import { useActions } from '../../lib/actions';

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
