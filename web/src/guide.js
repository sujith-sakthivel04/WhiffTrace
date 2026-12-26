// "Show me how it works": one simulated case in six short steps. It presses the app's own buttons, so what it shows is the real thing.
import {t, area} from './i18n.js';
const $ = s => document.querySelector(s), STEPS = 6, MOST = 7;
export function createGuide(app) {
  let on = 0, runs = 0, at = 0, id = null, off = 0, note = '';
  const box = $('#coach'), here = run => on === run;
  // On phones the bar with Back and Close sits on top of the card, so it has to know how tall the card is.
  new ResizeObserver(() => document.documentElement.style.setProperty('--coach-h', box.offsetHeight + 'px')).observe(box);
  function words() { if (!on) return; $('#cstep').textContent = t('gd_step', {a: at + 1, b: STEPS}); $('#ctext').textContent = t(`gd${at + 1}`, {d: note ? app.dist(off) : ''}); size();
    const end = at === STEPS - 1; $('#cnext').hidden = end; $('#croom').hidden = $('#creal').hidden = !end; }
  // On phones the drawer is away while the guide runs, so the area is shown here as well.
  function size() { const c = app.cur(); $('#carea').textContent = c?.best && at < STEPS - 1 ? area(c.area_km2) : ''; }
  const act = [
    async () => { await app.open(); id = app.cur().id; },
    () => app.trace(),
    async run => { for (let i = 0; i < MOST && here(run); i++) { const c = app.cur(); if (i > 2 && c.status === 'located') break; await app.ask(); size(); await app.wait(450); } },
    async () => { const c = app.cur(); if (c.next[0]) await app.future(c); },
    async () => { await app.back(); const r = await app.reveal(); if (r) { off = r.error_km; note = 'known'; words(); } },
    async () => {}
  ];
  async function step(n, run) { at = n; const next = $('#cnext'); next.disabled = true; if (n !== 4) words();
    try { await act[n](run); } catch (e) { if (here(run)) { stop(); app.say(e.message); } return; }
    if (!here(run)) return; words(); next.disabled = false; if (n === STEPS - 1) $('#croom').focus({preventScroll: true}); else next.focus({preventScroll: true}); }
  function start() { stop(); const run = on = ++runs; note = ''; id = null; document.body.classList.add('guiding'); box.hidden = false; app.changed(); app.drawer(false); return step(0, run); }
  function stop() { if (!on) return; on = 0; box.hidden = true; document.body.classList.remove('guiding'); app.changed(); }
  $('#cnext').onclick = () => step(at + 1, on); $('#cend').onclick = stop;
  $('#croom').onclick = () => { stop(); app.room(); }; $('#creal').onclick = () => { stop(); app.real(); };
  // Leaving the case by any other way ends the guide. While it opens its own case, id is still empty.
  return {start, stop, words, get on() { return !!on; }, moved(where, now) { if (on && id && (!['case', 'more'].includes(where) || now && now !== id)) stop(); }};
}
