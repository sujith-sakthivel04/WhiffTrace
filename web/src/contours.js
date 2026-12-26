// The likely area. Survey Print draws hatched concentric bands. Light and Dark draw a dashed line round the zone
// holding 80% of the belief, and inside it three translucent bands: places at least 25%, 55% and 85% as likely as
// the most likely one. Each new answer slides the edges to their new place.
import {svg} from './sheet.js';
export const R = 40, N = 2 * R + 1, idx = (i, j) => j * N + i;
const LEVELS = [0, .3, .55, .8];
export const BANDS = [.25, .55, .85];
const GAP = .16;   // the least space between two edges, in cells

// Signed distance (in cells) to the edge of a set of cells: negative inside. Two-pass chamfer.
export function distance(inside) {
  const pass = flag => { const d = new Float32Array(N * N); for (let k = 0; k < d.length; k++) d[k] = inside[k] === flag ? 0 : 1e4;
    const at = (i, j) => i < 0 || j < 0 || i >= N || j >= N ? 1e4 : d[idx(i, j)];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) d[idx(i, j)] = Math.min(at(i, j), at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + 1.414, at(i + 1, j - 1) + 1.414);
    for (let j = N - 1; j >= 0; j--) for (let i = N - 1; i >= 0; i--) d[idx(i, j)] = Math.min(at(i, j), at(i + 1, j) + 1, at(i, j + 1) + 1, at(i + 1, j + 1) + 1.414, at(i - 1, j + 1) + 1.414);
    return d; };
  const out = pass(1), inn = pass(0), s = new Float32Array(N * N); for (let k = 0; k < s.length; k++) s[k] = Math.max(-R, Math.min(R, inside[k] ? .5 - inn[k] : out[k] - .5));
  return s;
}
export function blur(f) { const g = f.slice(); for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) { let s = 0; for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) s += f[idx(i + a, j + b)] * (2 - Math.abs(a)) * (2 - Math.abs(b)); g[idx(i, j)] = s / 16; } return g; }

// Marching squares at zero, joined into closed rings and rounded once.
export function rings(f) {
  const next = new Map(), key = (h, i, j) => (h ? 1 : 0) + 2 * idx(i, j), P = new Map();
  const cut = (h, i, j) => { const k = key(h, i, j); if (!P.has(k)) { const a = f[idx(i, j)], b = h ? f[idx(i + 1, j)] : f[idx(i, j + 1)], t = a / (a - b); P.set(k, h ? [i + t, j] : [i, j + t]); } return k; };
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    const a = f[idx(i, j)] < 0, b = f[idx(i + 1, j)] < 0, c = f[idx(i + 1, j + 1)] < 0, d = f[idx(i, j + 1)] < 0, m = a | b << 1 | c << 2 | d << 3; if (!m || m === 15) continue;
    const T = () => cut(1, i, j), B = () => cut(1, i, j + 1), L = () => cut(0, i, j), Q = () => cut(0, i + 1, j), S = (p, q) => next.set(p, q);
    switch (m) { case 1: S(L(), T()); break; case 2: S(T(), Q()); break; case 3: S(L(), Q()); break; case 4: S(Q(), B()); break; case 5: S(L(), T()); S(Q(), B()); break; case 6: S(T(), B()); break; case 7: S(L(), B()); break;
      case 8: S(B(), L()); break; case 9: S(B(), T()); break; case 10: S(T(), Q()); S(B(), L()); break; case 11: S(B(), Q()); break; case 12: S(Q(), L()); break; case 13: S(Q(), T()); break; case 14: S(T(), L()); }
  }
  const out = []; while (next.size) { const [s] = next.keys(); let k = s; const r = []; while (next.has(k)) { r.push(P.get(k)); const n = next.get(k); next.delete(k); k = n; } if (r.length > 2) out.push(r); }
  return out.map(r => { for (let q = 0; q < 2; q++) r = r.flatMap((p, i) => { const n = r[(i + 1) % r.length]; return [[.75 * p[0] + .25 * n[0], .75 * p[1] + .25 * n[1]], [.25 * p[0] + .75 * n[0], .25 * p[1] + .75 * n[1]]]; }); return r; });
}

// The cells come as [lat, lon, strength] on a square grid measured in km from the case centre.
export function raster(cells, origin, step) {
  const kx = 111.32 * Math.cos(origin.lat * Math.PI / 180), xs = cells.map(c => (c[1] - origin.lon) * kx / step), ys = cells.map(c => (c[0] - origin.lat) * 110.57 / step), ph = v => Math.round((v - Math.floor(v)) * 20) / 20 % 1;
  const px = ph(xs[0]), py = ph(ys[0]), rel = new Float32Array(N * N), all = new Uint8Array(N * N), at = new Int32Array(cells.length).fill(-1);
  cells.forEach((c, n) => { const i = Math.round(xs[n] - px) + R, j = R - Math.round(ys[n] - py); if (i > 0 && j > 0 && i < N - 1 && j < N - 1) { at[n] = idx(i, j); rel[at[n]] = c[2]; all[at[n]] = 1; } });
  return {px, py, kx, rel, all, at};
}

// Where a first area grows from: a point at the middle of its innermost band, the same for every band.
function seed(fields) {
  const band = [...fields].reverse().find(f => f.some(v => v < 0)) || fields[0], c = band.reduce((b, v, i) => v < band[b] ? i : b, 0), ci = c % N, cj = c / N | 0;
  const dot = new Float32Array(N * N); for (let k = 0; k < dot.length; k++) dot[k] = Math.hypot(k % N - ci, (k / N | 0) - cj) + .5; return fields.map(() => dot);
}
const print = () => document.documentElement.dataset.theme === 'print';
export const still = () => document.documentElement.dataset.still === '1';
let made = 0;
export class Contours {
  constructor(parent) {
    this.id = 'c' + made++; const defs = svg('defs'); parent.append(defs); this.hatch = []; this.g = svg('g', {class: 'bands'}); parent.append(this.g);
    [[9, 45], [7, 45], [5.5, 45], [4, 45]].forEach(([gap, turn], n) => { const p = svg('pattern', {id: `${this.id}h${n}`, width: gap, height: gap, patternUnits: 'userSpaceOnUse'}); p.append(svg('rect', {width: gap, height: gap, class: `tint t${n}`}), svg('line', {x1: .5, x2: .5, y2: gap, class: `hatch s${n}`})); defs.append(p); this.hatch.push([p, turn]); });
    this.ghost = svg('path', {class: 'ghost', 'vector-effect': 'non-scaling-stroke'}); this.fill = LEVELS.map((_, n) => svg('path', {class: `band p${n}`, fill: `url(#${this.id}h${n})`, 'fill-rule': 'evenodd'})); this.line = LEVELS.map((_, n) => svg('path', {class: `edge e${n}`, 'vector-effect': 'non-scaling-stroke'}));
    this.soft = ['zone', 'b1', 'b2', 'b3'].map(c => svg('path', {class: c, 'fill-rule': 'evenodd'}));
    this.g.append(...this.soft, ...this.fill, ...this.line); parent.append(this.ghost); this.now = null; this.ref = '';
  }
  scale(k) { for (const [p, turn] of this.hatch) p.setAttribute('patternTransform', `scale(${1 / k}) rotate(${turn})`); }
  fields(cells, origin, step) {
    const {px, py, rel, all, at} = raster(cells, origin, step);
    const soft = cells.length > 40 ? blur(rel) : rel, top = Math.max(...soft) || 1;
    if (!print()) {
      const f = [0, ...BANDS].map(l => { const m = l ? Uint8Array.from(soft, (v, k) => all[k] && v / top >= l ? 1 : 0) : all, n = m.reduce((a, v) => a + v, 0); let s = distance(m); for (let k = n > 60 ? 3 : n > 14 ? 1 : 0; k--;) s = blur(s); return s; });
      // Smoothing moves each edge a little, so every band is kept inside the one around it.
      for (let n = 1; n < f.length; n++) f[n] = f[n].map((v, k) => Math.max(v, f[n - 1][k] + GAP));
      return {px, py, f};
    }
    return {px, py, f: LEVELS.map((l, n) => { const inside = n ? Uint8Array.from(soft, (v, k) => all[k] && v / top >= l ? 1 : 0) : all, s = distance(inside); return cells.length > 14 ? blur(s) : s; })};
  }
  // Draws the same area again after a change of theme.
  again() { if (this.last) { const [c, o, p, x] = this.last; this.now = null; this.set(c, o, p, {...x, jump: true}); } }
  set(cells, origin, plot, opts = {}) {
    const {step = .5, ghost = null, jump = false, ms = 950, delay = 0} = opts; this.last = [cells, origin, plot, opts]; this.g.parentNode.classList.toggle('flat', !print());
    cancelAnimationFrame(this.raf); const ref = origin.lat + ',' + origin.lon + ',' + step + print(), kx = 111.32 * Math.cos(origin.lat * Math.PI / 180);
    const at = (F, [i, j]) => { const p = plot(origin.lat + (R - j + F.py) * step / 110.57, origin.lon + (i - R + F.px) * step / kx); return p[0].toFixed(1) + ' ' + p[1].toFixed(1); };
    const d = (F, f) => rings(f).map(r => 'M' + r.map(p => at(F, p)).join('L') + 'Z').join('');
    this.ghost.setAttribute('d', ghost?.length ? (G => d(G, G.f[0]))(this.fields(ghost, origin, step)) : '');
    if (!cells.length) { this.now = null; this.g.style.opacity = 0; [...this.soft, ...this.fill, ...this.line].forEach(p => p.setAttribute('d', '')); return; }
    const to = this.fields(cells, origin, step), fresh = !this.now || this.ref !== ref, from = fresh ? seed(to.f) : this.now; this.ref = ref;
    // A first area starts its outer band first, and each band inside follows.
    const ease = (k, n) => 1 - (1 - (fresh ? Math.max(0, Math.min(1, (k - n * .14) / .58)) : k)) ** 3;
    const paint = k => { const f = to.f.map((b, n) => { const e = ease(k, n); return e >= 1 ? b : b.map((v, i) => from[n][i] + (v - from[n][i]) * e); }), D = f.map(x => d(to, x)); this.now = f;
      const flat = !print(); this.soft.forEach((p, n) => p.setAttribute('d', flat ? D[n] || '' : ''));
      this.fill.forEach((p, n) => p.setAttribute('d', flat ? '' : D[n] + (D[n + 1] || ''))); this.line.forEach((p, n) => p.setAttribute('d', D[n] || '')); this.g.style.opacity = fresh ? Math.min(1, k * 4) : 1; };
    if (jump || still()) return paint(1);
    const t0 = performance.now() + (fresh ? delay : 0), run = t => { const k = Math.min(1, (t - t0) / ms); paint(Math.max(0, k)); if (k < 1) this.raf = requestAnimationFrame(run); }; paint(0); this.raf = requestAnimationFrame(run);
  }
}
