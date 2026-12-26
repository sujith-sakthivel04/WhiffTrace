// Pittsburgh's real reports: the blind test, and when and with which wind they came in. Downloaded when first opened.
import {t, num, dist, miles} from './i18n.js';
const $ = s => document.querySelector(s);

export function createProof(a) {
  const {sheet, setWind, named, hide} = a;
  let city = null;
  async function cityMap(now) { city ||= await (await import('./city.js')).createCity(w => { sheet.origin(40.4, -79.92); sheet.draw(sheet.main, w.cells, {step: 1}); setWind({speed: w.speed, towards: (w.from + 180) % 360}); }); if (now() !== 'city' || $('#real').hidden) return; city(); }
  return async function show(realTab, now) { [...document.querySelectorAll('#rtabs button')].forEach(b => b.setAttribute('aria-pressed', b.dataset.real === realTab)); if (realTab === 'city') { await a.morph(() => { a.show('real'); hide('#rtest'); hide('#city', false); sheet.fit([[40.25, -80.1], [40.52, -79.78]]); }); return cityMap(now); } const at = document.body.dataset.at, d = await (await fetch(new URL('../pittsburgh.json', import.meta.url))).json(); if (now() !== 'test' || document.body.dataset.at !== at) return; await a.morph(() => { a.show('real'); hide('#city'); hide('#rtest', false); sheet.origin(40.4, -79.9); sheet.fit([[40.27, -80.02], [40.46, -79.8]]); sheet.draw(sheet.main, d.cells, {step: 1}); for (const [n, p] of Object.entries(d.plants)) named(p, n, 'site'); named(d.best, t('bestmatch'), 'guess'); $('#realnum').innerHTML = `<b>${dist(d.error_km).split(' ')[0]}</b><span>${miles() ? 'mi' : 'km'}</span>`; $('#realtext').textContent = t('realtext', {n: num(d.reports)}); }); }
}
