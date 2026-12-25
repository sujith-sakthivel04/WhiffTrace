// When and with which wind Pittsburgh reports a bad smell. Counts from scripts/city_pattern.py, no model.
import {t, num, locale} from './i18n.js';
const $ = s => document.querySelector(s), NS = 'http://www.w3.org/2000/svg', make = (n, a) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); return e; };
const arm = (r, deg) => { const a = deg * Math.PI / 180; return `${(r * Math.sin(a)).toFixed(1)} ${(-r * Math.cos(a)).toFixed(1)}`; };
export async function createCity(show) {
  const d = await (await fetch(new URL('../city.json', import.meta.url))).json(), top = Math.max(...d.clock.flat()), most = Math.max(...d.winds.map(w => w.times));
  let wind = d.winds.findIndex(w => w.times === most), row = d.clock.findIndex(r => r.includes(top)), hour = d.clock[row].indexOf(top);
  // Monday 1 January 2024, so that days and hours get their names in every language.
  const at = (r, h) => new Date(2024, 0, 1 + r, h), day = (r, long) => at(r, 12).toLocaleDateString(locale(), {weekday: long ? 'long' : 'narrow'}), time = h => at(0, h).toLocaleTimeString(locale(), {hour: 'numeric'});
  function cell(r, h) { row = r; hour = h; $('#ccell').textContent = t('c_cell', {d: day(r, true), h: time(h), n: num(d.clock[r][h])}); $('#heat .on')?.classList.remove('on'); $('#heat').querySelectorAll('i')[r * 24 + h].classList.add('on'); }
  function blow(i) { const names = t('c_dirs').split('|'), w = d.winds[i]; wind = i; $('#cfrom').textContent = t('c_from', {w: names[i]}); $('#ctimes').textContent = t('c_times', {x: num(w.times, 1)});
    for (const p of $('#rose').querySelectorAll('.wedge')) p.setAttribute('aria-pressed', +p.dataset.i === i); show(w); }
  // Each wedge points to where the wind comes from. Its length is how many times the usual number of reports came with it.
  function rose() { const names = t('c_dirs').split('|'), R = 78, r = v => 14 + (R - 14) * v / most; $('#rose').replaceChildren(make('circle', {r: r(1), class: 'usual'}), ...d.winds.flatMap((w, i) => { const a = w.from - 19, b = w.from + 19, q = r(w.times);
      const g = make('g', {class: 'wedge', 'data-i': i, role: 'button', tabindex: 0, 'aria-label': names[i]}); g.append(make('path', {class: 'hit8', d: `M0 0L${arm(105, w.from - 22)}A105 105 0 0 1 ${arm(105, w.from + 22)}Z`}), make('path', {class: 'arm', d: `M${arm(9, a)}L${arm(q, a)}A${q} ${q} 0 0 1 ${arm(q, b)}L${arm(9, b)}Z`}));
      const [x, y] = arm(94, w.from).split(' '), s = make('text', {x, y, 'text-anchor': 'middle', 'dominant-baseline': 'central'}); s.textContent = `×${num(w.times, 1)}`; g.append(s); g.onclick = () => blow(i); g.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); blow(i); } }; return g; })); }
  function heat() { const box = $('#heat'), els = []; for (let r = 0; r < 7; r++) { const b = document.createElement('b'); b.textContent = day(r); els.push(b); for (let h = 0; h < 24; h++) { const i = document.createElement('i'); i.style.setProperty('--v', (d.clock[r][h] / top).toFixed(3)); i.dataset.r = r; i.dataset.h = h; els.push(i); } }
    els.push(document.createElement('b')); for (const h of [0, 6, 12, 18]) { const s = document.createElement('span'); s.textContent = time(h); els.push(s); } box.replaceChildren(...els); }
  const point = e => { const i = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('#heat i'); if (i) cell(+i.dataset.r, +i.dataset.h); };
  $('#heat').onpointermove = $('#heat').onpointerdown = point;
  $('#heat').onkeydown = e => { const m = {ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0]}[e.key]; if (!m) return; e.preventDefault(); cell((row + m[0] + 7) % 7, (hour + m[1] + 24) % 24); };
  return () => { rose(); heat(); cell(row, hour); $('#csrc').textContent = t('c_src', {n: num(d.reports)}); blow(wind); };
}
