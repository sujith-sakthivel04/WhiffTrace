// Clean view, keyboard shortcuts and three hidden things. Downloaded when one of them is first used.
// None of it changes data or results.
import {t, mem, prefs} from './i18n.js';
import {buzz} from './sound.js';

const $ = s => document.querySelector(s);
const still = () => prefs.still || matchMedia('(prefers-reduced-motion:reduce)').matches;
const SKUNK = `<svg viewBox="0 0 120 68" aria-hidden="true"><g class="scent"><path/><path/><path/></g><g class="beast">
<path d="M34 46C14 46 4 32 10 18C15 7 30 4 38 12C30 12 25 17 26 24C27 31 35 35 44 36"/><path d="M34 46C36 34 52 30 66 32C80 33 88 38 92 44C86 54 70 56 56 55C44 54 36 52 34 46Z"/>
<path d="M40 40C52 33 72 34 88 42M16 20C16 14 22 10 28 10"/><path d="M88 40C96 34 104 38 110 46C112 49 108 52 102 51L92 49M92 38l2-6 4 5"/><path d="M46 54v8h5M60 55v8h5M76 54v8h5M88 50l2 10h5"/>
<circle cx="101" cy="43" r="1.4"/><circle cx="111" cy="47" r="1.8"/></g></svg>`;
const KEYS = [['N', 'x_new'], ['T', 'theme'], ['M', 'x_3d'], ['K', 'mk_title'], ['H', 'x_clean'], ['?', 'x_keys']];

export function createExtras(app) {
  let typed = '', last = 0, list = null, walker = null, down = null;
  function found(id) { const all = mem.get('secrets', []); if (all.includes(id)) return; mem.set('secrets', [...all, id]); app.secrets(); }

  // ---- Clean view: only the map, its label and its credits ----
  const cleaned = () => document.body.classList.contains('clean');
  // A tap brings the panels back. A drag of the map does not.
  const press = e => { down = [e.clientX, e.clientY]; };
  const lift = e => { if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8) return; e.stopPropagation(); addEventListener('click', swallow, {capture: true, once: true}); setTimeout(() => removeEventListener('click', swallow, true), 400); clean(false); };
  const swallow = e => { e.stopPropagation(); e.preventDefault(); };
  function clean(on) {
    document.body.classList.toggle('clean', on); down = null;
    for (const [n, f] of [['pointerdown', press], ['pointerup', lift]]) on ? addEventListener(n, f, true) : removeEventListener(n, f, true);
  }

  // ---- The list of shortcuts ----
  const open = () => !!list?.matches(':popover-open');
  function shortcuts() {
    if (!list) { list = document.createElement('div'); list.id = 'keys'; list.popover = 'auto'; document.body.append(list); }
    if (open()) return list.hidePopover();
    list.innerHTML = '<div class="fold"><h2></h2><button type="button"></button></div><dl></dl>';
    list.querySelector('h2').textContent = t('x_keys'); const shut = list.querySelector('button'); shut.textContent = t('done'); shut.onclick = () => list.hidePopover();
    list.querySelector('dl').append(...KEYS.flatMap(([k, name]) => { const a = document.createElement('dt'), b = document.createElement('dd'), c = document.createElement('kbd'); c.textContent = k; a.append(c); b.textContent = t(name); return [a, b]; }));
    list.showPopover();
  }

  // ---- A gust across the wind strokes ----
  function gust() { if (!app.simulated()) return; app.gust(); buzz(20); found('gust'); }

  // ---- A skunk, walking along the bottom of the map ----
  function leave() { walker?.remove(); walker = null; }
  function skunk() {
    if (walker || !app.simulated()) return;
    const el = walker = document.createElement('div'); el.id = 'skunk'; el.innerHTML = SKUNK; document.body.append(el);
    // Its scent drifts the way the shown wind blows.
    const turn = parseFloat($('#windtag svg').style.getPropertyValue('--to')) * Math.PI / 180, wx = Math.sin(turn) || 0, wy = -Math.cos(turn) || 0;
    el.querySelectorAll('.scent path').forEach((p, i) => p.setAttribute('d', `M12 ${16 + i * 10}q-24 ${(i - 1) * 7} ${-24 + wx * 46} ${(i - 1) * 7 + wy * 40}`));
    const board = $('#board').getBoundingClientRect(), wide = innerWidth > 800, rtl = prefs.lang === 'ar', from = wide && !rtl ? board.right : 0, to = wide && rtl ? board.left : innerWidth;
    el.style.bottom = (wide ? 48 : Math.max(26, innerHeight - board.top + 4)) + 'px';
    const at = x => `translateX(${x}px)`, mid = (from + to) / 2 - 56;
    const walk = el.animate({transform: still() ? [at(mid), at(mid)] : [at(from - 20), at(to - 90)], opacity: [0, 1, 1, 1, 1, 1, 1, 1, 1, 0]}, {duration: still() ? 4000 : 9000, fill: 'both'});
    walk.onfinish = () => { if (walker === el) leave(); };
    found('skunk');
  }

  // ---- A stamp for beating the app at its own game ----
  function nose() { const p = document.createElement('p'); p.className = 'nose'; p.textContent = t('x_nose'); $('#gs').append(p); found('nose'); }

  function key(k, repeat) {
    if (open()) { if (k === '?' && !repeat) shortcuts(); return; }
    const now = Date.now(); typed = ((now - last < 1500 ? typed : '') + k).slice(-5); last = now; if (typed === 'skunk') skunk();
    // The word has an n and two k's in it: while it is being typed they are letters, not shortcuts.
    if (repeat || !'hntmk?'.includes(k) || ['sk', 'sku', 'skun', 'skunk'].some(w => typed.endsWith(w))) return;
    if (k === 'h') return clean(!cleaned());
    if (k === 't') return $('#themes').click();
    if (k === 'm') { const b = $('#tilt'); if (!b.hidden) b.querySelector('[aria-pressed=false]')?.click(); return; }
    clean(false);
    if (k === '?') shortcuts();
    else if (k === 'n') { if (document.body.dataset.at !== 'begin') $('#new').click(); }
    else if ($('#mkbtn').getClientRects().length) $('#mkbtn').click();
  }
  // Escape closes what this file opened, and says whether it did.
  function escape() { if (open()) { list.hidePopover(); return true; } if (cleaned()) { clean(false); return true; } return false; }

  return {key, escape, clean, gust, nose, leave};
}
