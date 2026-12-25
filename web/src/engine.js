// The map engine. Loaded after the headline is on screen, so a slow phone still reads the page at once.
import {Map as GLMap, addProtocol, setWorkerUrl} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import {WebMercatorViewport} from '@deck.gl/core';
import {MapboxOverlay} from '@deck.gl/mapbox';
import {PMTiles, Protocol} from 'pmtiles';
import {InkLayer} from './ink-layer.js';
import {Relief, light} from './relief.js';
import {local, printed, repaint, hush, windInk, PATTERNS} from './style.js';

const BOX = [-80.42, 40.05, -79.4, 40.76];
const ARCHIVE = import.meta.env.VITE_PMTILES_URL || new URL(/* @vite-ignore */ '../pittsburgh.pmtiles', import.meta.url).href;
const FALLBACK = import.meta.env.VITE_FALLBACK_STYLE || 'https://tiles.openfreemap.org/styles/positron';
// Resolution cap, number of strokes.
const TILT = 48, TURN = -14;
// How strong the wind strokes stay while a case is open, so the likely area reads first. 1 is full strength.
const CASE_WIND = .5;
export const QUALITY = {auto: [1.5, 2000], high: [2, 4500], low: [1, 800]};

// The map draws its own lettering, so these must be ready before the names are drawn.
const PRINT = ['12px "IBM Plex Mono"', '20px "Instrument Serif"'], FLAT = ['12px "Schibsted Grotesk"', '20px "Bricolage Grotesque"'];
setWorkerUrl(workerUrl);
const proto = new Protocol(); proto.add(new PMTiles(ARCHIVE)); addProtocol('pmtiles', proto.tile);

export async function createEngine(el, sheet, {onClick, onLost, opts}) {
  await Promise.all((opts.theme === 'print' ? PRINT : FLAT).map(f => document.fonts.load(f))).catch(() => {});
  const ratio = q => Math.min(QUALITY[q][0], devicePixelRatio || 1);
  const inBox = c => c.lng > BOX[0] && c.lng < BOX[2] && c.lat > BOX[1] && c.lat < BOX[3];
  const c = sheet.cam, cache = {}; let which = '', world = null, o = {...opts}, dead = false;
  const map = new GLMap({container: el, style: {version: 8, sources: {}, layers: []}, center: [c.lon, c.lat], zoom: c.z, pixelRatio: ratio(o.quality), attributionControl: {compact: false}, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxPitch: TILT, minZoom: 1, maxZoom: 17, fadeDuration: 0, renderWorldCopies: true});
  map.touchZoomRotate.disableRotation(); map.keyboard.disableRotation();
  map.getCanvas().setAttribute('aria-label', el.getAttribute('aria-label') || 'Map');

  const image = name => cache[name] ||= (() => { const k = document.createElement('canvas'); k.width = k.height = 32; const g = k.getContext('2d'); PATTERNS[name](g); return g.getImageData(0, 0, 32, 32); })();
  map.setMissingStyleImageResolver?.(id => { if (PATTERNS[id] && !map.hasImage(id)) map.addImage(id, image(id)); });
  // Pick the sheet that covers the view: our own archive, else the wider world. If neither loads, the plain paper stays.
  const sheetStyle = () => which === 'local' ? local(ARCHIVE, o.theme, o.calm) : printed(world, o.theme, o.calm); let drawn = '';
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
  // ---- Tilt ----
  // The same camera sums that deck.gl uses, so markers, terraces and wind all land on the same spot.
  let tilted = false, turn = TURN; const view = (lon, lat, zoom, pitch, bearing) => new WebMercatorViewport({width: sheet.cam.w, height: sheet.cam.h, longitude: lon, latitude: lat, zoom, pitch, bearing});
  const moved = () => { const m = map.getCenter(), z = map.getZoom(), p = map.getPitch(), b = map.getBearing(); sheet.moved({lat: m.lat, lon: m.lng, z, b, view: p > .01 || Math.abs(b) > .01 ? view(m.lng, m.lat, z, p, b) : null}); };
  map.on('move', moved); map.on('click', e => onClick({lat: e.lngLat.lat, lon: e.lngLat.lng}));

  // ---- Ink wind ----
  let wind = null, rate = 1, aim = 1, time = 40, raf = 0, last = 0, held = false, seen = true, pointer = [-999, -999], bend = 0, near = 0, slow = 0, frames = 0, drop = false;
  const overlay = new MapboxOverlay({interleaved: false, layers: [], effects: [light()], useDevicePixels: ratio(o.quality), pickingRadius: 0, _typedArrayManagerProps: {overAlloc: 1}}); map.addControl(overlay);
  const calm = () => o.still, relief = new Relief(); relief.changed = () => { if (!raf) draw(); };
  // The ground that can be seen when tilted, in flat pixels. It depends only on the window size, so strokes never jump while the map moves.
  let field = null; const ground = () => { const {w, h} = sheet.cam; if (field?.w === w && field.h === h) return field; const v = view(0, 0, 10, TILT, turn), px = 512 * 2 ** 10 / 360, c = [[0, 0], [w, 0], [0, h], [w, h]].map(p => v.unproject(p)), x = c.map(p => p[0] * px + w / 2), y = c.map(p => h / 2 - p[1] * px), org = [Math.min(...x) - 80, Math.min(...y) - 80]; return field = {w, h, org, tile: [Math.max(...x) + 80 - org[0], Math.max(...y) + 80 - org[1]]}; };
  function draw() {
    const live = wind && o.wind, model = relief.layers(); if (!live) return overlay.setProps({layers: model});
    const a = wind.towards * Math.PI / 180, w = sheet.cam.w, h = sheet.cam.h, p = sheet.flat(40, -80), deep = tilted || !!sheet.cam.view, room = deep ? ground() : {org: [-80, -80], tile: [w + 160, h + 160]}, m = sheet.warp(), at = near && deep && sheet.cam.view ? sheet.flatten(...pointer) : pointer, n = QUALITY[drop ? 'low' : o.quality][1], [r, g, b, v] = windInk(o.theme);
    const ink = {color: [r / 255, g / 255, b / 255, deep ? .28 : calm() ? .5 : o.calm ? v * CASE_WIND : v], size: [w, h], pan: [p.x % 1e4, p.y % 1e4], dir: [Math.sin(a), -Math.cos(a)], pointer: at, ...room, m0: [...m[0], 0], m1: [...m[1], 0], m2: [...m[2], 0], time, speed: 14 + Math.min(9, wind.speed) * 11, len: calm() ? 30 : 40 + Math.min(9, wind.speed) * 14, width: 2, bend, arrows: calm() ? 1 : 0};
    // The setting is the most strokes a big screen gets. Small screens get fewer, so the map stays readable.
    const count = Math.min(n, Math.round(n * Math.min(1, w * h / 7e5) * (deep ? 1.8 : 1)));
    overlay.setProps({layers: [new InkLayer({id: 'ink', data: [0], ink, count: calm() ? (Math.ceil(w / 74) + 1) * (Math.ceil(h / 74) + 1) : count, still: calm()}), ...model]});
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
    look(k, now) { const to = {center: [k.lon, k.lat], zoom: k.z, pitch: tilted ? TILT : 0, bearing: tilted ? turn : 0}, tipping = Math.abs(map.getPitch() - to.pitch) > 1; now || o.still ? map.jumpTo(to) : map.easeTo({...to, duration: tipping ? 1100 : 650, easing: k => 1 - (1 - k) ** 3}); },
    // Where the camera must look so that a place shows up this many pixels away from the middle of the tilted view.
    aim(t, [x, y], z) { const v = view(t.lon, t.lat, z, TILT, turn), g = v.unproject([sheet.cam.w / 2 + x, sheet.cam.h / 2 + y]); return {lon: 2 * t.lon - g[0], lat: 2 * t.lat - g[1], z}; },
    tilt(v) { tilted = v; turn = TURN; field = null; },
    zoom(d) { map.easeTo({zoom: map.getZoom() + d, duration: o.still ? 0 : 260}); }, north() { turn = 0; field = null; }, halt() { map.stop(); },
    model(d, marks) { const eye = {km: 40075.017 * Math.cos(sheet.cam.lat * Math.PI / 180) / (512 * 2 ** sheet.cam.z), free: sheet.free()}, a = relief.show(d, eye), b = relief.ground(marks, eye); if ((a || b) && !raf) draw(); return a; }, raise(v) { if (!relief.raise(v)) return false; if (!raf) draw(); return true; }, height: (lat, lon) => relief.height(lat, lon), recolour() { relief.look(); if (!raf) draw(); },
    resize() { map.resize(); if (!raf) draw(); }, wind(w) { wind = w; go(); }, rate(r) { aim = r; }, hold(v) { held = v; },
    options(n) { const q = n.quality !== o.quality, c = !!n.calm !== !!o.calm; o = {...o, ...n}; retheme(); if (c && drawn === o.theme && map.style?._loaded) hush(map, o.theme, o.calm); if (q) { drop = false; frames = slow = 0; map.setPixelRatio(ratio(o.quality)); overlay.setProps({useDevicePixels: ratio(o.quality)}); } go(); },
    stats: () => ({strokes: wind && o.wind ? calm() ? 'arrows' : QUALITY[drop ? 'low' : o.quality][1] : 0, running: !!raf, sheet: which, theme: drawn, time, rate, drop, ratio: map.getPixelRatio(), pitch: map.getPitch(), terraces: relief.sets.filter(s => !s.gone).flatMap(s => s.data).reduce((m, d) => Math.max(m, d.n + 1), 0)})};
}
