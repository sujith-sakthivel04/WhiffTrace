// The likely area as a stepped card model: seven matte terraces cut from the same belief grid as the flat map.
// Higher means more likely. The graphics card animates the heights, so nothing is rebuilt while they move.
import {PolygonLayer} from '@deck.gl/layers';
import {AmbientLight, DirectionalLight, LightingEffect} from '@deck.gl/core';
import {R, N, idx, blur, distance, raster, rings} from './contours.js';

// One soft light from above and behind the left shoulder: tops keep their exact colour, sides are a little darker.
export const light = () => new LightingEffect({ambient: new AmbientLight({intensity: 1}), sun: new DirectionalLight({intensity: 1, direction: [.45, .25, -.86]})});
const LEVELS = 7, MS = 420, out = k => 1 - (1 - k) ** 3, away = k => k ** 3;
// The build step may shorten #ffffff to #fff.
const hex = s => { s = s.trim().slice(1); if (s.length === 3) s = [...s].map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16)); };
const signed = r => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const within = ([x, y], r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };

// Puts each hole with the shape around it. The biggest ring always goes round the outside.
function shapes(list) {
  const all = list.map(r => ({r, a: signed(r)})).sort((a, b) => Math.abs(b.a) - Math.abs(a.a)); if (!all.length) return [];
  const turn = Math.sign(all[0].a), solid = all.filter(x => Math.sign(x.a) === turn).map(x => [x.r]);
  for (const x of all) if (Math.sign(x.a) === -turn) solid.filter(s => within(x.r[0], s[0])).at(-1)?.push(x.r);
  return solid;
}
// Drops points that nearly touch, so a ring can be moved sideways without folding over itself.
const tidy = (r, gap) => { const o = []; for (const p of r) if (!o.length || Math.hypot(p[0] - o.at(-1)[0], p[1] - o.at(-1)[1]) > gap) o.push(p); if (o.length > 4 && Math.hypot(o[0][0] - o.at(-1)[0], o[0][1] - o.at(-1)[1]) <= gap) o.pop(); return o.length > 3 ? o : r; };
// Moves a ring sideways, into the solid part.
function inset(r, d, turn) { return r.map((p, i) => { const a = r[(i + r.length - 1) % r.length], b = r[(i + 1) % r.length], x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y) || 1; return [p[0] - y / l * d * turn, p[1] + x / l * d * turn]; }); }
// A dashed line made of small flat pieces, so terraces in front of it hide it.
function dashes(r, w, on, off) {
  const list = []; let s = 0, cur = [r[0]], draw = true;
  const cut = () => { if (draw && cur.length > 1) { const side = d => cur.map((p, i) => { const a = cur[Math.max(0, i - 1)], b = cur[Math.min(cur.length - 1, i + 1)], x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y) || 1; return [p[0] - y / l * d, p[1] + x / l * d]; }); list.push([...side(w / 2), ...side(-w / 2).reverse()]); } };
  for (let i = 0; i < r.length; i++) { let a = r[i]; const b = r[(i + 1) % r.length];
    for (;;) { const l = Math.hypot(b[0] - a[0], b[1] - a[1]), left = (draw ? on : off) - s; if (l < left) { s += l; cur.push(b); break; } a = [a[0] + (b[0] - a[0]) * left / l, a[1] + (b[1] - a[1]) * left / l]; cur.push(a); cut(); cur = [a]; draw = !draw; s = 0; } }
  cut(); return list;
}

export class Relief {
  constructor() { this.sets = []; this.gen = 0; this.scale = 1; this.marks = null; this.look(); }
  // Colours come from the page, so a theme or the colour-blind safe palette reaches the model too.
  look() { const s = getComputedStyle(document.documentElement), v = n => hex(s.getPropertyValue(n)), a = v('--relief'), b = v('--stamp'); this.ink = v('--ink'); this.rim = v('--rim');
    this.tone = Array.from({length: LEVELS}, (_, n) => a.map((x, i) => Math.round(x + (b[i] - x) * n / (LEVELS - 1)))); this.edge = this.tone.map(c => c.map((x, i) => Math.round(x + (this.rim[i] - x) * +s.getPropertyValue('--rim-mix')))); this.key = JSON.stringify([this.tone, this.edge]); this.alpha = document.documentElement.dataset.theme === 'print' ? 1 : .58; this.sets.forEach(x => x.layer = null); if (this.marks) this.marks.layer = null; }
  // Shows another area. The old terraces sink while the new ones rise.
  show(d, eye) {
    const old = this.sets.at(-1); if (old?.d === d) return false;
    this.sets = this.sets.filter(s => !s.gone).slice(-1); for (const s of this.sets) { s.gone = true; s.layer = null; }
    if (d) this.sets.push({d, id: 't' + this.gen++, ...this.build(d, eye)}); else this.sets.push({d: null, id: 'none', data: []});
    clearTimeout(this.t); this.t = setTimeout(() => { this.sets = this.sets.filter(s => !s.gone); this.changed?.(); }, MS + 60); return true;
  }
  raise(v) { if (v === this.scale) return false; this.scale = v; this.sets.forEach(s => s.layer = null); return true; }
  // eye: how many km one pixel covers, and how many pixels high the free part of the map is.
  build({cells, origin, step, ghost}, {km, free}) {
    const g = raster(cells, origin, step), top = blur(g.rel), size = cells.length, area = size * step * step; let near = distance(g.all); for (let k = size > 60 ? 3 : size > 14 ? 1 : 0; k--;) near = blur(near);
    // Small areas are drawn on a finer grid around their own middle, so their terraces come out round and not as blocks.
    let x0 = N, x1 = 0, y0 = N, y1 = 0; g.all.forEach((v, n) => { if (v) { const i = n % N, j = (n - i) / N; x0 = Math.min(x0, i); x1 = Math.max(x1, i); y0 = Math.min(y0, j); y1 = Math.max(y1, j); } });
    const half = Math.max(x1 - x0, y1 - y0) / 2 + 2, up = Math.max(1, Math.min(4, Math.floor(R / half))), mx = up > 1 ? (x0 + x1) / 2 : R, my = up > 1 ? (y0 + y1) / 2 : R;
    const fine = f => { if (up === 1) return f; let o = new Float32Array(N * N); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = Math.max(0, Math.min(N - 1.001, mx + (i - R) / up)), y = Math.max(0, Math.min(N - 1.001, my + (j - R) / up)), a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b; o[idx(i, j)] = (f[idx(a, b)] * (1 - u) + f[idx(a + 1, b)] * u) * (1 - v) + (f[idx(a, b + 1)] * (1 - u) + f[idx(a + 1, b + 1)] * u) * v; } for (let k = up; k--;) o = blur(o); return o; };
    const edge = fine(near).map(v => v * up), belief = fine(top), inside = []; belief.forEach((v, n) => { if (edge[n] < 0) inside.push(v); }); inside.sort((a, b) => b - a);
    const deep = -edge.reduce((a, b) => Math.min(a, b), 0), gap = Math.min(.4, deep * .5 / LEVELS), best = inside[0] || 1;
    // About a seventh of the free map high. Of two possible areas the tighter one stands taller, up to a sensible shape.
    const was = ghost?.length ? ghost.length * step * step : area, high = Math.min(1.5 * Math.sqrt(area / Math.PI), km * free * .16 * Math.max(.6, Math.min(1.5, (was / area) ** .3))) * 1000, w = km * 1.25 / step * up, data = [];
    const ll = r => r.map(([i, j]) => [origin.lon + (mx + (i - R) / up - R + g.px) * step / g.kx, origin.lat + (R - my - (j - R) / up + g.py) * step / 110.57]);
    // Each terrace holds the most likely part of the one below it, so all seven are always there and higher always means more likely.
    for (let n = 0; n < LEVELS; n++) { const cut = inside[Math.floor(inside.length * (1 - n / LEVELS) ** 1.5 * .999)] ?? 0; let f = n ? belief.map((v, i) => Math.max((cut - v) / best * 12, edge[i] + gap * n)) : edge;
      const low = f.reduce((a, b) => Math.min(a, b), 9); if (low > -.5) f = f.map(v => v - low - .6); const z = high * (n + 1) / LEVELS;
      for (const s of shapes(rings(f).map(r => tidy(r, Math.max(.2, w * 1.5))))) { data.push({n, z, polygon: s.map(ll)});
        s.forEach((r, h) => { const turn = Math.sign(signed(r)) * (h ? -1 : 1), a = inset(r, w * .6, turn), b = inset(r, w * 1.6, turn); data.push({n, z: z + high * .004, rim: true, polygon: (h ? [b, a] : [a, b]).map(ll)}); }); } }
    return {data};
  }
  // Dashed lines on the ground: the area as it is now, and the 2 km circle the numbers talk about.
  ground(d, {km}) {
    if (this.marks?.d === d) return false; this.marks = d && {d, data: []}; if (!d) return true; const {origin, step, ghost, circle} = d, kx = 111.32 * Math.cos(origin.lat * Math.PI / 180), w = km * 1.5;
    const add = (r, a) => { for (const p of dashes(r, w, w * 4.5, w * 3.5)) this.marks.data.push({a, polygon: p.map(([x, y]) => [origin.lon + x / kx, origin.lat + y / 110.57])}); };
    if (ghost.length) { const {px, py, all} = raster(ghost, origin, step); let f = distance(all); for (let k = ghost.length > 60 ? 3 : 1; k--;) f = blur(f); for (const r of rings(f)) add(r.map(([i, j]) => [(i - R + px) * step, (R - j + py) * step]), 110); }
    if (circle) { const x = (circle[1] - origin.lon) * kx, y = (circle[0] - origin.lat) * 110.57; add(Array.from({length: 120}, (_, i) => [x + 2 * Math.cos(i * Math.PI / 60), y + 2 * Math.sin(i * Math.PI / 60)]), 200); }
    return true;
  }
  // The height of the model at a place, in metres, so markers can stand on it.
  height(lat, lon) { const s = this.sets.at(-1); let z = 0; for (const d of s?.data || []) if (!d.rim && d.z > z && within([lon, lat], d.polygon[0]) && !d.polygon.slice(1).some(h => within([lon, lat], h))) z = d.z; return z * this.scale; }
  layers() {
    const list = [], flat = {ambient: .72, diffuse: .33, shininess: 1, specularColor: [0, 0, 0]};
    if (this.marks) list.push(this.marks.layer ||= new PolygonLayer({id: 'marks', data: this.marks.data, stroked: false, extruded: false, getPolygon: d => d.polygon, getFillColor: d => [...this.ink, d.a], updateTriggers: {getFillColor: this.key}}));
    for (const s of this.sets) if (s.data.length) list.push(s.layer ||= new PolygonLayer({id: s.id, opacity: this.alpha, data: s.data, extruded: true, wireframe: false, stroked: false, material: flat, getPolygon: d => d.polygon,
      getFillColor: d => [...(d.rim ? this.edge : this.tone)[d.n], s.gone ? 0 : 255], getElevation: d => s.gone ? 0 : d.z * this.scale, updateTriggers: {getElevation: [s.gone, this.scale], getFillColor: [this.key, s.gone]},
      transitions: {getElevation: {duration: MS, easing: s.gone ? away : out, enter: () => [0]}, getFillColor: {duration: s.gone ? MS : 160, easing: s.gone ? away : out, enter: c => [c[0], c[1], c[2], 0]}}}));
    return list;
  }
}
