// The survey sheet: camera, contours, trails, pins and callouts.
// It draws on plain paper by itself. The map engine (engine.js) is attached later and drives the same camera.
import {Contours} from './contours.js';

const NS = 'http://www.w3.org/2000/svg', BASE = 12, RAD = Math.PI / 180;
export const $ = (s, r = document) => r.querySelector(s);
export const svg = (n, a = {}) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); return e; };
const X = (lon, z) => (lon + 180) / 360 * 512 * 2 ** z;
const Y = (lat, z) => (.5 - Math.log(Math.tan(Math.PI / 4 + lat * RAD / 2)) / (2 * Math.PI)) * 512 * 2 ** z;
const LON = (x, z) => x / (512 * 2 ** z) * 360 - 180;
const LAT = (y, z) => (2 * Math.atan(Math.exp((.5 - y / (512 * 2 ** z)) * 2 * Math.PI)) - Math.PI / 2) / RAD;

export function createSheet(stage, {onClick, metric, label}) {
  const cam = {lat: 40.4, lon: -79.92, z: 10.5, w: 1, h: 1};
  const pinBox = $('#pins', stage), callout = $('#callout', stage), over = $('#overlay', stage), grat = $('#graticule', stage);
  let engine = null, tilted = false, fitted = null, fork = null, wound = 1, origin = {lat: 40.4, lon: -79.92}, inset = () => ({}), pins = [], active = null, wind = null;
  const main = layer(over), yes = layer($('#side-yes svg', stage)), no = layer($('#side-no svg', stage));
  const trails = svg('g', {class: 'trails'}); main.g.prepend(trails);

  function layer(root) {
    const g = svg('g'), under = svg('g', {class: 'under'}); root.append(g); g.append(under);
    return {root, g, under, area: new Contours(g, root.id || root.parentNode.id)};
  }
  // The flat place of a point, before any tilt. The drawing groups always use this one.
  const flat = (lat, lon) => ({x: X(lon, cam.z) - X(cam.lon, cam.z) + cam.w / 2, y: Y(lat, cam.z) - Y(cam.lat, cam.z) + cam.h / 2});
  // Where a point is on the screen. A height in metres lifts it off the ground when the map is tilted.
  const project = (lat, lon, up = 0) => { if (!cam.view) return flat(lat, lon); const [x, y] = cam.view.project([lon, lat, up]); return {x, y}; };
  const unproject = (x, y) => { if (!cam.view) return unflat(x, y); const [lon, lat] = cam.view.unproject([x, y]); return {lat, lon}; };
  const flatten = (x, y) => { const g = unproject(x, y), f = flat(g.lat, g.lon); return [f.x, f.y]; };
  const unflat = (x, y) => ({lat: LAT(Y(cam.lat, cam.z) + y - cam.h / 2, cam.z), lon: LON(X(cam.lon, cam.z) + x - cam.w / 2, cam.z)});
  // Drawing coordinates: pixels at a fixed zoom, measured from the case centre. Panning only moves the group.
  const plot = (lat, lon) => [X(lon, BASE) - X(origin.lon, BASE), Y(lat, BASE) - Y(origin.lat, BASE)];
  const kmPx = lat => (Y(lat, BASE) - Y(lat + 1 / 110.57, BASE));

  // The one matrix that lays the flat drawing on the tilted ground, found from four matching points.
  function warp() {
    if (!cam.view) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]]; const c = [cam.w / 2, cam.h / 2], M = [];
    for (const [a, b] of [[-90, -90], [90, -90], [90, 90], [-90, 90]]) { const x = c[0] + a, y = c[1] + b, g = unflat(x, y), s = project(g.lat, g.lon); M.push([x, y, 1, 0, 0, 0, -x * s.x, -y * s.x, s.x], [0, 0, 0, x, y, 1, -x * s.y, -y * s.y, s.y]); }
    for (let i = 0; i < 8; i++) { let p = i; for (let r = i + 1; r < 8; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r; [M[i], M[p]] = [M[p], M[i]]; for (let r = 0; r < 8; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let k = i; k < 9; k++) M[r][k] -= f * M[i][k]; } }
    const h = M.map((r, i) => r[8] / r[i]); return [h.slice(0, 3), h.slice(3, 6), [h[6], h[7], 1]];
  }
  let lastK = 0, bent = false;
  function sync() {
    if (cam.view || bent) { const [a, b, c] = warp(); bent = !!cam.view; over.style.transform = bent ? `matrix3d(${a[0]},${b[0]},0,${c[0]},${a[1]},${b[1]},0,${c[1]},0,0,1,0,${a[2]},${b[2]},0,${c[2]})` : ''; stage.style.setProperty('--bear', (cam.b || 0) + 'deg'); }
    const o = flat(origin.lat, origin.lon), k = 2 ** (cam.z - BASE);
    for (const l of [main, yes, no]) l.g.setAttribute('transform', `translate(${o.x} ${o.y}) scale(${k})`);
    if (Math.abs(k - lastK) > 1e-6) { lastK = k; for (const l of [main, yes, no]) l.area.scale(k); }
    for (const p of pins) { const q = project(p.lat, p.lon, p.up); p.el.style.left = q.x + 'px'; p.el.style.top = q.y + 'px'; if (p.wide) p.el.classList.toggle('flip', q.x + p.wide > cam.w - (cam.w > 800 ? 8 : 62) && q.x > p.wide + 8); }
    apart(); if (active) place(); if (spot) pinTag();
    graticule();
  }
  // The map key lies over the map, so names keep clear of it too.
  let keep = null; const key = document.querySelector('#mapkey');
  if (key) new ResizeObserver(() => { const r = key.getBoundingClientRect(); keep = r.width ? {x: r.left, y: r.top, w: r.width, h: r.height} : null; apart(); graticule(); }).observe(key);
  // Names of places that sit close together move down or up, so none covers another.
  function apart() {
    const taken = keep ? [keep] : []; for (const p of pins) { if (!p.wide) continue; const b = p.el.querySelector('b'), q = project(p.lat, p.lon, p.up), x = p.el.classList.contains('flip') ? q.x - p.wide : q.x + 15, h = p.tall, y = q.y + p.rise;
      const hit = d => taken.some(r => x < r.x + r.w + 4 && r.x < x + p.wide + 4 && y + d < r.y + r.h + 3 && r.y < y + d + h + 3), dy = [0, h + 4, -h - 4, 2 * h + 8, -2 * h - 8].find(d => !hit(d)) ?? 0;
      taken.push({x, y: y + dy, w: p.wide, h}); b.style.transform = dy ? `translateY(${dy}px)` : ''; }
  }
  // Crosses and edge labels like a printed survey sheet, plus the scale bar.
  function graticule() {
    const c = [[0, 0], [cam.w, 0], [0, cam.h], [cam.w, cam.h]].map(p => unproject(...p)), la0 = c.map(p => p.lat), lo0 = c.map(p => p.lon), a = {lat: Math.max(...la0), lon: Math.min(...lo0)}, b = {lat: Math.min(...la0), lon: Math.max(...lo0)}, tip = !!cam.view, span = b.lon - a.lon, steps = [30, 10, 5, 2, 1, .5, .2, .1, .05, .02, .01, .005];
    const step = steps.find(s => span / s >= 3) || .005, dp = step >= 1 ? 0 : step >= .1 ? 1 : step >= .01 ? 2 : 3; let d = '', ticks = '', out = '';
    // A label is about 48px wide. One that the clipboard, the map key or the edge would cut is left out.
    const board = document.querySelector('#board')?.getBoundingClientRect(), covers = [innerWidth > 800 && board, keep && {left: keep.x, right: keep.x + keep.w}].filter(Boolean), clear = x => x >= 0 && x + 50 <= cam.w && !covers.some(r => x + 4 < r.right + 4 && x + 50 > r.left - 4);
    for (let lo = Math.ceil(a.lon / step) * step; lo < b.lon; lo += step) { const x = project(cam.lat, lo).x;
      if (!tip && clear(x)) out += `<text x="${x + 4}" y="11">${Math.abs(lo).toFixed(dp)}°${lo < 0 ? 'W' : 'E'}</text>`; if (!tip) ticks += `M${x} 0v7`;
      for (let la = Math.ceil(b.lat / step) * step; la < a.lat; la += step) { const q = tip ? project(la, lo) : {x, y: project(la, lo).y}; d += `M${q.x - 5} ${q.y}h10M${q.x} ${q.y - 5}v10`; } }
    grat.innerHTML = `<path d="${d}"/><path class="ticks" d="${ticks}"/>${out}`;
    const [f, u] = metric(), per = 40075.017 * Math.cos(cam.lat * RAD) / (512 * 2 ** cam.z) * f, nice = [.1, .2, .5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000].find(n => n / per > 55) || 5000;
    const bar = $('#scale', stage); bar.style.width = nice / per + 'px'; bar.textContent = nice + ' ' + u;
  }
  function look(lat, lon, z, still, soft) { fitted = null; Object.assign(cam, {lat, lon, z}); if (engine) engine.look(cam, still, soft); else sync(); }
  // pad overrides the insets, to put the middle of the frame somewhere in particular.
  function fit([[s, w], [n, e]], still, room = 0, pad = null, soft = false) {
    const p = {top: 40, right: 40, bottom: 40, left: 40, ...inset(), ...pad?.()}; p.top += room;
    const W = Math.max(80, cam.w - p.left - p.right), H = Math.max(80, cam.h - p.top - p.bottom);
    // Tilted, the ground looks shorter from top to bottom, and the near edge looks wider.
    const deep = tilted && engine, z = Math.min(16, Math.log2(Math.min(W / (X(e, 0) - X(w, 0)) * (deep ? .84 : 1), H / (Y(s, 0) - Y(n, 0)) * (deep ? 1.08 : 1))));
    if (deep) { const t = engine.aim({lat: LAT((Y(s, z) + Y(n, z)) / 2, z), lon: (e + w) / 2}, [(p.left - p.right) / 2, (p.top - p.bottom) / 2 + H * .03], z); look(t.lat, t.lon, t.z, still, soft); fitted = [[[s, w], [n, e]], room, pad]; return; }
    const cx = (X(e, z) + X(w, z)) / 2 - (p.left - p.right) / 2, cy = (Y(s, z) + Y(n, z)) / 2 - (p.top - p.bottom) / 2;
    look(LAT(cy, z), LON(cx, z), z, still, soft); fitted = [[[s, w], [n, e]], room, pad];
  }
  // A new window size frames the same places again, unless the person has moved the map. Small height changes are only a phone's address bar.
  let framed = null, later = 0;
  function size() {
    const r = stage.getBoundingClientRect(); cam.w = r.width; cam.h = r.height; engine?.resize();
    // Labels change shape with the window, so their sizes are read again.
    for (const p of pins) { const b = p.el.querySelector('b'); if (b) { p.wide = b.offsetWidth + 16; p.tall = b.offsetHeight; p.rise = b.offsetTop; } } sync(); framed ||= [cam.w, cam.h];
    if (cam.w === framed[0] && Math.abs(cam.h - framed[1]) < 120) return; clearTimeout(later);
    later = setTimeout(() => { framed = [cam.w, cam.h]; if (fitted && !api.touched) fit(fitted[0], true, fitted[1], fitted[2]); }, 150);
  }
  new ResizeObserver(size).observe(stage);
  // Without the engine (still loading, or no WebGL2) a click on the paper still gives a place.
  stage.addEventListener('click', e => { if (engine || e.target.closest('button,[role=slider]')) return; const r = stage.getBoundingClientRect(); onClick(unproject(e.clientX - r.left, e.clientY - r.top)); });

  // ---- Pins and the one shared callout ----
  function pin(lat, lon, cls, {text = '', name = '', label: l = '', size: s = '', click, tip} = {}) {
    const el = document.createElement(click || tip ? 'button' : 'div'); el.className = 'pin ' + cls; if (s) el.dataset.size = s;
    if (el.type) el.type = 'button';
    const i = document.createElement('i'); i.textContent = text; el.append(i);
    if (l) { const b = document.createElement('b'); b.textContent = l; el.append(b); }
    if (name || tip) el.setAttribute('aria-label', name || tip); else el.setAttribute('aria-hidden', 'true');
    const p = {lat, lon, el, tip, up: tilted && engine ? engine.height(lat, lon) : 0}; pins.push(p); pinBox.append(el);
    p.wide = l ? el.querySelector('b').offsetWidth + 16 : 0; p.tall = l ? el.querySelector('b').offsetHeight : 0; p.rise = l ? el.querySelector('b').offsetTop : 0; const q = project(lat, lon, p.up); el.style.left = q.x + 'px'; el.style.top = q.y + 'px'; if (l) sync();
    if (tip) { el.onpointerenter = el.onfocus = () => point(p); el.onpointerleave = el.onblur = () => active === p && point(null); }
    if (click) el.onclick = e => { e.stopPropagation(); click(e); }; else if (tip) el.onclick = e => { e.stopPropagation(); point(p); };
    engine?.avoid(); return p;
  }
  function unpin(list) { for (const p of list) { p.el.remove(); if (active === p) point(null); if (spot === p) tag(null); } pins = pins.filter(p => !list.includes(p)); engine?.avoid(); }
  // The places on screen that names on the map should keep out of.
  function taken() {
    const s = stage.getBoundingClientRect(), out = [];
    // The small dots of neighbours not yet asked are left out: there are so many that the town names would go.
    for (const p of pins) { if (p.el.classList.contains('person')) continue; const q = project(p.lat, p.lon, p.up), ring = p.el.classList.contains('peak') ? 11 : 0;
      for (const e of p.el.children) { if (!e.offsetWidth) continue; const label = e.tagName === 'B', dy = label && e.style.transform ? parseFloat(e.style.transform.slice(11)) || 0 : 0, more = label ? 0 : ring;
        out.push({x: q.x + e.offsetLeft - more, y: q.y + e.offsetTop + dy - more, w: e.offsetWidth + 2 * more, h: e.offsetHeight + 2 * more}); } }
    for (const id of ['#board', '#mapkey', '.mast']) { const r = document.querySelector(id)?.getBoundingClientRect(); if (!r?.width) continue; const x = r.left - s.left, y = r.top - s.top;
      out.push({x: x - 6, y, w: 12, h: r.height}, {x: x + r.width - 6, y, w: 12, h: r.height}, {x, y: y - 6, w: r.width, h: 12}, {x, y: y + r.height - 6, w: r.width, h: 12}); }
    return out;
  }
  function point(p) {
    if (active) active.el.classList.remove('active'); active = p; callout.hidden = !p; if (!p) return;
    p.el.classList.add('active'); callout.textContent = p.tip; place();
  }
  // Browsers without CSS anchor positioning get a plain absolute place, flipped by hand near the edges.
  const anchored = CSS.supports('position-try-fallbacks', 'flip-block');
  function place() {
    if (anchored) return; const q = project(active.lat, active.lon, active.up), w = callout.offsetWidth, h = callout.offsetHeight;
    callout.style.left = Math.max(6, Math.min(cam.w - w - 6, q.x - w / 2)) + 'px'; callout.style.top = (q.y - h - 16 < 4 ? q.y + 16 : q.y - h - 16) + 'px';
  }

  // ---- The label tied to the place that is being asked ----
  let spot = null; const note = $('#asktag', stage);
  function tag(p, text) { spot?.el.classList.remove('spot'); spot = p; note.hidden = !p; if (!p) return; p.el.classList.add('spot'); note.textContent = text; pinTag(); }
  function pinTag() { if (anchored) return; const q = project(spot.lat, spot.lon, spot.up), w = note.offsetWidth; note.style.transform = `translate(${Math.max(6, Math.min(cam.w - w - 6, q.x - w / 2))}px,${q.y + (tilted ? -98 : 22)}px)`; }

  // ---- Relief: the same areas as a stepped model, only while the map is tilted ----
  let ride = 0;
  function relief() {
    if (!engine) return; const l = fork ? fork === 'yes' ? yes : no : main, d = tilted && l.data?.cells.length ? l.data : null; engine.model(d, tilted && fork && l.data?.ghost ? l.data.marks : null); lift(); }
  // Markers ride up and down with the terraces they stand on.
  function lift() { cancelAnimationFrame(ride); const from = pins.map(p => [p, p.up || 0, tilted ? engine.height(p.lat, p.lon) : 0]).filter(x => Math.abs(x[1] - x[2]) > 1), t0 = performance.now(); if (!from.length) return;
    const run = t => { const k = Math.min(1, Math.max(0, (t - t0) / 420)), e = 1 - (1 - k) ** 3; for (const [p, a, b] of from) p.up = a + (b - a) * e; sync(); if (k < 1) ride = requestAnimationFrame(run); }; ride = requestAnimationFrame(run); }

  // ---- Trails: each "yes" followed back up the wind. k is how far back, in steps of ten minutes. ----
  let runs = [];
  function setTrails(from, paths) {
    trails.replaceChildren(); runs = []; hot = null; const first = Object.keys(paths)[0]; if (first === undefined) return;
    for (const r of from) { const p = paths[String(r.t)] || paths[first], [x, y] = plot(r.lat, r.lon), u = kmPx(r.lat), pts = p.map(q => [x - q[0] * u, y - q[1] * -u, q[2] * u]);
      const line = svg('path', {'vector-effect': 'non-scaling-stroke'}), puff = svg('circle', {'vector-effect': 'non-scaling-stroke', fill: 'url(#puff)'}); const g = svg('g'); g.append(puff, line); trails.append(g); runs.push({pts, line, puff, g}); }
  }
  function back(k, done) {
    trails.classList.toggle('done', !!done);
    // With time wound back, the model sinks low so that the trails can be seen.
    const low = k > 0 && !done ? .25 : 1; if (low !== wound) { wound = low; if (engine?.raise(low) && tilted) lift(); }
    trails.style.display = k > 0 ? '' : 'none'; if (k <= 0) return;
    for (const {pts, line, puff} of runs) { const e = Math.min(k, pts.length - 1), i = Math.floor(e), f = e - i, a = pts[i], b = pts[Math.min(i + 1, pts.length - 1)], m = a.map((v, j) => v + (b[j] - v) * f);
      line.setAttribute('d', 'M' + pts.slice(0, i + 1).concat([m]).map(q => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('L')); puff.setAttribute('cx', m[0]); puff.setAttribute('cy', m[1]); puff.setAttribute('r', m[2]); }
  }
  // A faint trail comes forward when it is pointed at or tapped. The nearest one wins where they overlap.
  let hot = null;
  function aim(e) {
    if (!runs.length || trails.style.display === 'none') return; const r = stage.getBoundingClientRect(), o = flat(origin.lat, origin.lon), k = 2 ** (cam.z - BASE), f = flatten(e.clientX - r.left, e.clientY - r.top), x = (f[0] - o.x) / k, y = (f[1] - o.y) / k; let best = null, far = Infinity;
    for (const run of runs) { const d = Math.hypot(x - run.puff.getAttribute('cx'), y - run.puff.getAttribute('cy')), near = Math.min(...run.pts.map(q => Math.hypot(x - q[0], y - q[1]))) * k; if ((d < +run.puff.getAttribute('r') || near < 14) && Math.min(d, near / k) < far) { far = Math.min(d, near / k); best = run; } }
    if (best === hot) return; hot?.g.classList.remove('hot'); hot = best; hot?.g.classList.add('hot');
  }
  stage.addEventListener('pointermove', aim, {passive: true}); stage.addEventListener('pointerdown', aim, {passive: true});
  function ring(l, lat, lon, km, cls) { const [x, y] = plot(lat, lon); l.under.append(svg('circle', {cx: x, cy: y, r: km * kmPx(lat), class: cls, 'vector-effect': 'non-scaling-stroke'})); }
  function link(l, a, b, cls) { const p = plot(...a), q = plot(...b); l.under.append(svg('line', {x1: p[0], y1: p[1], x2: q[0], y2: q[1], class: cls, 'vector-effect': 'non-scaling-stroke'})); }
  const clearMarks = () => { for (const l of [main, yes, no]) l.under.replaceChildren(); };

  const api = {
    touched: false, cam, main, yes, no, project, unproject, flat, flatten, warp, tag, taken, fit, look, pin, unpin, point, setTrails, back, ring, link, clearMarks, sync,
    get pins() { return pins; }, get engine() { return engine; },
    origin(lat, lon) { if (lat === origin.lat && lon === origin.lon) return; origin = {lat, lon}; sync(); },
    draw(l, cells, o = {}) { l.area.set(cells, origin, plot, o); const s = o.step || .5; l.data = {cells, origin, step: s, ghost: o.ghost}; if (o.ghost) l.data.marks = l === no && yes.data?.ghost === o.ghost ? yes.data.marks : {ghost: o.ghost, circle: o.circle, origin, step: s}; if (l === main && !fork) relief(); },
    // Which of the two possible answers the model shows. Null means the case as it is now.
    fork(k) { fork = k; relief(); },
    tilt(v) { if (!engine || v === tilted) return; tilted = v; engine.tilt(v); const f = fitted; if (f && !this.touched) fit(f[0], false, f[1], f[2]); else look(cam.lat, cam.lon, cam.z); relief(); },
    get tilted() { return tilted; },
    free: () => { const p = {top: 40, bottom: 40, ...inset()}; return Math.max(120, cam.h - p.top - p.bottom); },
    clearPins() { unpin([...pins]); }, setInset(f) { inset = f; },
    wind(w) { wind = w; engine?.wind(w); }, gust() { engine?.gust(); },
    zoom(d) { this.touched = true; engine ? engine.zoom(d) : look(cam.lat, cam.lon, Math.max(1, Math.min(16, cam.z + d))); }, north() { engine?.north(); }, halt() { engine?.halt(); }, rate(r) { engine?.rate(r); }, hold(v) { engine?.hold(v); }, options(o) { return engine?.options(o); }, retheme() { for (const l of [main, yes, no]) l.area.again(); engine?.recolour(); },
    attach(e) { engine = e; engine.wind(wind); engine.avoid(); }, moved(c) { Object.assign(cam, c); sync(); }
  };
  return api;
}
