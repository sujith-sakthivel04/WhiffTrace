// Why here: which answers point to a place and which point away, as a list and as lines on the map.
// Downloaded when it is first asked.
import {t, num, pct, clock, dist} from './i18n.js';
const $ = s => document.querySelector(s);

export function drawWhy(c, w, {sheet, row, light, kmTo}) {
  const all = c.reports.map((r, i) => ({r, pull: w.pulls[i], km: kmTo(w, r)})).filter(a => a.pull), side = (s, k) => { const l = all.filter(a => a.pull * s > 0).sort((a, b) => Math.abs(b.pull) - Math.abs(a.pull) || a.km - b.km); if (!l.length) return []; const h = document.createElement('h3'), ul = Object.assign(document.createElement('ul'), {className: 'rows'}); h.textContent = `${t(k)} (${num(l.length)})`; ul.append(...l.slice(0, 5).map(a => { const e = row(`${t(a.r.smell ? 's_yes' : 's_no')}, ${clock(a.r.t)} · ${dist(a.km)}`, t(Math.abs(a.pull) > 1 ? 'w_strong' : 'w_some')); e.className = a.r.smell ? 'y' : 'n'; e.onpointerenter = () => light(a.r); e.onpointerleave = () => light(null); return e; })); return [h, ul]; };
  const few = c.reports.filter((r, i) => w.pulls[i] === 0).length, p = Object.assign(document.createElement('p'), {textContent: all.length ? few ? t('w_rest', {n: few}) : '' : t('w_none')});
  $('#wshare').textContent = t('w_share', {p: w.share < .01 ? '<' + pct(.01) : pct(w.share)}); $('#wlist').replaceChildren(...side(1, 'w_for'), ...side(-1, 'w_away'), p);
  sheet.clearMarks(); sheet.ring(sheet.main, w.lat, w.lon, 1, 'circle'); for (const a of all) sheet.link(sheet.main, [w.lat, w.lon], [a.r.lat, a.r.lon], `${a.pull > 0 ? 'for' : 'away'} p${Math.abs(a.pull)}`);
}
