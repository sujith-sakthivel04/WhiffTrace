// The live room: a practice case on a big screen. People scan the code, each plays a neighbour, and the map changes as they answer.
// Only for practice cases. In a real case nobody may see the map before they answer.
import {t, num, areaOf, areaUnit} from './i18n.js';
const $ = s => document.querySelector(s);
export function createRoom(app) {
  let on = false, busy = false;
  function sync(c) { if (!on || !c) return; const w = c.witnesses, sure = c.best && c.area_km2 != null;
    $('#rkm').hidden = !sure; if (sure) { const a = areaOf(c.area_km2); $('#rkm b').textContent = num(a, a < 10 ? 1 : 0); $('#rkm span').textContent = areaUnit(); }
    $('#rhere').textContent = num(w.here); $('#rans').textContent = num(w.answered); const b = $('#rask'); b.textContent = t('r_ask', {n: num(w.available)}); b.disabled = busy || !w.available; }
  async function enter(c) { on = true; document.body.classList.add('room'); $('#room').hidden = false; $('#scroll').scrollTop = 0; sync(c); app.drawer(true); app.refit();
    const url = `${location.origin}/v/${c.id}`; $('#rurl').textContent = app.near ? '' : url.replace(/^https?:\/\//, ''); $('#rqr').hidden = app.near; $('#rlocal').hidden = !app.near; if (app.near) return;
    const {default: qrcode} = await import('qrcode-generator'), q = qrcode(0, 'M'); q.addData(url); q.make(); $('#rqr').innerHTML = q.createSvgTag({cellSize: 4, margin: 0, scalable: true}); }
  function leave(back) { if (!on) return; on = false; document.body.classList.remove('room'); $('#room').hidden = true; if (back) { app.drawer(false); app.refit(); } }
  // Everyone who is free gets a question. The server gives each phone its own place.
  async function ask() { if (busy) return; busy = true; let left = app.cur().witnesses.available; try { while (on && left > 0) { const c = app.cur(), r = await app.askPeople(Math.min(5, left)); if (app.cur()?.id !== c.id) break; left -= r.asked; app.people(app.cur().witnesses = r.witnesses); } } finally { busy = false; sync(app.cur()); } }
  $('#rexit').onclick = () => leave(true);
  return {enter, leave, sync, ask, get on() { return on; }};
}
