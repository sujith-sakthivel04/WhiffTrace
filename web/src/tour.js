// The tour and the distance probe. Neither is in the first download: each arrives when it is first used.
import {$} from './sheet.js';
import {t, dist, area, speed, api, prefs} from './i18n.js';

// How far the pointer is from the best guess, and what a reply from there would do to the area. The estimate is
// the server's own two futures, asked only when the pointer rests, for places rounded to about 500 m.
export function createProbe(sheet, gauge, caseNow) {
  let x0 = 0, y0 = 0, raf = 0, timer = 0, key = '', asking = false; const seen = new Map();
  function hide() { $('#gauge').hidden = true; clearTimeout(timer); cancelAnimationFrame(raf); raf = 0; key = ''; }
  const delta = d => (Math.abs(d) < .05 ? '±' : d > 0 ? '+' : '−') + area(Math.abs(d));
  function words(cur, at, r) { const el = $('#gauge'), km = Math.hypot((at.lat - cur.best[0]) * 110.57, (at.lon - cur.best[1]) * 111.32 * Math.cos(at.lat * Math.PI / 180));
    $('b', el).textContent = t('pdist', {d: dist(km)}) + (cur.wind ? ' · ' + speed(cur.wind.speed) : '');
    $('span', el).textContent = !r ? t('pwait') : r === 'far' ? t('pfar') : r === 'none' ? t('pnolead') : `${t('ifyes')} ${delta(r.yes)} · ${t('ifno')} ${delta(r.no)}`; }
  function at(x, y) { const c = caseNow(); if (!gauge.on || !c) return; const p = sheet.unproject(x, y), lat = (Math.round(p.lat * 200) / 200).toFixed(3), lon = (Math.round(p.lon * 200) / 200).toFixed(3), k = `${c.id}/${c.reports.length}/${lat}/${lon}`, el = $('#gauge');
    el.hidden = false; words(c, p, seen.get(k)); el.style.transform = `translate(${Math.max(6, Math.min(sheet.cam.w - el.offsetWidth - 64, x + 16))}px,${y + 16 + el.offsetHeight > sheet.cam.h ? y - el.offsetHeight - 12 : y + 16}px)`;
    if (k === key) return; key = k; clearTimeout(timer); if (seen.has(k)) return;
    const ask = async () => { if (asking) { timer = setTimeout(ask, 200); return; } asking = true; let r;
      try { const f = await api(`/api/cases/${c.id}/futures?lat=${lat}&lon=${lon}`); r = {yes: f.yes.area_km2 - f.before.area_km2, no: f.no.area_km2 - f.before.area_km2}; } catch (e) { r = e.status === 422 ? 'far' : e.status === 409 ? 'none' : null; }
      asking = false; if (r) seen.set(k, r); if (r && key === k && caseNow() === c && !el.hidden) words(c, p, r); };
    timer = setTimeout(ask, 350); }
  const stage = $('#stage');
  stage.addEventListener('pointermove', e => { if (!gauge.on) return; if (e.buttons || e.target.closest('#dock,#tools,#handle')) return hide(); x0 = e.clientX; y0 = e.clientY;
    raf ||= requestAnimationFrame(() => { raf = 0; const r = stage.getBoundingClientRect(); at(x0 - r.left, y0 - r.top); }); }, {passive: true});
  stage.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); });
  stage.addEventListener('wheel', () => { if (gauge.on) hide(); }, {passive: true});
  return {at, hide, forget: () => { key = ''; }};
}

// The tour: tip the map, run the last three hours, look at one "What if?". Any touch or wheel ends it.
export function createTour(a) {
  const {sheet, state} = a; let runs = 0, raf = 0, running = false;
  const interrupt = e => { if (!e.target.closest?.('#tour')) stop(true); };
  function stop(byHand) { if (!state.on) return; state.on = 0; for (const n of ['pointerdown', 'wheel']) removeEventListener(n, interrupt, true);
    cancelAnimationFrame(raf); if (running) { running = false; a.busy(false); sheet.hold(false); sheet.rate(1); $('#back').dataset.v = 18; a.setBack(18); }
    // Stopped by hand, the camera stays exactly where it is.
    if (byHand) { sheet.halt(); if (a.view() !== null) a.view(sheet.tilted); } else a.view(null);
    a.tilt(); a.label(); $('#tour').hidden = !(a.cur() && !$('#case').hidden) && document.body.dataset.at !== 'more'; }
  async function play() { if (state.on) return stop(true); const c = a.cur(); if (!c || $('#case').hidden) return; const id = state.on = ++runs, on = () => state.on === id;
    for (const n of ['pointerdown', 'wheel']) addEventListener(n, interrupt, {capture: true, passive: true});
    a.label(); a.clear();
    if (sheet.engine && !prefs.still && prefs.quality !== 'low') { a.view(false); a.tilt(); await a.wait(700); if (!on()) return; a.view(true); a.tilt(); await a.wait(1500); }
    if (on() && c.reports.some(r => r.smell && r.used) && Object.keys(c.paths).length) { a.busy(true); running = true; sheet.hold(true); sheet.rate(3.2);
      const t0 = performance.now(), ms = prefs.still ? 1 : 4200; await new Promise(ok => { const step = n => { if (!on()) return ok(); const k = Math.max(0, Math.min(1, (n - t0) / ms)); a.setBack(18 * k); if (k < 1) raf = requestAnimationFrame(step); else ok(); }; raf = requestAnimationFrame(step); });
      if (!on()) return; running = false; a.busy(false); sheet.hold(false); sheet.rate(1); await a.wait(500); }
    if (on() && c.best && c.next[0]) { await a.future(c, c.next[0], on); if (!on()) return; await a.wait(2800); if (!on()) return; if (!$('#more').hidden) $('#mback').click(); await a.wait(900); }
    if (on()) stop(false); }
  return {play};
}
