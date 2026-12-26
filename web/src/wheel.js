// The map wheel: hold a finger on the map, or right-click it, for what can be done at that place.
// With a finger, slide to a choice and let go, or let go first and tap. Downloaded when first used.
import {t, api, speed} from './i18n.js';
import {tick, buzz} from './sound.js';

const ICONS = {
  report: 'M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11zM12 7v6M9 10h6', hide: 'M4 12s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5zM4 4l16 16', why: 'M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2M12 18v.5M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0z',
  reach: 'M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h7', wind: 'M12 21V4M6 10l6-7 6 7', zoom: 'M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l6 6M10 7v6M7 10h6'};

const LIST = [['report', 'w_report'], ['why', 'w_h', a => a.case], ['reach', 'w_reach', a => a.case && a.live], ['wind', 'w_wind'], ['hide', 'w_hide'], ['zoom', 'w_zoom']];

export function createWheel(app) {
  const box = document.createElement('div'); box.id = 'wheel'; box.hidden = true; box.setAttribute('role', 'menu'); document.body.append(box);
  // The real wind at that place this hour.
  async function wind(p) { const w = await api('/api/wind', {lat: p.lat, lon: p.lon}); app.cap(`${t('w_wind')}: ${t('tipwind', {s: speed(w.speed), d: w.towards})}`, 6000); }
  let items = [], centre = [0, 0], lit = null, from = null;
  function light(b) { if (b === lit) return; lit?.classList.remove('lit'); lit = b; if (!b) { box.style.setProperty('--arm', 0); return; } b.classList.add('lit'); box.style.setProperty('--turn', b.dataset.turn + 'deg'); box.style.setProperty('--arm', 1); tick(); buzz(6); }
  function close(back) { if (box.hidden) return false; box.hidden = true; lit = null; if (back) from?.focus?.({preventScroll: true}); return true; }
  function run(b) { const i = items[+b.dataset.i]; close(); buzz(12); i.run(); }
  function open(x, y, place, keys) {
    const now = app.now(); if (!now) return; items = LIST.filter(l => !l[2] || l[2](now)).map(([icon, name]) => ({icon, name, run: async () => { try { await (icon === 'wind' ? wind(place) : app[icon](place)); } catch (e) { app.cap(e.message, 5000); } }})); from = document.activeElement; box.setAttribute('aria-label', t('w_title')); lit = null; box.style.setProperty('--arm', 0);
    // The wheel stays whole on the screen. A line leads back to the place it is about.
    const R = innerWidth < 420 ? 96 : 108, half = R + 50, cx = Math.max(half + 2, Math.min(innerWidth - half - 2, x)), cy = Math.max(half + 46, Math.min(innerHeight - half - 14, y)); centre = [cx, cy];
    box.style.left = cx + 'px'; box.style.top = cy + 'px'; box.style.setProperty('--r', R + 'px');
    const dx = x - cx, dy = y - cy; box.innerHTML = '<div class="hub"></div><div class="arm"></div><div class="tether"></div><div class="spot"></div>'; const tether = box.querySelector('.tether');
    tether.style.transform = `rotate(${Math.atan2(dy, dx)}rad) scaleX(${Math.hypot(dx, dy) / 100})`; box.querySelector('.spot').style.transform = `translate(${dx}px,${dy}px)`;
    box.append(...items.map((it, i) => { const b = document.createElement('button'), a = i / items.length * 360, r = a * Math.PI / 180; b.type = 'button'; b.setAttribute('role', 'menuitem'); b.dataset.i = i; b.dataset.turn = a; b.style.setProperty('--x', Math.sin(r) * R + 'px'); b.style.setProperty('--y', -Math.cos(r) * R + 'px'); b.style.setProperty('--i', i);
      b.innerHTML = `<i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[it.icon]}"/></svg></i><span></span>`; b.lastChild.textContent = t(it.name); b.onpointerenter = b.onfocus = () => light(b); b.onclick = e => { e.stopPropagation(); run(b); }; return b; }));
    box.hidden = false; buzz(14); if (keys) box.querySelector('button').focus({preventScroll: true});
  }
  // Which choice lies the way the finger points. Near the middle, none does.
  function aim(x, y) { const dx = x - centre[0], dy = y - centre[1]; if (Math.hypot(dx, dy) < 36) return light(null); const n = items.length, a = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360; light(box.querySelectorAll('button')[Math.round(a / 360 * n) % n]); }
  addEventListener('pointerdown', e => { if (!box.hidden && !box.contains(e.target)) { close(); e.stopPropagation(); swallow(); } }, true);
  // The press that closes the wheel does nothing else on the map.
  function swallow() { const no = e => { e.stopPropagation(); e.preventDefault(); }; addEventListener('click', no, {capture: true, once: true}); setTimeout(() => removeEventListener('click', no, true), 450); }
  box.addEventListener('keydown', e => { const l = [...box.querySelectorAll('button')], i = l.indexOf(document.activeElement), d = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key]; if (d) { e.preventDefault(); l[(i + d + l.length) % l.length].focus(); } });
  addEventListener('resize', () => close()); addEventListener('blur', () => close());
  return {open, close, aim, swallow, pick() { if (lit) run(lit); }, get open_() { return !box.hidden; }};
}
