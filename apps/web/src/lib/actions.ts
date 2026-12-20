// Navigation helpers: what happens when the person picks a train, a station, a segment…
import { useNavigate } from '@tanstack/react-router';
import { useCallback, useMemo } from 'react';
import { useApp } from './app-context';
import { isMobile } from './format';
import { type DetailSearch, keepDetail } from './search';
import { setUi } from './ui-store';

const CLEAR: DetailSearch = { train: undefined, station: undefined, number: undefined, cat: undefined, seg: undefined, segDays: undefined };

export function useActions() {
  const navigate = useNavigate();
  const { live, map } = useApp();

  const openDetail = useCallback(
    (detail: DetailSearch) => {
      // biome-ignore lint/suspicious/noExplicitAny: keeps the current route and its own search params
      navigate({ to: '.', search: (prev: any) => ({ ...prev, ...CLEAR, ...detail }) } as any);
    },
    [navigate],
  );

  return useMemo(
    () => ({
      openTrain: (id: string) => openDetail({ train: id }),
      openStation: (code: string) => openDetail({ station: code }),
      openNumber: (num: string, cat?: string) => openDetail({ number: num, cat: cat || undefined }),
      openSegment: (a: string, b: string, days: number) => openDetail({ seg: `${a}|${b}`, segDays: days }),
      closeDetail: () => openDetail({}),
      /** A train on the live layer, by its numeric id. */
      selectTrain: (sid: number) => {
        const m = live.metas.get(sid);
        if (!m) return;
        setUi({ selectedSid: sid });
        map?.select(sid);
        openDetail({ train: m.id });
        if (isMobile()) setUi({ sheet: 'collapsed' });
      },
      /** Opens a board tab, keeping the detail sheet as it is. */
      openTab: (to: '/' | '/trip' | '/network' | '/lines', search: Record<string, unknown> = {}) => {
        // biome-ignore lint/suspicious/noExplicitAny: search params differ per tab
        navigate({ to, search: (prev: any) => ({ ...keepDetail(prev), ...search }) } as any);
        if (isMobile()) setUi({ sheet: 'normal' });
      },
    }),
    [openDetail, live, map, navigate],
  );
}
