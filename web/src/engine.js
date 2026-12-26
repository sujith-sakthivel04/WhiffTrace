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
const CASE_WIND = .65;
export const QUALITY = {auto: [1.5, 2000], high: [2, 4500], low: [1, 800]};
// Streak density from Settings: a share of the strokes, and the spacing of the still arrows.
const DENSITY = {sparse: [.45, 108], balanced: [1, 74], dense: [1.8, 56]};
// The place names that can be switched off. City names stay.
const PLACES = ['place-small', 'place-mid', 'place-town'];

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
  async function retheme() { const want = o.theme; if (drawn === want || !drawn) return; await Promise.all((want === 'print' ? PRINT : FLAT).map(f => document.fonts.load(f))).catch(() => {}); if (want !== o.theme || !map.style?._loaded || !map.getStyle()?.layers.length) return; drawn = want; const now = o.still || document.documentElement.classList.contains('sweep'); repaint(map, sheetStyle(), now ? 0 : 300); if (now) map.redraw(); }
  map.on('style.load', retheme);
  const named = () => { for (const id of PLACES) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', o.names === false ? 'none' : 'visible'); };
  map.on('style.load', named);
  async function choose() {
    const at = map.getCenter(), want = inBox(at) && map.getZoom() > 7 ? 'local' : 'world'; if (want === which) return; which = want;
    try { if (want === 'world' && !world) { const r = await fetch(FALLBACK, {signal: AbortSignal.timeout(12000)}); if (!r.ok) throw 0; world = await r.json(); } if (which !== want) return; map.setStyle(sheetStyle(), {diff: false}); drawn = o.theme; onLost?.(false); }
    catch { if (which === want) { map.setStyle({version: 8, sources: {}, layers: []}); onLost?.(true); setTimeout(() => { if (which === want) { which = ''; choose(); } }, 30000); } }
  }
  map.on('moveend', choose); choose();
  map.on('error', () => {});
  // ---- Names keep clear ----
  // Markers, their labels and the edges of the panels each hold their place with an invisible picture. The layer is
  // drawn last, so it is placed first, and the names on the map give way to it.
  let asked = 0; const nothing = {type: 'FeatureCollection', features: []};
  function avoid() { clearTimeout(asked); asked = setTimeout(space, 120); }
  function space() {
    if (dead || !map.style?._loaded) return avoid();
    if (!map.getSource('clear')) { map.addSource('clear', {type: 'geojson', data: nothing}); map.addLayer({id: 'clear', type: 'symbol', source: 'clear', layout: {'icon-image': ['get', 'i'], 'icon-anchor': 'top-left', 'icon-allow-overlap': true, 'icon-padding': 1}}); }
    const features = sheet.taken().map(r => { const w = Math.max(4, Math.ceil(r.w / 4) * 4), h = Math.max(4, Math.ceil(r.h / 4) * 4), i = `clear${w}x${h}`; if (!map.hasImage(i)) map.addImage(i, {width: w, height: h, data: new Uint8Array(w * h * 4)});
      const at = map.unproject([r.x, r.y]); return {type: 'Feature', properties: {i}, geometry: {type: 'Point', coordinates: [at.lng, at.lat]}}; });
    map.getSource('clear').setData({type: 'FeatureCollection', features});
  }
  map.on('style.load', avoid); map.on('moveend', avoid);
  for (const s of ['#board', '#mapkey']) { const e = document.querySelector(s); if (e) new ResizeObserver(avoid).observe(e); }
  // ---- Tilt ----
  // The same camera sums that deck.gl uses, so markers, terraces and wind all land on the same spot.
  let tilted = false, turn = TURN; const view = (lon, lat, zoom, pitch, bearing) => new WebMercatorViewport({width: sheet.cam.w, height: sheet.cam.h, longitude: lon, latitude: lat, zoom, pitch, bearing});
  const moved = () => { const m = map.getCenter(), z = map.getZoom(), p = map.getPitch(), b = map.getBearing(); sheet.moved({lat: m.lat, lon: m.lng, z, b, view: p > .01 || Math.abs(b) > .01 ? view(m.lng, m.lat, z, p, b) : null}); };
  map.on('move', moved); map.on('click', e => onClick({lat: e.lngLat.lat, lon: e.lngLat.lng}));

  // ---- Ink wind ----
  let gustAt = 0, gale = 0, shown = 0, wind = null, leaving = null, fade = 1, rate = 1, aim = 1, time = 40, raf = 0, last = 0, held = false, seen = true, pointer = [-999, -999], bend = 0, near = 0, slow = 0, frames = 0, drop = false, tick = 0, beat = 0, weak = 0;
  // The strokes drift by adding up small steps, so a new wind turns them without making them jump.
  let target = [-999, -999], stirred = 0, air = null, travel = null, drift = [0, 0], home = null;
  const still = matchMedia('(prefers-reduced-motion:reduce)');
  const heading = w => [Math.sin(w.towards * Math.PI / 180), -Math.cos(w.towards * Math.PI / 180)], pace = w => 14 + Math.min(9, w.speed) * 11;
  const overlay = new MapboxOverlay({interleaved: false, layers: [], effects: [light()], useDevicePixels: ratio(o.quality), pickingRadius: 0, _typedArrayManagerProps: {overAlloc: 1}}); map.addControl(overlay);
  // The light setting also has solid panels: seeing the moving map through frosted glass is the most work of all.
  const lite = () => document.documentElement.toggleAttribute('data-lite', drop || o.quality === 'low'); lite();
  const calm = () => o.still || still.matches, relief = new Relief(); relief.changed = () => { if (!raf) draw(); };
  // The ground that can be seen when tilted, in flat pixels. It depends only on the window size, so strokes never jump while the map moves.
  let field = null; const ground = () => { const {w, h} = sheet.cam; if (field?.w === w && field.h === h) return field; const v = view(0, 0, 10, TILT, turn), px = 512 * 2 ** 10 / 360, c = [[0, 0], [w, 0], [0, h], [w, h]].map(p => v.unproject(p)), x = c.map(p => p[0] * px + w / 2), y = c.map(p => h / 2 - p[1] * px), org = [Math.min(...x) - 80, Math.min(...y) - 80]; return field = {w, h, org, tile: [Math.max(...x) + 80 - org[0], Math.max(...y) + 80 - org[1]]}; };
  // Where the likely area is, as a circle on the flat drawing. It is worked out again only for a new area.
  let holeOf = null, holeAt = null;
  function hole() {
    const d = sheet.main.data; if (d !== holeOf) { holeOf = d; holeAt = null; const cells = d?.cells || [], top = cells.reduce((a, c) => Math.max(a, c[2]), 0), near = cells.filter(c => c[2] >= top * .25), n = near.reduce((a, c) => a + c[2], 0);
      if (n) { const lat = near.reduce((a, c) => a + c[0] * c[2], 0) / n, lon = near.reduce((a, c) => a + c[1] * c[2], 0) / n, kx = 111.32 * Math.cos(lat * Math.PI / 180), far = near.reduce((a, c) => a + c[2] * (((c[0] - lat) * 110.57) ** 2 + ((c[1] - lon) * kx) ** 2), 0) / n; holeAt = {lat, lon, km: Math.max(.4, Math.sqrt(far) * 1.6)}; } }
    if (!holeAt) return [0, 0, 0, 0]; const a = sheet.flat(holeAt.lat, holeAt.lon); return [a.x, a.y, a.y - sheet.flat(holeAt.lat + holeAt.km / 110.57, holeAt.lon).y, 0];
  }
  function draw() {
    // Strokes follow the ground when the map is moved, and stay put when it is only zoomed.
    { const {w, h, lat, lon} = sheet.cam; if (home && home.w === w && home.h === h) { const q = sheet.flat(home.lat, home.lon); drift = [drift[0] + q.x - w / 2, drift[1] + q.y - h / 2]; } home = {lat, lon, w, h}; }
    const blow = wind || leaving, live = blow && o.wind, model = relief.layers(); if (!live) return overlay.setProps({layers: model});
    const flow = active() && air || blow, fine = o.theme !== 'print', w = sheet.cam.w, h = sheet.cam.h, deep = tilted || !!sheet.cam.view, room = deep ? ground() : {org: [-80, -80], tile: [w + 160, h + 160]}, m = sheet.warp(), [share, gap] = DENSITY[o.density] || DENSITY.balanced, at = bend > .001 && deep && sheet.cam.view ? sheet.flatten(...pointer) : pointer, n = QUALITY[drop ? 'low' : o.quality][1], [r, g, b, v] = windInk(o.theme);
    const ink = {color: [r / 255, g / 255, b / 255, (deep ? .28 : calm() ? .5 : o.calm ? v * CASE_WIND : v) * fade * (1 + gale)], hole: fine ? hole() : [0, 0, 0, 0], fine: fine ? 1 : 0, size: [w, h], pan: drift.map((v, i) => v % room.tile[i]), travel: travel || heading(flow).map(v => v * pace(flow) * time), dir: heading(flow), pointer: at, ...room, m0: [...m[0], 0], m1: [...m[1], 0], m2: [...m[2], 0], time, speed: pace(flow), len: calm() ? 30 : fine ? 70 + Math.min(9, flow.speed) * 22 : 40 + Math.min(9, flow.speed) * 14, width: (fine && !calm() ? 1.8 : 2.2) * (1 + .4 * gale), bend, arrows: calm() ? 1 : 0, gap};
    // The setting is the most strokes a big screen gets. Small screens get fewer, so the map stays readable.
    const count = shown = calm() ? (Math.ceil(w / gap) + 1) * (Math.ceil(h / gap) + 1) : Math.round(share * (fine ? .85 : 1) * Math.min(n, Math.round(n * Math.min(1, w * h / 7e5) * (deep ? 1.8 : 1))));
    overlay.setProps({layers: [new InkLayer({id: 'ink', data: [0], ink, count, still: calm()}), ...model]});
  }
  const active = () => (wind || leaving) && o.wind && !calm() && !document.hidden && seen && !dead;
  function loop(t) {
    raf = 0; if (!active()) return; if (last && t - tick < 400) { frames++; slow += t - tick; } tick = t;
    // On Auto, a device that cannot keep up for three stretches of 30 pictures in a row gets the light setting without being asked.
    if (frames === 30) { weak = slow / 30 > 30 ? weak + 1 : 0; frames = slow = 0; if (o.quality === 'auto' && !drop && weak > 2) { drop = true; lite(); map.setPixelRatio(1); overlay.setProps({useDevicePixels: 1}); } }
    // The strokes drift slowly, so 30 pictures a second look the same and cost half. The header and footer (shell.js)
    // keep the same beat, so that the screen is not put together again in between.
    if (o.quality !== 'high' && last && beat === (beat = Math.floor(t / 33.4)) && !near && bend < .02 && !gustAt && !map.isMoving()) { raf = requestAnimationFrame(loop); return; }
    const dt = Math.min(.05, (t - last) / 1000); last = t;
    rate += (aim - rate) * Math.min(1, dt * 7); time += dt * rate;
    // A changed wind swings round over about a third of a second.
    const ease = tau => 1 - Math.exp(-dt / tau);
    // The strokes come and go over 400 ms.
    if (wind) fade = Math.min(1, fade + dt / .4); else if ((fade -= dt / .4) <= 0) { fade = 0; leaving = null; return draw(); }
    const blow = wind || leaving;
    if (!air) air = {...blow}; else { air.towards += (((blow.towards - air.towards) % 360 + 540) % 360 - 180) * ease(.12); air.speed += (blow.speed - air.speed) * ease(.12); }
    const step = heading(air).map(v => v * pace(air)); gale = gustAt ? Math.sin(Math.PI * Math.min(1, (t - gustAt) / 2000)) : 0; if (t - gustAt > 2000) gustAt = 0;
    travel = travel ? travel.map((v, i) => v + step[i] * dt * rate * (1 + 9 * gale)) : step.map(v => v * time);
    // The wake rises at once while the pointer moves, and has died away about 450 ms after it stops or leaves.
    if (!held) { const on = near && !map.isMoving() && t - stirred < 100; bend += ((on ? 1 : 0) - bend) * ease(on ? .06 : .12); pointer = pointer.map((v, i) => v + (target[i] - v) * ease(.04)); }
    draw(); raf = requestAnimationFrame(loop);
  }
  const go = () => { if (active()) { if (!raf) { last = 0; raf = requestAnimationFrame(loop); } } else draw(); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else go(); });
  // Listened for on the whole stage, so the wake carries on over pins. The stroke canvas itself takes no events.
  const box = el.parentNode, stir = e => { if (held || map.isMoving()) return; const r = box.getBoundingClientRect(); target = [e.clientX - r.left, e.clientY - r.top]; if (bend < .02) pointer = target; near = 1; stirred = performance.now(); };
  for (const n of ['pointermove', 'pointerdown']) box.addEventListener(n, stir, {passive: true});
  for (const n of ['pointerleave', 'pointercancel']) box.addEventListener(n, () => near = 0, {passive: true});
  // Drawn again in the same frame as the camera, so the strokes never trail behind the map.
  map.on('move', draw); still.addEventListener('change', () => go());
  for (const n of ['dragstart', 'wheel', 'touchmove']) map.on(n, () => sheet.touched = true);
  map.on('remove', () => dead = true);

  return {map,
    look(k, now, soft) { const to = {center: [k.lon, k.lat], zoom: k.z, pitch: tilted ? TILT : 0, bearing: tilted ? turn : 0}, tipping = Math.abs(map.getPitch() - to.pitch) > 1; now || o.still ? map.jumpTo(to) : map.easeTo({...to, duration: soft ? 900 : tipping ? 1100 : 650, easing: soft ? k => k < .5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2 : k => 1 - (1 - k) ** 3}); },
    // Where the camera must look so that a place shows up this many pixels away from the middle of the tilted view.
    aim(t, [x, y], z) { const v = view(t.lon, t.lat, z, TILT, turn), g = v.unproject([sheet.cam.w / 2 + x, sheet.cam.h / 2 + y]); return {lon: 2 * t.lon - g[0], lat: 2 * t.lat - g[1], z}; },
    tilt(v) { tilted = v; turn = TURN; field = null; },
    zoom(d) { map.easeTo({zoom: map.getZoom() + d, duration: o.still ? 0 : 260}); }, north() { turn = 0; field = null; }, halt() { map.stop(); },
    model(d, marks) { const eye = {km: 40075.017 * Math.cos(sheet.cam.lat * Math.PI / 180) / (512 * 2 ** sheet.cam.z), free: sheet.free()}, a = relief.show(d, eye), b = relief.ground(marks, eye); if ((a || b) && !raf) draw(); return a; }, raise(v) { if (!relief.raise(v)) return false; if (!raf) draw(); return true; }, height: (lat, lon) => relief.height(lat, lon), recolour() { relief.look(); if (!raf) draw(); },
    gust() { gustAt = performance.now(); go(); },
    resize() { map.resize(); if (!raf) draw(); avoid(); }, avoid,
    wind(w) { if (w) { if (!wind) { fade = calm() ? 1 : 0; air = null; } leaving = null; } else if (wind) { leaving = calm() ? null : wind; fade = leaving ? fade : 1; } wind = w; go(); }, rate(r) { aim = r; }, hold(v) { held = v; },
    options(n) { const q = n.quality !== o.quality, c = !!n.calm !== !!o.calm; o = {...o, ...n}; const done = retheme(); named(); if (c && drawn === o.theme && map.style?._loaded) hush(map, o.theme, o.calm); if (q) { drop = false; frames = slow = weak = 0; lite(); map.setPixelRatio(ratio(o.quality)); overlay.setProps({useDevicePixels: ratio(o.quality)}); } go(); return done;},
    stats: () => ({strokes: wind && o.wind ? calm() ? 'arrows' : QUALITY[drop ? 'low' : o.quality][1] : 0, count: wind && o.wind ? shown : 0, running: !!raf, wake: bend, sheet: which, theme: drawn, time, rate, drop, ratio: map.getPixelRatio(), pitch: map.getPitch(), terraces: relief.sets.filter(s => !s.gone).flatMap(s => s.data).reduce((m, d) => Math.max(m, d.n + 1), 0)})};
}
