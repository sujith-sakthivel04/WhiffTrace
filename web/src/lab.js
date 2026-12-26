// Hide a smell: the player picks the spot and the wind, and the app hunts for it without being told.
// The spot is sent once, to make the simulated case. The server never gives it to the search. Downloaded when first opened.
import {t, api, dist, mem, prefs, speed} from './i18n.js';
import {stamp, paper, tick, buzz} from './sound.js';

const $ = s => document.querySelector(s), ROUNDS = 8, NEAR = 2, PACE = 3; // 2 km counts as found, like the rest of the app.
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mod = v => (v % 360 + 360) % 360;
const km = (a, b) => Math.hypot((a.lat - b.lat) * 110.57, ((a.lon - b.lon + 540) % 360 - 180) * 111.32 * Math.cos(a.lat * Math.PI / 180));

export function createLab(app) {
  const {sheet, wait, still} = app, stage = $('#stage'), arrow = $('#windtag svg');
  const calm = () => still() || matchMedia('(prefers-reduced-motion:reduce)').matches;
  let on = false, phase = 'place', at = null, to = 60, lead = null, turnNo = 0, data = null, frame = 0;

  const aimAt = (p, km) => { sheet.touched = false; sheet.fit(app.around(p.lat, p.lon, km)); };

  // ---- On the map: the marker, the ring that turns the wind, and the plume ----
  const box = document.createElement('div'); box.id = 'lair'; box.hidden = true;
  box.innerHTML = '<canvas aria-hidden="true"></canvas><button type="button" id="lairpin"><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M13 31c-5-5 5-8 0-13s4-7 1-11M21 31c-5-5 5-8 0-13s4-7 1-11M29 31c-5-5 5-8 0-13s4-7 1-11"/></svg></button><div id="lairwind" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="359"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 17-7-4-7 4z"/></svg></div>';
  stage.append(box); const canvas = $('#lair canvas'), pin = $('#lairpin'), hand = $('#lairwind');
  const spot = () => sheet.project(at.lat, at.lon);
  // One km downwind and one km across it, in screen pixels, also when the map is tipped.
  function axes() { const a = to * Math.PI / 180, kx = 111.32 * Math.cos(at.lat * Math.PI / 180), o = spot(), go = (e, n) => { const q = sheet.project(at.lat + n / 110.57, at.lon + e / kx); return [q.x - o.x, q.y - o.y]; };
    return [o, go(Math.sin(a), Math.cos(a)), go(Math.cos(a), -Math.sin(a))]; }
  const puffs = Array.from({length: 84}, (_, i) => ({born: i / 84, side: Math.random() * 2 - 1, own: Math.random() * 6.3, size: 3 + Math.random() * 4, ring: i % 3 === 0}));
  let tones = [];
  function colours() { const s = getComputedStyle(document.documentElement); tones = ['--stamp', '--ink', '--paper'].map(k => s.getPropertyValue(k).trim()); }
  function draw(now) {
    frame = 0; if (!on) return; const w = sheet.cam.w, h = sheet.cam.h, r = Math.min(2, devicePixelRatio || 1), quiet = calm() || prefs.quality === 'low';
    if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) { canvas.width = Math.round(w * r); canvas.height = Math.round(h * r); }
    const g = canvas.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); const [o, down, side] = axes(), k = quiet ? 0 : now / 5200;
    for (const p of puffs) { const f = (p.born + k) % 1, far = f * 7.5, out = (p.side * (.12 + far * .19) + Math.sin(p.own + far * 1.3) * .1 * far);
      const x = o.x + down[0] * far + side[0] * out, y = o.y + down[1] * far + side[1] * out, s = p.size * (.7 + f); g.globalAlpha = (1 - f) ** 1.3 * .8 * Math.min(1, f * 12);
      g.fillStyle = g.strokeStyle = tones[0]; g.lineWidth = 1.4; g.beginPath(); if (p.ring) { g.arc(x, y, s * .8, 0, 7); g.stroke(); } else g.fillRect(x - s / 2, y - s / 2, s, s); }
    g.globalAlpha = 1; const len = Math.hypot(...down) || 1, ux = down[0] / len, uy = down[1] / len, R = 74;
    if (phase === 'place') { g.strokeStyle = tones[1]; g.lineWidth = 1.5; g.setLineDash([2, 5]); g.beginPath(); g.arc(o.x, o.y, R, 0, 7); g.stroke(); g.setLineDash([]); }
    // How far off the app is, measured on the map.
    if (lead) { const q = sheet.project(...lead), d = km(at, {lat: lead[0], lon: lead[1]}); g.strokeStyle = tones[1]; g.lineWidth = 2; g.setLineDash([7, 5]); g.lineDashOffset = quiet ? 0 : -now / 40; g.beginPath(); g.moveTo(o.x, o.y); g.lineTo(q.x, q.y); g.stroke(); g.setLineDash([]);
      const s = dist(d), long = Math.hypot(q.x - o.x, q.y - o.y); if (long > 90) { const x = (o.x + q.x) / 2, y = (o.y + q.y) / 2; g.font = '700 14px ' + getComputedStyle(document.body).fontFamily; g.textAlign = 'center'; g.textBaseline = 'middle'; const m = g.measureText(s).width / 2 + 8; g.fillStyle = tones[1]; g.fillRect(x - m, y - 12, m * 2, 24); g.fillStyle = tones[2]; g.fillText(s, x, y + 1); } }
    pin.style.transform = `translate(${o.x}px,${o.y}px)`; hand.hidden = phase !== 'place'; hand.style.transform = `translate(${o.x + ux * R}px,${o.y + uy * R}px) rotate(${Math.atan2(ux, -uy)}rad)`;
    if (!document.hidden) frame = quiet ? setTimeout(() => draw(performance.now()), 60) : requestAnimationFrame(draw);
  }
  const wake = () => { if (on && !frame) frame = requestAnimationFrame(draw); }; document.addEventListener('visibilitychange', wake);
  new MutationObserver(colours).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme', 'data-ink']});

  function blow(deg, tell = true) { to = Math.round(mod(deg)); hand.setAttribute('aria-valuenow', to); hand.setAttribute('aria-valuetext', `${to}°`); if (tell) app.setWind({towards: to, speed: PACE}); }
  // The wind tape and the dial in the header turn the same wind.
  new MutationObserver(() => { const d = parseFloat(arrow.style.getPropertyValue('--to')); if (on && phase === 'place' && Number.isFinite(d) && Math.round(mod(d)) !== to) blow(d, false); }).observe(arrow, {attributes: true, attributeFilter: ['style']});
  function put(p) { at = {lat: clamp(p.lat, -84, 84), lon: (p.lon + 540) % 360 - 180}; }
  const local = e => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function hold(el, move) {
    el.addEventListener('pointerdown', e => { if (phase !== 'place' || e.button) return; e.preventDefault(); e.stopPropagation(); el.focus({preventScroll: true}); el.setPointerCapture(e.pointerId); el.classList.add('held'); tick(); });
    el.addEventListener('pointermove', e => { if (el.hasPointerCapture(e.pointerId)) move(e); });
    for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, () => { if (el.classList.contains('held')) { el.classList.remove('held'); paper(); buzz(8); } });
    el.addEventListener('click', e => e.stopPropagation());
  }
  hold(pin, e => put(sheet.unproject(...local(e))));
  hold(hand, e => { const [x, y] = local(e), o = spot(); if (Math.hypot(x - o.x, y - o.y) < 8) return; const g = sheet.unproject(x, y); blow(Math.atan2((g.lon - at.lon) * Math.cos(at.lat * Math.PI / 180), g.lat - at.lat) * 180 / Math.PI); });
  pin.addEventListener('keydown', e => { const d = {ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1]}[e.key]; if (!d || phase !== 'place') return; e.preventDefault(); e.stopPropagation(); put({lat: at.lat + d[0] * .003, lon: at.lon + d[1] * .004}); });
  hand.addEventListener('keydown', e => { const d = {ArrowLeft: -10, ArrowDown: -10, ArrowRight: 10, ArrowUp: 10}[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); blow(to + d); });

  // ---- The panel ----
  const list = $('#lrounds'), head = $('#lh'), text = $('#lp');
  function words() { pin.setAttribute('aria-label', t('hidden')); hand.setAttribute('aria-label', t('l_wind'));
    if (phase === 'place') { head.textContent = t('l_h'); text.textContent = t('l_p'); } const s = mem.get('hides', {n: 0, won: 0}); $('#lscore').textContent = s.n ? t('l_score', {a: s.won, b: s.n}) : ''; }
  function row(n, off) { const li = document.createElement('li'), a = document.createElement('span'), i = document.createElement('i'), b = document.createElement('strong'); a.textContent = t('l_round', {n}); b.textContent = off == null ? t('nolead') : dist(off);
    i.style.setProperty('--w', off == null ? 1 : clamp(off / 10, .03, 1)); li.classList.toggle('none', off == null); li.classList.toggle('near', off != null && off <= NEAR); li.append(a, i, b); list.append(li); }

  function open(p) {
    turnNo++; app.show('lab'); on = true; phase = 'place'; lead = null; data = null; box.hidden = false; box.classList.remove('set'); list.replaceChildren(); app.hide(['#lgo'], false); app.hide(['#lagain', '#lopen']); colours();
    if (p) { put(p); sheet.look(at.lat, at.lon, Math.max(sheet.cam.z, 10.6)); }
    else if (!at) put({lat: 40.41, lon: -79.93});
    aimAt(at, 6.5); blow(to); words(); app.drawer(false); wake();
  }
  // Leaving the screen, whichever way.
  function leave() { if (!on) return; on = false; turnNo++; box.hidden = true; cancelAnimationFrame(frame); clearTimeout(frame); frame = 0; }

  async function hunt() {
    const me = ++turnNo, here = () => on && me === turnNo, rest = ms => wait(calm() ? Math.min(ms, 250) : ms); let d = app.own(await api('/api/demo/hide', {lat: +at.lat.toFixed(5), lon: +at.lon.toFixed(5), towards: to})); if (!here()) return;
    phase = 'hunt'; box.classList.add('set'); data = d; app.hide('#lgo'); stamp(); app.setWind(d.wind); sheet.origin(d.lat, d.lon); const c = {lat: (at.lat + d.lat) / 2, lon: (at.lon + d.lon) / 2}; aimAt(c, 9);
    text.textContent = t('l_blind'); d.reports.forEach(drop); await rest(900); let off = null;
    for (let n = 1; n <= ROUNDS && here() && d.status !== 'located'; n++) {
      head.textContent = t('l_ask', {n, m: ROUNDS}); const asked = d.next.map((q, i) => sheet.pin(q.lat, q.lon, 'probe', {text: i + 1})); tick(); await rest(700); if (!here()) return;
      const had = d.reports.length; d = await api(`/api/demo/${d.id}/ask`, {}); if (!here()) return; data = d; sheet.unpin(asked);
      for (const r of d.reports.slice(had)) { drop(r); tick(); await rest(170); if (!here()) return; }
      sheet.draw(sheet.main, d.cells); lead = d.best; off = lead ? km(at, {lat: lead[0], lon: lead[1]}) : null; row(n, off); await rest(950); }
    if (!here()) return; phase = 'done'; off = lead ? km(at, {lat: lead[0], lon: lead[1]}) : null; const found = off != null && off <= NEAR, s = mem.get('hides', {n: 0, won: 0}); mem.set('hides', {n: s.n + 1, won: s.won + (found ? 0 : 1)});
    await app.morph(() => { head.textContent = off == null ? t('l_none') : t(found ? 'l_found' : 'l_wrong', {d: dist(off)}); text.textContent = t(off == null ? 'l_none2' : found ? 'l_found2' : 'l_wrong2'); words(); app.hide(['#lagain', '#lopen'], false); }); if (!here()) return;
    if (lead) sheet.pin(lead[0], lead[1], 'guess', {label: t('appguess'), name: t('appguess')}); stamp(); buzz([20, 40, 20]);
  }
  const drop = r => sheet.pin(r.lat, r.lon, (r.smell ? 'yes' : 'no') + ' landed');
  return {open, leave, hunt, words, put(p) { if (phase === 'place') { put(p); tick(); } }, get on() { return on; }, get id() { return data?.id; }, get data() { return data; }};
}
