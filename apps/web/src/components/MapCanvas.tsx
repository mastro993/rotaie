// Hosts the MapLibre map. The MapView instance lives outside React and is shared via context.
import { useRouter } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useActions } from '../lib/actions';
import { useApp } from '../lib/app-context';
import { MapView } from '../lib/map-view';
import { setUi } from '../lib/ui-store';

export function MapCanvas() {
  const { live, stations, setMap } = useApp();
  const el = useRef<HTMLElement>(null);
  const actions = useActions();
  // Handlers change with navigation; the map keeps calling the latest ones.
  const latest = useRef(actions);
  useLayoutEffect(() => {
    latest.current = actions;
  });
  const router = useRouter();

  useEffect(() => {
    if (!el.current) return;
    const map = new MapView(el.current, live);
    map.setStations(stations);
    const offs = [
      map.on('select-train', (sid) => latest.current.selectTrain(sid)),
      map.on('select-station', (code) => latest.current.openStation(code)),
      map.on('select-segment', (p) => {
        const days = Number((router.state.location.search as { days?: number }).days ?? 7);
        latest.current.openSegment(p.a, p.b, Math.max(days, 7));
      }),
      map.on('follow', (on) => setUi({ follow: on })),
    ];
    setMap(map);
    return () => {
      for (const off of offs) off();
      setMap(null);
      map.destroy();
    };
  }, [live, stations, setMap, router]);

  return <section id="map" ref={el} aria-label="Map of Italy with live trains" />;
}
