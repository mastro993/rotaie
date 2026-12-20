// Basemap switcher and layer menu, top right of the map.
import { useStore } from '@tanstack/react-store';
import { useEffect, useRef, useState } from 'react';
import { useActions } from '../lib/actions';
import { useApp } from '../lib/app-context';
import { BASEMAPS, type Basemap, type LayerName } from '../lib/map-view';
import { setUi, ui } from '../lib/ui-store';

const LAYERS: { name: LayerName; label: string }[] = [
  { name: 'stations', label: 'Stations' },
  { name: 'labels', label: 'Train labels' },
  { name: 'railway', label: 'Railway lines (OpenRailwayMap)' },
  { name: 'hotspots', label: 'Where delay builds up' },
];

export function MapTools() {
  const { map } = useApp();
  const { openTab } = useActions();
  const layers = useStore(ui, (s) => s.layers);
  const [basemap, setBasemap] = useState<Basemap | undefined>(map?.basemap);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => setBasemap(map?.basemap), [map]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [open]);

  return (
    <div className="map-tools" ref={box}>
      {/* biome-ignore lint/a11y/useSemanticElements: a segmented control, not a form */}
      <div className="seg" role="group" aria-label="Basemap">
        {(Object.keys(BASEMAPS) as Basemap[]).map((k) => (
          <button
            type="button"
            key={k}
            aria-pressed={k === basemap}
            onClick={() => {
              map?.setBasemap(k);
              setBasemap(k);
            }}
          >
            {BASEMAPS[k].name}
          </button>
        ))}
      </div>
      <button type="button" className="tool" aria-expanded={open} aria-controls="layers-menu" onClick={() => setOpen(!open)}>
        Layers
      </button>
      <div className="layers-menu" id="layers-menu" hidden={!open}>
        {LAYERS.map((l) => (
          <label key={l.name}>
            <input
              type="checkbox"
              checked={layers[l.name]}
              onChange={(e) => {
                const on = e.target.checked;
                setUi((s) => ({ layers: { ...s.layers, [l.name]: on } }));
                if (l.name === 'hotspots' && on) openTab('/lines');
              }}
            />{' '}
            {l.label}
          </label>
        ))}
      </div>
    </div>
  );
}
