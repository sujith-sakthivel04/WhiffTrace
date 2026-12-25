// For the authority: where the evidence points, where to look first, and four fixed ways to report back.
// The key is in the part of the link after "#", which browsers never send with a page request.
import {LANGS, prefs, loadWords, t, smellName, num, pct, area, areaOf, areaUnit, applyPrefs, grain, api, apiUrl, teller, miles} from './i18n.js';
import {steps} from './progress.js'; import {createSheet} from './sheet.js'; import {stamp} from './sound.js';
const $ = s => document.querySelector(s), cid = new URLSearchParams(location.search).get('c') || location.pathname.split('/')[2], key = {'X-Key': decodeURIComponent(location.hash.slice(1))}, PATH = '/api/inspect/' + encodeURIComponent(cid);
const say = m => { $('#msg').textContent = m || ''; }, tell = teller(say); let c = null, busy = false, seen = '';
const sheet = createSheet($('#stage'), {onClick: () => sheet.point(null), metric: () => miles() ? [.621371, 'mi'] : [1, 'km']}); sheet.setInset(() => ({top: 48, bottom: 48, left: 40, right: 40}));
function words() { applyPrefs(); $('#lang').replaceChildren(...Object.entries(LANGS).map(([k, n]) => new Option(n, k, false, k === prefs.lang))); if (!c) return;
  const used = c.reports.filter(r => r.used), y = used.filter(r => r.smell).length; $('#page').hidden = false; $('#practice').hidden = !c.demo; $('#kind').textContent = smellName(c.target).charAt(0).toLocaleUpperCase(prefs.lang) + smellName(c.target).slice(1);
  $('#km').hidden = !c.best; if (c.best) { const a = areaOf(c.area_km2); $('#km b').textContent = num(a, a < 10 ? 1 : 0); $('#km span').textContent = areaUnit(); }
  $('#text').textContent = c.best ? t('i_p', {y, n: used.length - y}) : t(c.status === 'waiting_for_wind' ? 'd_wind' : 'i_none'); $('#look').hidden = !c.places.length;
  $('#places').replaceChildren(...c.places.map((p, i) => { const li = document.createElement('li'), n = document.createElement('i'), b = document.createElement('b'), s = document.createElement('span'), a = document.createElement('a'), at = `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
    n.textContent = i + 1; b.textContent = at.replace(',', ', '); b.dir = 'ltr'; s.textContent = t('i_near', {p: pct(p.share)}); Object.assign(a, {className: 'b', textContent: t('i_go'), target: '_blank', rel: 'noopener noreferrer', href: 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(at)}); li.append(n, b, a, s); return li; }));
  document.querySelectorAll('[data-what]').forEach(b => b.setAttribute('aria-pressed', c.visit?.what === b.dataset.what)); $('#steps').replaceChildren(...steps(c)); $('#evidence').href = apiUrl(`/case/${c.id}/evidence`); }
function draw() { sheet.clearPins(); sheet.origin(c.lat, c.lon); sheet.draw(sheet.main, c.cells);
  for (const r of c.reports) if (r.used) sheet.pin(r.lat, r.lon, r.smell ? 'yes' : 'no', {tip: t(r.smell ? 's_yes' : 's_no')});
  c.places.forEach((p, i) => sheet.pin(p.lat, p.lon, 'probe', {text: i + 1, tip: t('i_near', {p: pct(p.share)})}));
  const pts = [...c.cells, ...c.reports.filter(r => r.used && (r.smell || !c.best)).map(r => [r.lat, r.lon])]; if (!pts.length) return sheet.look(c.lat, c.lon, 11);
  const a = pts.map(p => p[0]), o = pts.map(p => p[1]); sheet.fit([[Math.min(...a) - .01, Math.min(...o) - .01], [Math.max(...a) + .01, Math.max(...o) + .01]]); }
// The map is measured only after it is on screen, so the first view waits a moment for its size.
const pause = ms => new Promise(r => setTimeout(r, ms));
async function got(d) { const first = !c; c = d; words(); if (first) await pause(60); const now = JSON.stringify([d.cells, d.reports.length, d.used]); if (now !== seen) { seen = now; draw(); } }
document.querySelectorAll('[data-what]').forEach(b => b.onclick = async () => { if (busy) return; busy = true; tell('#say', ''); try { await got(await api(PATH, {what: b.dataset.what}, key)); stamp(); } catch (e) { tell('#say', e.message); } busy = false; });
$('#lang').onchange = async e => { prefs.lang = e.target.value; await loadWords(); words(); if (c) draw(); };
async function poll() { if (!document.hidden && !busy) try { await got(await api(PATH, undefined, key)); say(); } catch (e) { say(e.message); if ([403, 404].includes(e.status)) return; } setTimeout(poll, 15000); }
grain(); await loadWords(); words(); await poll(); await pause(220);
try { const {createEngine} = await import('./engine.js'); sheet.attach(await createEngine($('#map'), sheet, {onClick: () => sheet.point(null), opts: {quality: prefs.quality, still: prefs.still, wind: false, theme: prefs.look, calm: true}})); sheet.sync(); } catch (e) { console.warn(e); }
