// A case answer by answer, with a graph of the area. Downloaded when the replay is first opened.
import {t, api, area} from './i18n.js';
const $ = s => document.querySelector(s);

export function createReplay(a) {
  const {sheet} = a; let film = null, playing = null, settle = 0;
  function stop() { clearInterval(playing); playing = null; $('#runrep').textContent = t('playb'); }
  async function load() { if (film?.id === a.cur().id && film.n === a.cur().reports.length) return; const id = a.cur().id, n = a.cur().reports.length, d = await api(`/api/cases/${id}/replay`); film = {id, n, f: d.frames}; $('#slide').max = film.f.length - 1; $('#slide').value = film.f.length - 1; graph(film.f.length - 1); }
  function graph(k) { const f = film.f, m = Math.log(620), x = i => f.length < 2 ? 350 : 10 + i * 340 / (f.length - 1), y = a => 66 - Math.log(Math.max(1, a)) / m * 58, s = f.map((q, i) => `${x(i)},${y(q.area_km2)}`).join(' ');
    $('#graph').innerHTML = `<polyline points="${s}" class="gl"/><line x1="${x(k)}" x2="${x(k)}" y1="2" y2="72" class="gc"/>`; const q = f[k]; $('#slidetext').textContent = t(q.status === 'not_enough_evidence' ? 'rep_none' : 'rep_area', {n: q.n, a: area(q.area_km2)}); }
  function frame(k) { const f = film.f[k]; $('#slide').value = k; graph(k); a.counter(f.status === 'not_enough_evidence' ? null : f.area_km2); sheet.draw(sheet.main, f.cells); const used = a.cur().reports.filter(r => r.used), old = k ? film.f[k - 1].n : 0; a.answers(used.slice(0, f.n), used.slice(old, f.n)); }
  $('#slide').oninput = e => { stop(); if (!film) return; const v = +e.target.value; sheet.hold(true); sheet.rate(v < (film.at ?? film.f.length - 1) ? -3.2 : 3.2); film.at = v; frame(v); clearTimeout(settle); settle = setTimeout(() => { sheet.hold(false); sheet.rate(1); }, 420); };
  async function run() { if (playing) return stop(); await load(); let k = 0; frame(0); playing = setInterval(() => { if (++k >= film.f.length) { stop(); return; } frame(k); }, 1300); $('#runrep').textContent = t('stop'); }
  return {load, run, stop, shows: id => film?.id === id, get playing() { return !!playing; }};
}
