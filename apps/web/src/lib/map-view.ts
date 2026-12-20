// The map: basemap, stations, trains (animated), selected route, delay hotspots.
// An imperative wrapper around MapLibre: React owns the panels, this class owns the canvas.
import { ALL_LEVELS, type CompactStation, delayLevel, isHighSpeed, type LiveMeta, type Segment, type TrainDetail } from '@rotaie/shared';
import type { GeoJSONSource, LngLatLike, StyleSpecification } from 'maplibre-gl';
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { delayText, esc, hm, storage, title } from './format';
import type { LiveStore } from './live-store';

// The bundler moves MapLibre's code, so tell it where its web worker ended up.
maplibregl.setWorkerUrl(workerUrl);

export const BASEMAPS = {
  light: { name: 'Light', url: 'https://tiles.openfreemap.org/styles/positron' },
  dark: { name: 'Dark', url: 'https://tiles.openfreemap.org/styles/dark' },
  detail: { name: 'Detailed', url: 'https://tiles.openfreemap.org/styles/liberty' },
} as const;
export type Basemap = keyof typeof BASEMAPS;

export type LayerName = 'stations' | 'railway' | 'hotspots' | 'labels';

// Used when the tile server can't be reached: a plain background, so the trains still show.
const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#E9ECE8' } }],
};

type IconKind = 'arrow' | 'dot' | 'ring';

function makeIcon(kind: IconKind, color: string, dark: boolean) {
  const s = 2; // pixel ratio
  const size = kind === 'arrow' ? 26 : 18;
  const c = document.createElement('canvas');
  c.width = c.height = size * s;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.scale(s, s);
  const outline = dark ? '#0d1a38' : '#ffffff';
  if (kind === 'arrow') {
    // A disc with a pointed nose: the nose shows the direction of travel.
    g.translate(13, 14);
    g.beginPath();
    g.moveTo(0, -12.5);
    g.lineTo(5.2, -4.2);
    g.arc(0, 1, 7, -Math.PI / 2 + 0.83, Math.PI * 1.5 - 0.83, false);
    g.closePath();
    g.lineJoin = 'round';
    g.lineWidth = 2.6;
    g.strokeStyle = outline;
    g.stroke();
    g.fillStyle = color;
    g.fill();
  } else if (kind === 'dot') {
    g.beginPath();
    g.arc(9, 9, 6.5, 0, Math.PI * 2);
    g.lineWidth = 2.4;
    g.strokeStyle = outline;
    g.stroke();
    g.fillStyle = color;
    g.fill();
  } else {
    g.beginPath();
    g.arc(9, 9, 6, 0, Math.PI * 2);
    g.fillStyle = outline;
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = color;
    g.stroke();
  }
  return { width: c.width, height: c.height, data: new Uint8Array(g.getImageData(0, 0, c.width, c.height).data.buffer) };
}

export interface SegmentPick {
  a: string;
  b: string;
  from: string;
  to: string;
}

interface MapEvents {
  'select-train': number;
  'select-station': string;
  'select-segment': SegmentPick;
  follow: boolean;
  moveend: undefined;
}

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

export class MapView {
  readonly map: maplibregl.Map;
  private readonly store: LiveStore;
  private filter: (m: LiveMeta) => boolean = () => true;
  selected: number | null = null;
  private _follow = false;
  readonly layers: Record<LayerName, boolean> = { stations: true, railway: false, hotspots: false, labels: true };
  basemap: Basemap;
  private ready = false;
  private usingFallback = false;
  private bound = false;
  private styleTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly tooltip: HTMLDivElement;
  private lastDraw = 0;
  private raf = 0;
  private stationsData: GeoJSON.FeatureCollection | null = null;
  private segmentsData: GeoJSON.FeatureCollection | null = null;
  private selectedRoute: TrainDetail | null = null;
  selectedPos: [number, number] | null = null;
  visibleCount = 0;
  private readonly handlers = new Map<keyof MapEvents, Set<(v: never) => void>>();

  constructor(container: HTMLElement, store: LiveStore) {
    this.store = store;
    const saved = storage.get<Basemap>('basemap');
    this.basemap = saved && saved in BASEMAPS ? saved : 'light';
    const view = storage.get<{ center: [number, number]; zoom: number }>('view');
    this.map = new maplibregl.Map({
      container,
      style: BASEMAPS[this.basemap].url,
      center: view?.center ?? [12.4, 42.2],
      zoom: view?.zoom ?? 5.4,
      minZoom: 4,
      maxZoom: 17,
      attributionControl: {
        compact: true,
        customAttribution: 'Train data: <a href="http://www.viaggiatreno.it" target="_blank" rel="noreferrer">ViaggiaTreno</a>, Italo',
      },
      hash: false,
      fadeDuration: 0,
      cooperativeGestures: false,
    });
    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    this.map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: false }, trackUserLocation: false }), 'bottom-right');
    this.map.addControl(new maplibregl.FullscreenControl(), 'bottom-right');
    this.map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

    this.styleTimer = setTimeout(() => {
      if (!this.map.isStyleLoaded()) this.fallback();
    }, 9000);
    this.map.on('error', (e) => {
      if (!this.ready && /style|Failed to fetch/i.test(e?.error?.message ?? '')) this.fallback();
    });
    this.map.on('style.load', () => {
      clearTimeout(this.styleTimer);
      this.setup();
    });
    this.map.on('moveend', () => {
      storage.set('view', { center: this.map.getCenter().toArray(), zoom: this.map.getZoom() });
      this.emit('moveend', undefined);
    });
    this.map.on('dragstart', () => {
      if (this._follow) this.follow = false;
    });

    this.tooltip = document.createElement('div');
    this.tooltip.className = 'map-tip';
    this.tooltip.hidden = true;
    container.appendChild(this.tooltip);

    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      if (document.hidden || !this.ready) return;
      this.store.tick();
      if (t - this.lastDraw < 60) return;
      this.lastDraw = t;
      this.drawTrains();
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.styleTimer);
    this.map.remove();
  }

  // ---------- events ----------
  on<K extends keyof MapEvents>(type: K, fn: (v: MapEvents[K]) => void): () => void {
    const set = this.handlers.get(type) ?? new Set();
    this.handlers.set(type, set);
    set.add(fn as (v: never) => void);
    return () => set.delete(fn as (v: never) => void);
  }

  private emit<K extends keyof MapEvents>(type: K, v: MapEvents[K]) {
    for (const fn of this.handlers.get(type) ?? []) (fn as (v: MapEvents[K]) => void)(v);
  }

  get follow(): boolean {
    return this._follow;
  }

  /** Turns following the selected train on or off; returns the new state. */
  toggleFollow(): boolean {
    this.follow = !this._follow;
    return this._follow;
  }

  set follow(on: boolean) {
    if (on === this._follow) return;
    this._follow = on;
    this.emit('follow', on);
  }

  private source(id: string): GeoJSONSource | undefined {
    return this.map.getSource<GeoJSONSource>(id);
  }

  private fallback() {
    if (this.usingFallback) return;
    this.usingFallback = true;
    console.warn('Basemap unavailable, using a plain background');
    this.map.setStyle(FALLBACK_STYLE);
  }

  get dark(): boolean {
    return this.basemap === 'dark';
  }

  setBasemap(name: Basemap): void {
    if (!BASEMAPS[name] || name === this.basemap) return;
    this.basemap = name;
    storage.set('basemap', name);
    this.ready = false;
    this.usingFallback = false;
    this.map.setStyle(BASEMAPS[name].url);
  }

  private setup() {
    const m = this.map;
    for (const l of ALL_LEVELS) {
      for (const kind of ['arrow', 'dot', 'ring'] as const) {
        const id = `t-${kind}-${l.key}`;
        if (m.hasImage(id)) m.removeImage(id);
        m.addImage(id, makeIcon(kind, l.color, this.dark), { pixelRatio: 2 });
      }
    }
    const src = (id: string, data: GeoJSON.FeatureCollection = EMPTY) => {
      if (!m.getSource(id)) m.addSource(id, { type: 'geojson', data });
    };
    if (!m.getSource('orm')) {
      m.addSource('orm', {
        type: 'raster',
        tiles: ['https://tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 19,
        attribution: 'Railway overlay: <a href="https://www.openrailwaymap.org/" target="_blank" rel="noreferrer">OpenRailwayMap</a> (CC-BY-SA)',
      });
    }
    src('segments');
    src('route');
    src('route-stops');
    src('stations', this.stationsData ?? EMPTY);
    src('trains');
    src('selected');

    const ink = this.dark ? '#E8ECF4' : '#10224A';
    const halo = this.dark ? '#0d1a38' : '#ffffff';
    const vis = (on: boolean) => (on ? 'visible' : 'none');
    m.addLayer({ id: 'orm', type: 'raster', source: 'orm', paint: { 'raster-opacity': 0.75 }, layout: { visibility: vis(this.layers.railway) } });
    m.addLayer({
      id: 'segments',
      type: 'line',
      source: 'segments',
      layout: { 'line-cap': 'round', visibility: vis(this.layers.hotspots) },
      paint: {
        'line-color': ['interpolate', ['linear'], ['get', 'gain'], -1, '#0B9B8A', 0.5, '#0B9B8A', 1.5, '#E9B000', 3, '#E2531F', 5, '#991648'],
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          5,
          ['interpolate', ['linear'], ['get', 'n'], 5, 1.5, 200, 5],
          10,
          ['interpolate', ['linear'], ['get', 'n'], 5, 3, 200, 10],
        ],
        'line-opacity': 0.9,
      },
    });
    m.addLayer({
      id: 'route-casing',
      type: 'line',
      source: 'route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': halo, 'line-width': 8, 'line-opacity': 0.9 },
    });
    m.addLayer({
      id: 'route',
      type: 'line',
      source: 'route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['case', ['get', 'passed'], this.dark ? '#5b6b8e' : '#9AA5BD', ink], 'line-width': 4 },
    });
    m.addLayer({
      id: 'stations',
      type: 'circle',
      source: 'stations',
      minzoom: 5,
      layout: { visibility: vis(this.layers.stations) },
      paint: {
        'circle-radius': [
          'interpolate',
          ['linear'],
          ['zoom'],
          5,
          ['case', ['>', ['get', 'w'], 400], 2.5, 0.8],
          9,
          ['case', ['>', ['get', 'w'], 400], 5, 2.5],
          13,
          6,
        ],
        'circle-color': halo,
        'circle-stroke-color': ink,
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 5, 0.8, 10, 1.5],
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 5, ['case', ['>', ['get', 'w'], 150], 1, 0], 8, 1],
        'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 5, ['case', ['>', ['get', 'w'], 150], 1, 0], 8, 1],
      },
    });
    m.addLayer({
      id: 'stations-label',
      type: 'symbol',
      source: 'stations',
      minzoom: 7,
      filter: ['any', ['>', ['get', 'w'], ['interpolate', ['linear'], ['zoom'], 7, 900, 9, 150, 11, 0]]],
      layout: {
        visibility: vis(this.layers.stations),
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 7, 10, 12, 12.5],
        'text-offset': [0, 0.9],
        'text-anchor': 'top',
        'text-max-width': 9,
        'symbol-sort-key': ['-', 0, ['get', 'w']],
      },
      paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 1.4 },
    });
    m.addLayer({
      id: 'route-stops',
      type: 'circle',
      source: 'route-stops',
      paint: {
        'circle-radius': 5,
        'circle-color': halo,
        'circle-stroke-width': 2.5,
        'circle-stroke-color': ['case', ['get', 'passed'], '#9AA5BD', ['case', ['get', 'cancelled'], '#8A93A6', ink]],
      },
    });
    m.addLayer({
      id: 'route-stops-label',
      type: 'symbol',
      source: 'route-stops',
      layout: {
        'text-field': ['concat', ['get', 'name'], '\n', ['get', 'time']],
        'text-font': ['Noto Sans Regular'],
        'text-size': 11.5,
        'text-offset': [0.9, 0],
        'text-anchor': 'left',
        'text-justify': 'left',
        'text-optional': true,
      },
      paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 1.6 },
    });
    m.addLayer({
      id: 'selected',
      type: 'circle',
      source: 'selected',
      paint: { 'circle-radius': 19, 'circle-color': '#F5C400', 'circle-opacity': 0.35, 'circle-stroke-color': '#F5C400', 'circle-stroke-width': 2 },
    });
    m.addLayer({
      id: 'trains',
      type: 'symbol',
      source: 'trains',
      layout: {
        'icon-image': ['get', 'icon'],
        'icon-rotate': ['get', 'rot'],
        'icon-rotation-alignment': 'map',
        'icon-pitch-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-size': [
          'interpolate',
          ['linear'],
          ['zoom'],
          4,
          ['case', ['get', 'hs'], 0.62, 0.48],
          8,
          ['case', ['get', 'hs'], 0.9, 0.75],
          13,
          ['case', ['get', 'hs'], 1.25, 1.1],
        ],
        'symbol-sort-key': ['get', 'z'],
      },
    });
    m.addLayer({
      id: 'trains-label',
      type: 'symbol',
      source: 'trains',
      minzoom: 8.5,
      layout: {
        visibility: vis(this.layers.labels),
        'text-field': ['get', 'label'],
        'text-font': ['Noto Sans Bold'],
        'text-size': 11,
        'text-offset': [0, 1.35],
        'text-anchor': 'top',
        'text-optional': true,
        'symbol-sort-key': ['-', 0, ['get', 'z']],
      },
      paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 1.6 },
    });
    this.bindEvents();
    this.ready = true;
    if (this.selectedRoute) this.showRoute(this.selectedRoute);
    if (this.segmentsData) this.source('segments')?.setData(this.segmentsData);
    this.drawTrains();
  }

  private showTip(html: string, point: { x: number; y: number }) {
    this.tooltip.innerHTML = html;
    this.tooltip.hidden = false;
    this.tooltip.style.transform = `translate(${point.x + 14}px, ${point.y + 14}px)`;
  }

  private bindEvents() {
    if (this.bound) return;
    this.bound = true;
    const m = this.map;
    const pointer = (on: boolean) => {
      m.getCanvas().style.cursor = on ? 'pointer' : '';
    };
    m.on('mousemove', 'trains', (e) => {
      pointer(true);
      const sid = Number(e.features?.[0]?.properties?.sid);
      const meta = this.store.metas.get(sid);
      if (!meta) return;
      const cancelled = !!(meta.x & 1);
      this.showTip(
        `<strong>${esc(meta.c)} ${esc(meta.n)}</strong> ${esc(title(meta.on))} – ${esc(title(meta.dn))}<br>
        <span class="tip-delay" style="--c:${delayLevel(meta.d, cancelled).color}">${cancelled ? 'Cancelled' : delayText(meta.d)}</span>
        ${meta.ns ? ` · next ${esc(title(meta.ns))} ${hm(meta.nt)}` : ''}`,
        e.point,
      );
    });
    m.on('mouseleave', 'trains', () => {
      pointer(false);
      this.tooltip.hidden = true;
    });
    m.on('mousemove', 'stations', () => pointer(true));
    m.on('mouseleave', 'stations', () => pointer(false));
    m.on('mousemove', 'segments', (e) => {
      const p = e.features?.[0]?.properties;
      if (!p) return;
      pointer(true);
      this.showTip(
        `<strong>${esc(p.from)} – ${esc(p.to)}</strong><br>${p.gain > 0 ? '+' : ''}${esc(p.gain)} min gained on average · ${esc(p.n)} trains`,
        e.point,
      );
    });
    m.on('mouseleave', 'segments', () => {
      pointer(false);
      this.tooltip.hidden = true;
    });
    m.on('click', (e) => {
      const layers = ['trains', 'stations', 'segments'].filter((l) => m.getLayer(l));
      const hits = m.queryRenderedFeatures(
        [
          [e.point.x - 6, e.point.y - 6],
          [e.point.x + 6, e.point.y + 6],
        ],
        { layers },
      );
      const train = hits.find((f) => f.layer.id === 'trains');
      if (train) return this.emit('select-train', Number(train.properties.sid));
      const st = hits.find((f) => f.layer.id === 'stations');
      if (st) return this.emit('select-station', String(st.properties.code));
      const seg = hits.find((f) => f.layer.id === 'segments');
      if (seg) {
        const p = seg.properties;
        this.emit('select-segment', { a: String(p.a), b: String(p.b), from: String(p.from), to: String(p.to) });
      }
    });
  }

  setStations(list: CompactStation[]): void {
    this.stationsData = {
      type: 'FeatureCollection',
      features: list.map(([code, name, lon, lat, w]) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lon, lat] },
        properties: { code, name: title(name), w },
      })),
    };
    if (this.ready) this.source('stations')?.setData(this.stationsData);
  }

  setFilter(fn: (m: LiveMeta) => boolean): void {
    this.filter = fn;
    this.drawTrains();
  }

  private drawTrains() {
    if (!this.ready) return;
    const rt = this.store.renderTime();
    const features: GeoJSON.Feature[] = [];
    let selPos: [number, number] | null = null;
    for (const sid of this.store.pos.keys()) {
      const meta = this.store.metas.get(sid);
      if (!meta || !this.filter(meta)) continue;
      const p = this.store.sample(sid, rt);
      if (!p) continue;
      const lv = delayLevel(meta.d, !!(meta.x & 1));
      const kind: IconKind = p.state === 2 ? 'arrow' : p.state === 0 ? 'ring' : 'dot';
      const d = meta.d ?? 0;
      const hs = isHighSpeed(meta.c);
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        properties: {
          sid,
          icon: `t-${kind}-${lv.key}`,
          rot: kind === 'arrow' ? p.b : 0,
          hs,
          label: `${meta.c} ${meta.n}${d > 0 ? ` +${d}′` : ''}`,
          z: (sid === this.selected ? 1e6 : 0) + Math.max(0, d) + (hs ? 50 : 0),
        },
      });
      if (sid === this.selected) selPos = [p.lon, p.lat];
    }
    this.source('trains')?.setData({ type: 'FeatureCollection', features });
    this.source('selected')?.setData({
      type: 'FeatureCollection',
      features: selPos ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: selPos }, properties: {} }] : [],
    });
    this.visibleCount = features.length;
    if (selPos && this._follow && !this.map.isMoving()) this.map.jumpTo({ center: selPos });
    this.selectedPos = selPos;
  }

  select(sid: number | null): void {
    this.selected = sid;
    this.drawTrains();
  }

  showRoute(detail: TrainDetail | null): void {
    this.selectedRoute = detail;
    if (!this.ready) return;
    const route = this.source('route');
    const stops = this.source('route-stops');
    if (!detail) {
      route?.setData(EMPTY);
      stops?.setData(EMPTY);
      return;
    }
    const coords = detail.geometry.coords;
    const pos = detail.geometry.pos;
    let split = coords.length;
    if (pos?.p) {
      let best = Number.POSITIVE_INFINITY;
      coords.forEach((c, i) => {
        const d = (c[0] - pos.p[0]) ** 2 + (c[1] - pos.p[1]) ** 2;
        if (d < best) {
          best = d;
          split = i;
        }
      });
    }
    const arrived = pos?.state === 'arrived';
    const passed = arrived ? coords : coords.slice(0, split + 1).concat(pos?.p ? [pos.p] : []);
    const ahead = arrived ? [] : (pos?.p ? [pos.p] : []).concat(coords.slice(split + 1));
    const line = (c: [number, number][], p: boolean): GeoJSON.Feature => ({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: c },
      properties: { passed: p },
    });
    const features: GeoJSON.Feature[] = [];
    if (passed.length > 1) features.push(line(passed, true));
    if (ahead.length > 1) features.push(line(ahead, false));
    route?.setData({ type: 'FeatureCollection', features });
    stops?.setData({
      type: 'FeatureCollection',
      features: detail.stops
        .filter((s) => s.lon != null && s.lat != null)
        .map((s) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [s.lon as number, s.lat as number] },
          properties: {
            name: title(s.name),
            passed: !!s.passed,
            cancelled: !!s.cancelled,
            time: s.cancelled ? 'cancelled' : hm(s.actDep ?? s.actArr ?? s.estDep ?? s.estArr ?? s.schedDep ?? s.schedArr),
          },
        })),
    });
  }

  fitTo(coords: [number, number][], { maxZoom = 11 } = {}): void {
    const first = coords[0];
    if (!first) return;
    const b = new maplibregl.LngLatBounds(first, first);
    for (const c of coords) b.extend(c);
    const left = window.innerWidth > 900 ? 420 : 20;
    const right = window.innerWidth > 1200 ? 480 : 20;
    this.map.fitBounds(b, { padding: { top: 60, bottom: 110, left, right }, maxZoom, duration: 700 });
  }

  flyTo(lonlat: LngLatLike, zoom = 12): void {
    this.map.flyTo({ center: lonlat, zoom: Math.max(this.map.getZoom(), zoom), duration: 900 });
  }

  setLayer(name: LayerName, on: boolean): void {
    this.layers[name] = on;
    if (!this.ready) return;
    const set = (id: string) => {
      if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    };
    if (name === 'stations') {
      set('stations');
      set('stations-label');
    }
    if (name === 'railway') set('orm');
    if (name === 'hotspots') set('segments');
    if (name === 'labels') set('trains-label');
  }

  setSegments(list: Segment[], stationName: (code: string) => string): void {
    this.segmentsData = {
      type: 'FeatureCollection',
      features: list
        .map((s): GeoJSON.Feature => ({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: [s.ca, s.cb] },
          properties: { gain: s.gain, n: s.n, delay: s.delay, a: s.a, b: s.b, from: stationName(s.a), to: stationName(s.b) },
        }))
        .sort((x, y) => (x.properties?.gain ?? 0) - (y.properties?.gain ?? 0)),
    };
    if (this.ready) this.source('segments')?.setData(this.segmentsData);
  }

  bounds(): maplibregl.LngLatBounds {
    return this.map.getBounds();
  }
}
