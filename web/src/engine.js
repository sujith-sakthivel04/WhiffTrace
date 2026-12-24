// The map engine. Loaded after the headline is on screen, so a slow phone still reads the page at once.
import {Map as GLMap, addProtocol, setWorkerUrl} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import {MapboxOverlay} from '@deck.gl/mapbox';
import {PMTiles, Protocol} from 'pmtiles';
import {InkLayer} from './ink-layer.js';
import {local, printed, repaint, windInk, PATTERNS} from './style.js';

const BOX = [-80.42, 40.05, -79.4, 40.76];
const ARCHIVE = import.meta.env.VITE_PMTILES_URL || new URL(/* @vite-ignore */ '../pittsburgh.pmtiles', import.meta.url).href;
const FALLBACK = import.meta.env.VITE_FALLBACK_STYLE || 'https://tiles.openfreemap.org/styles/positron';
// Resolution cap, number of strokes.
export const QUALITY = {auto: [1.5, 2000], high: [2, 4500], low: [1, 800]};

// The map draws its own lettering, so these must be ready before the names are drawn.
const PRINT = ['12px "IBM Plex Mono"', '20px "Instrument Serif"'], FLAT = ['12px "Plus Jakarta Sans"'];
setWorkerUrl(workerUrl);
const proto = new Protocol(); proto.add(new PMTiles(ARCHIVE)); addProtocol('pmtiles', proto.tile);

export async function createEngine(el, sheet, {onClick, onLost, opts}) {
  await Promise.all((opts.theme === 'print' ? PRINT : FLAT).map(f => document.fonts.load(f))).catch(() => {});
  const ratio = q => Math.min(QUALITY[q][0], devicePixelRatio || 1);
  const inBox = c => c.lng > BOX[0] && c.lng < BOX[2] && c.lat > BOX[1] && c.lat < BOX[3];
  const c = sheet.cam, cache = {}; let which = '', world = null, o = {...opts}, dead = false;
  const map = new GLMap({container: el, style: {version: 8, sources: {}, layers: []}, center: [c.lon, c.lat], zoom: c.z, pixelRatio: ratio(o.quality), attributionControl: {compact: false}, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxPitch: 0, minZoom: 1, maxZoom: 17, fadeDuration: 0, renderWorldCopies: true});
  map.touchZoomRotate.disableRotation(); map.keyboard.disableRotation();
  map.getCanvas().setAttribute('aria-label', el.getAttribute('aria-label') || 'Map');

  const image = name => cache[name] ||= (() => { const k = document.createElement('canvas'); k.width = k.height = 32; const g = k.getContext('2d'); PATTERNS[name](g); return g.getImageData(0, 0, 32, 32); })();
  map.setMissingStyleImageResolver?.(id => { if (PATTERNS[id] && !map.hasImage(id)) map.addImage(id, image(id)); });
  // Pick the sheet that covers the view: our own archive, else the wider world. If neither loads, the plain paper stays.
  const sheetStyle = () => which === 'local' ? local(ARCHIVE, o.theme) : printed(world, o.theme); let drawn = '';
  // A new theme repaints the layers that are there. If the sheet is still arriving, it is repainted when it lands.
  async function retheme() { const want = o.theme; if (drawn === want || !drawn) return; await Promise.all((want === 'print' ? PRINT : FLAT).map(f => document.fonts.load(f))).catch(() => {}); if (want !== o.theme || !map.style?._loaded || !map.getStyle()?.layers.length) return; drawn = want; repaint(map, sheetStyle()); }
  map.on('style.load', retheme);
  async function choose() {
    const at = map.getCenter(), want = inBox(at) && map.getZoom() > 7 ? 'local' : 'world'; if (want === which) return; which = want;
    try { if (want === 'world' && !world) { const r = await fetch(FALLBACK, {signal: AbortSignal.timeout(12000)}); if (!r.ok) throw 0; world = await r.json(); } if (which !== want) return; map.setStyle(sheetStyle(), {diff: false}); drawn = o.theme; onLost?.(false); }
    catch { if (which === want) { map.setStyle({version: 8, sources: {}, layers: []}); onLost?.(true); setTimeout(() => { if (which === want) { which = ''; choose(); } }, 30000); } }
  }
  map.on('moveend', choose); choose();
  map.on('error', () => {});
  const moved = () => { const m = map.getCenter(); sheet.moved({lat: m.lat, lon: m.lng, z: map.getZoom()}); };
  map.on('move', moved); map.on('click', e => onClick({lat: e.lngLat.lat, lon: e.lngLat.lng}));

  // ---- Ink wind ----
  let wind = null, rate = 1, aim = 1, time = 40, raf = 0, last = 0, held = false, seen = true, pointer = [-999, -999], bend = 0, near = 0, slow = 0, frames = 0, drop = false;
  const overlay = new MapboxOverlay({interleaved: false, layers: [], useDevicePixels: ratio(o.quality), pickingRadius: 0, _typedArrayManagerProps: {overAlloc: 1}}); map.addControl(overlay);
  const calm = () => o.still;
  function draw() {
    const live = wind && o.wind; if (!live) return overlay.setProps({layers: []});
    const a = wind.towards * Math.PI / 180, w = sheet.cam.w, h = sheet.cam.h, p = sheet.project(40, -80), n = QUALITY[drop ? 'low' : o.quality][1], [r, g, b, v] = windInk(o.theme);
    const ink = {color: [r / 255, g / 255, b / 255, calm() ? .5 : v], size: [w, h], pan: [p.x % 1e4, p.y % 1e4], dir: [Math.sin(a), -Math.cos(a)], pointer, time, speed: 14 + Math.min(9, wind.speed) * 11, len: calm() ? 30 : 15 + Math.min(9, wind.speed) * 5, width: 1.9, bend, arrows: calm() ? 1 : 0};
    // The setting is the most strokes a big screen gets. Small screens get fewer, so the map stays readable.
    const count = Math.round(n * Math.min(1, w * h / 7e5));
    overlay.setProps({layers: [new InkLayer({id: 'ink', data: [0], ink, count: calm() ? (Math.ceil(w / 74) + 1) * (Math.ceil(h / 74) + 1) : count, still: calm()})]});
  }
  const active = () => wind && o.wind && !calm() && !document.hidden && seen && !dead;
  function loop(t) {
    raf = 0; if (!active()) return; const dt = Math.min(.05, (t - last) / 1000); if (last && t - last < 400) { frames++; slow += t - last; } last = t;
    // On Auto, a phone that cannot keep up gets the light setting without being asked.
    if (frames === 90) { if (o.quality === 'auto' && slow / 90 > 30) { drop = true; map.setPixelRatio(1); overlay.setProps({useDevicePixels: 1}); } }
    rate += (aim - rate) * Math.min(1, dt * 7); time += dt * rate; if (!held) bend += ((near && !map.isMoving() ? 1 : 0) - bend) * Math.min(1, dt * 6);
    draw(); raf = requestAnimationFrame(loop);
  }
  const go = () => { if (active()) { if (!raf) { last = 0; raf = requestAnimationFrame(loop); } } else draw(); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else go(); });
  const box = el.parentNode; box.addEventListener('pointermove', e => { if (held || e.pointerType !== 'mouse' || map.isMoving()) return; const r = box.getBoundingClientRect(); pointer = [e.clientX - r.left, e.clientY - r.top]; near = 1; }, {passive: true}); box.addEventListener('pointerleave', () => near = 0);
  map.on('move', () => { if (!raf) draw(); });
  for (const n of ['dragstart', 'wheel', 'touchmove']) map.on(n, () => sheet.touched = true);
  map.on('remove', () => dead = true);

  return {map,
    look(k, now) { const to = {center: [k.lon, k.lat], zoom: k.z}; now || o.still ? map.jumpTo(to) : map.easeTo({...to, duration: 650}); },
    resize() { map.resize(); if (!raf) draw(); }, wind(w) { wind = w; go(); }, rate(r) { aim = r; }, hold(v) { held = v; },
    options(n) { const q = n.quality !== o.quality; o = {...o, ...n}; retheme(); if (q) { drop = false; frames = slow = 0; map.setPixelRatio(ratio(o.quality)); overlay.setProps({useDevicePixels: ratio(o.quality)}); } go(); },
    stats: () => ({strokes: wind && o.wind ? calm() ? 'arrows' : QUALITY[drop ? 'low' : o.quality][1] : 0, running: !!raf, sheet: which, theme: drawn, time, rate, drop, ratio: map.getPixelRatio()})};
}
