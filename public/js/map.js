// The map: basemap, stations, trains (animated), selected route, delay hotspots.
import * as maplibregl from '/vendor/maplibre-gl/maplibre-gl.mjs';
import { DELAY_LEVELS, CANCELLED, level, title, esc, hm, delayText, storage } from './util.js';

const BASEMAPS = {
  light: { name: 'Light', url: 'https://tiles.openfreemap.org/styles/positron' },
  dark: { name: 'Dark', url: 'https://tiles.openfreemap.org/styles/dark' },
  detail: { name: 'Detailed', url: 'https://tiles.openfreemap.org/styles/liberty' },
};
// Used when the tile server can't be reached: a simplified outline of Italy and its
// neighbours (Natural Earth, public domain) shipped with the app.
const FALLBACK_STYLE = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: { land: { type: 'geojson', data: '/data/italy-base.json', attribution: 'Outline: Natural Earth' } },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#D3DEE8' } },
    { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': ['case', ['==', ['get', 'it'], 1], '#F7F8F6', '#E9ECE8'] } },
    { id: 'borders', type: 'line', source: 'land', paint: { 'line-color': '#B4BFCC', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.5, 9, 1.2] } },
  ],
};
const HS = new Set(['FR', 'FA', 'ITA', 'ES']);
const LEVELS = [...DELAY_LEVELS, CANCELLED];

function makeIcon(kind, color, dark) {
  const s = 2; // pixel ratio
  const size = kind === 'arrow' ? 26 : 18;
  const c = document.createElement('canvas');
  c.width = c.height = size * s;
  const g = c.getContext('2d');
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
    g.lineWidth = 2.6; g.strokeStyle = outline; g.stroke();
    g.fillStyle = color; g.fill();
  } else if (kind === 'dot') {
    g.beginPath(); g.arc(9, 9, 6.5, 0, Math.PI * 2);
    g.lineWidth = 2.4; g.strokeStyle = outline; g.stroke(); g.fillStyle = color; g.fill();
  } else {
    g.beginPath(); g.arc(9, 9, 6, 0, Math.PI * 2);
    g.fillStyle = outline; g.fill(); g.lineWidth = 3; g.strokeStyle = color; g.stroke();
  }
  return { width: c.width, height: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
}

export class MapView extends EventTarget {
  constructor(container, store) {
    super();
    this.store = store;
    this.filter = () => true;
    this.selected = null;
    this.follow = false;
    this.layers = { stations: true, railway: false, hotspots: false, labels: true };
    this.basemap = storage('basemap') || 'light';
    const view = storage('view');
    this.map = new maplibregl.Map({
      container,
      style: BASEMAPS[this.basemap]?.url || BASEMAPS.light.url,
      center: view?.center || [12.4, 42.2], zoom: view?.zoom ?? 5.4, minZoom: 4, maxZoom: 17,
      attributionControl: { compact: true, customAttribution: 'Train data: <a href="http://www.viaggiatreno.it" target="_blank">ViaggiaTreno</a>, Italo' },
      hash: false, fadeDuration: 0, cooperativeGestures: false,
    });
    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    this.map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: false }, trackUserLocation: false }), 'bottom-right');
    this.map.addControl(new maplibregl.FullscreenControl(), 'bottom-right');
    this.map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

    this.ready = false;
    this.styleTimer = setTimeout(() => { if (!this.map.isStyleLoaded()) this._fallback(); }, 9000);
    this.map.on('error', (e) => { if (!this.ready && /style|Failed to fetch/i.test(e?.error?.message || '')) this._fallback(); });
    this.map.on('style.load', () => { clearTimeout(this.styleTimer); this._setup(); });
    this.map.on('moveend', () => storage('view', { center: this.map.getCenter().toArray(), zoom: this.map.getZoom() }));
    this.map.on('dragstart', () => { if (this.follow) { this.follow = false; this.dispatchEvent(new Event('follow')); } });

    this.tooltip = document.createElement('div');
    this.tooltip.className = 'map-tip';
    this.tooltip.hidden = true;
    container.appendChild(this.tooltip);

    this.lastDraw = 0;
    const loop = (t) => {
      requestAnimationFrame(loop);
      if (document.hidden || !this.ready) return;
      this.store.tick();
      if (t - this.lastDraw < 60) return;
      this.lastDraw = t;
      this._drawTrains();
    };
    requestAnimationFrame(loop);
  }

  _fallback() {
    if (this.usingFallback) return;
    this.usingFallback = true;
    console.warn('Basemap unavailable, using a plain background');
    this.map.setStyle(FALLBACK_STYLE);
  }

  get dark() { return this.basemap === 'dark'; }

  setBasemap(name) {
    if (!BASEMAPS[name] || name === this.basemap) return;
    this.basemap = name;
    storage('basemap', name);
    this.ready = false;
    this.usingFallback = false;
    this.map.setStyle(BASEMAPS[name].url);
  }

  _setup() {
    const m = this.map;
    for (const l of LEVELS) {
      for (const kind of ['arrow', 'dot', 'ring']) {
        const id = `t-${kind}-${l.key}`;
        if (m.hasImage(id)) m.removeImage(id);
        m.addImage(id, makeIcon(kind, l.color, this.dark), { pixelRatio: 2 });
      }
    }
    const empty = { type: 'FeatureCollection', features: [] };
    const src = (id, data = empty) => { if (!m.getSource(id)) m.addSource(id, { type: 'geojson', data }); };
    m.addSource('orm', { type: 'raster', tiles: ['https://tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19,
      attribution: 'Railway overlay: <a href="https://www.openrailwaymap.org/" target="_blank">OpenRailwayMap</a> (CC-BY-SA)' });
    src('segments'); src('route'); src('route-stops'); src('stations', this.stationsData || empty); src('trains'); src('selected');

    const ink = this.dark ? '#E8ECF4' : '#10224A';
    const halo = this.dark ? '#0d1a38' : '#ffffff';
    m.addLayer({ id: 'orm', type: 'raster', source: 'orm', paint: { 'raster-opacity': 0.75 }, layout: { visibility: this.layers.railway ? 'visible' : 'none' } });
    m.addLayer({
      id: 'segments', type: 'line', source: 'segments', layout: { 'line-cap': 'round', visibility: this.layers.hotspots ? 'visible' : 'none' },
      paint: {
        'line-color': ['interpolate', ['linear'], ['get', 'gain'], -1, '#0B9B8A', 0.5, '#0B9B8A', 1.5, '#E9B000', 3, '#E2531F', 5, '#991648'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 5, ['interpolate', ['linear'], ['get', 'n'], 5, 1.5, 200, 5], 10, ['interpolate', ['linear'], ['get', 'n'], 5, 3, 200, 10]],
        'line-opacity': 0.9,
      },
    });
    m.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': halo, 'line-width': 8, 'line-opacity': 0.9 } });
    m.addLayer({
      id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['case', ['get', 'passed'], this.dark ? '#5b6b8e' : '#9AA5BD', ink], 'line-width': 4 },
    });
    m.addLayer({
      id: 'stations', type: 'circle', source: 'stations', minzoom: 5,
      layout: { visibility: this.layers.stations ? 'visible' : 'none' },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['case', ['>', ['get', 'w'], 400], 2.5, 0.8], 9, ['case', ['>', ['get', 'w'], 400], 5, 2.5], 13, 6],
        'circle-color': halo, 'circle-stroke-color': ink, 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 5, 0.8, 10, 1.5],
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 5, ['case', ['>', ['get', 'w'], 150], 1, 0], 8, 1],
        'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 5, ['case', ['>', ['get', 'w'], 150], 1, 0], 8, 1],
      },
    });
    m.addLayer({
      id: 'stations-label', type: 'symbol', source: 'stations', minzoom: 7,
      filter: ['any', ['>', ['get', 'w'], ['interpolate', ['linear'], ['zoom'], 7, 900, 9, 150, 11, 0]]],
      layout: {
        visibility: this.layers.stations ? 'visible' : 'none',
        'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 7, 10, 12, 12.5],
        'text-offset': [0, 0.9], 'text-anchor': 'top', 'text-max-width': 9, 'symbol-sort-key': ['-', 0, ['get', 'w']],
      },
      paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 1.4 },
    });
    m.addLayer({
      id: 'route-stops', type: 'circle', source: 'route-stops',
      paint: { 'circle-radius': 5, 'circle-color': halo, 'circle-stroke-width': 2.5, 'circle-stroke-color': ['case', ['get', 'passed'], '#9AA5BD', ['case', ['get', 'cancelled'], '#8A93A6', ink]] },
    });
    m.addLayer({
      id: 'route-stops-label', type: 'symbol', source: 'route-stops',
      layout: {
        'text-field': ['concat', ['get', 'name'], '\n', ['get', 'time']], 'text-font': ['Noto Sans Regular'], 'text-size': 11.5,
        'text-offset': [0.9, 0], 'text-anchor': 'left', 'text-justify': 'left', 'text-optional': true,
      },
      paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 1.6 },
    });
    m.addLayer({ id: 'selected', type: 'circle', source: 'selected', paint: { 'circle-radius': 19, 'circle-color': '#F5C400', 'circle-opacity': 0.35, 'circle-stroke-color': '#F5C400', 'circle-stroke-width': 2 } });
    m.addLayer({
      id: 'trains', type: 'symbol', source: 'trains',
      layout: {
        'icon-image': ['get', 'icon'], 'icon-rotate': ['get', 'rot'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map',
        'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'icon-size': ['interpolate', ['linear'], ['zoom'], 4, ['case', ['get', 'hs'], 0.62, 0.48], 8, ['case', ['get', 'hs'], 0.9, 0.75], 13, ['case', ['get', 'hs'], 1.25, 1.1]],
        'symbol-sort-key': ['get', 'z'],
      },
    });
    m.addLayer({
      id: 'trains-label', type: 'symbol', source: 'trains', minzoom: 8.5,
      layout: {
        visibility: this.layers.labels ? 'visible' : 'none',
        'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-offset': [0, 1.35], 'text-anchor': 'top',
        'text-optional': true, 'symbol-sort-key': ['-', 0, ['get', 'z']],
      },
      paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 1.6 },
    });
    this._bindEvents();
    this.ready = true;
    if (this.selectedRoute) this.showRoute(this.selectedRoute);
    if (this.segmentsData) m.getSource('segments').setData(this.segmentsData);
    this._drawTrains();
    this.dispatchEvent(new Event('ready'));
  }

  _bindEvents() {
    if (this.bound) return;
    this.bound = true;
    const m = this.map;
    m.on('mousemove', 'trains', (e) => {
      m.getCanvas().style.cursor = 'pointer';
      const f = e.features[0];
      const meta = this.store.metas.get(f.properties.sid);
      if (!meta) return;
      this.tooltip.innerHTML = `<strong>${esc(meta.c)} ${esc(meta.n)}</strong> ${esc(title(meta.on))} – ${esc(title(meta.dn))}<br>
        <span class="tip-delay" style="--c:${level(meta.d, meta.x & 1).color}">${meta.x & 1 ? 'Cancelled' : delayText(meta.d)}</span>
        ${meta.ns ? ` · next ${esc(title(meta.ns))} ${hm(meta.nt)}` : ''}`;
      this.tooltip.hidden = false;
      this.tooltip.style.transform = `translate(${e.point.x + 14}px, ${e.point.y + 14}px)`;
    });
    m.on('mouseleave', 'trains', () => { m.getCanvas().style.cursor = ''; this.tooltip.hidden = true; });
    m.on('mousemove', 'stations', () => { m.getCanvas().style.cursor = 'pointer'; });
    m.on('mouseleave', 'stations', () => { m.getCanvas().style.cursor = ''; });
    m.on('mousemove', 'segments', (e) => {
      const p = e.features[0].properties;
      m.getCanvas().style.cursor = 'pointer';
      this.tooltip.innerHTML = `<strong>${esc(p.from)} – ${esc(p.to)}</strong><br>${p.gain > 0 ? '+' : ''}${p.gain} min gained on average · ${p.n} trains`;
      this.tooltip.hidden = false;
      this.tooltip.style.transform = `translate(${e.point.x + 14}px, ${e.point.y + 14}px)`;
    });
    m.on('mouseleave', 'segments', () => { m.getCanvas().style.cursor = ''; this.tooltip.hidden = true; });
    m.on('click', (e) => {
      const hits = m.queryRenderedFeatures([[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]], { layers: ['trains', 'stations', 'segments'].filter(l => m.getLayer(l)) });
      const train = hits.find(f => f.layer.id === 'trains');
      if (train) return this.dispatchEvent(new CustomEvent('select-train', { detail: train.properties.sid }));
      const st = hits.find(f => f.layer.id === 'stations');
      if (st) return this.dispatchEvent(new CustomEvent('select-station', { detail: st.properties.code }));
      const seg = hits.find(f => f.layer.id === 'segments');
      if (seg) return this.dispatchEvent(new CustomEvent('select-segment', { detail: seg.properties }));
    });
  }

  setStations(list) {
    this.stationsData = {
      type: 'FeatureCollection',
      features: list.map(([code, name, lon, lat, w]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { code, name: title(name), w } })),
    };
    this.stationIndex = new Map(list.map(s => [s[0], s]));
    if (this.ready) this.map.getSource('stations').setData(this.stationsData);
  }

  setFilter(fn) { this.filter = fn; this._drawTrains(); }

  _drawTrains() {
    if (!this.ready) return;
    const rt = this.store.renderTime();
    const features = [];
    let selPos = null;
    for (const [sid] of this.store.pos) {
      const meta = this.store.metas.get(sid);
      if (!meta || !this.filter(meta)) continue;
      const p = this.store.sample(sid, rt);
      if (!p) continue;
      const lv = level(meta.d, meta.x & 1);
      const kind = p.state === 2 ? 'arrow' : p.state === 0 ? 'ring' : 'dot';
      const d = meta.d ?? 0;
      features.push({
        type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        properties: {
          sid, icon: `t-${kind}-${lv.key}`, rot: kind === 'arrow' ? p.b : 0, hs: HS.has(meta.c),
          label: `${meta.c} ${meta.n}${d > 0 ? ` +${d}′` : ''}`, z: (sid === this.selected ? 1e6 : 0) + Math.max(0, d) + (HS.has(meta.c) ? 50 : 0),
        },
      });
      if (sid === this.selected) selPos = [p.lon, p.lat];
    }
    this.map.getSource('trains').setData({ type: 'FeatureCollection', features });
    this.map.getSource('selected').setData({ type: 'FeatureCollection', features: selPos ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: selPos }, properties: {} }] : [] });
    this.visibleCount = features.length;
    if (selPos && this.follow && !this.map.isMoving()) this.map.jumpTo({ center: selPos });
    this.selectedPos = selPos;
  }

  select(sid) { this.selected = sid; this._drawTrains(); }

  showRoute(detail) {
    this.selectedRoute = detail;
    if (!this.ready) return;
    if (!detail) {
      this.map.getSource('route').setData({ type: 'FeatureCollection', features: [] });
      this.map.getSource('route-stops').setData({ type: 'FeatureCollection', features: [] });
      return;
    }
    const coords = detail.geometry.coords;
    const pos = detail.geometry.pos;
    let split = coords.length;
    if (pos?.p) {
      let best = Infinity;
      coords.forEach((c, i) => { const d = (c[0] - pos.p[0]) ** 2 + (c[1] - pos.p[1]) ** 2; if (d < best) { best = d; split = i; } });
    }
    const passed = pos?.state === 'arrived' ? coords : coords.slice(0, split + 1).concat(pos?.p ? [pos.p] : []);
    const ahead = pos?.state === 'arrived' ? [] : (pos?.p ? [pos.p] : []).concat(coords.slice(split + 1));
    const line = (c, p) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: { passed: p } });
    this.map.getSource('route').setData({ type: 'FeatureCollection', features: [passed.length > 1 && line(passed, true), ahead.length > 1 && line(ahead, false)].filter(Boolean) });
    this.map.getSource('route-stops').setData({
      type: 'FeatureCollection',
      features: detail.stops.filter(s => s.lon != null).map(s => ({
        type: 'Feature', geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
        properties: { name: title(s.name), passed: !!s.passed, cancelled: !!s.cancelled, time: s.cancelled ? 'cancelled' : hm(s.actDep ?? s.actArr ?? s.estDep ?? s.estArr ?? s.schedDep ?? s.schedArr) },
      })),
    });
  }

  fitTo(coords, { maxZoom = 11 } = {}) {
    if (!coords?.length) return;
    const b = new maplibregl.LngLatBounds(coords[0], coords[0]);
    for (const c of coords) b.extend(c);
    const left = window.innerWidth > 900 ? 420 : 20;
    const right = window.innerWidth > 1200 ? 480 : 20;
    this.map.fitBounds(b, { padding: { top: 60, bottom: 110, left, right }, maxZoom, duration: 700 });
  }

  flyTo(lonlat, zoom = 12) { this.map.flyTo({ center: lonlat, zoom: Math.max(this.map.getZoom(), zoom), duration: 900 }); }

  setLayer(name, on) {
    this.layers[name] = on;
    if (!this.ready) return;
    const set = (id) => this.map.getLayer(id) && this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    if (name === 'stations') { set('stations'); set('stations-label'); }
    if (name === 'railway') set('orm');
    if (name === 'hotspots') set('segments');
    if (name === 'labels') set('trains-label');
  }

  setSegments(list, stationName) {
    this.segmentsData = {
      type: 'FeatureCollection',
      features: list.map(s => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: [s.ca, s.cb] }, properties: { gain: s.gain, n: s.n, delay: s.delay, a: s.a, b: s.b, from: stationName(s.a), to: stationName(s.b) } }))
        .sort((x, y) => x.properties.gain - y.properties.gain),
    };
    if (this.ready) this.map.getSource('segments').setData(this.segmentsData);
  }

  bounds() { return this.map.getBounds(); }
}

export { BASEMAPS };
