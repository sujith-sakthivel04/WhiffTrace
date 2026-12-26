// Two small panels on the map: "try another wind", opened from the wind pill, and the map key.
import {$} from './sheet.js';
import {t, speed, prefs, num, area, api} from './i18n.js';
import {BANDS} from './contours.js';

const $$ = (s, r) => [...r.querySelectorAll(s)];
const turn = v => ((Math.round(v) % 360) + 360) % 360;

// The reader's own wind. The streaks follow at once and, on an open case, the server draws what the map would be.
// It is never saved, and closing the panel brings the measured wind back.
export function windPanel({pill, sheet, caseNow, show}) {
  const box = $('#windpop'), dial = $('#dial'), range = $('#wrange'), out = $('#wres');
  let base = null, val = null, timer = 0, seq = 0, open = false;
  const label = w => { $('svg', pill).style.setProperty('--to', w.towards + 'deg'); $('span', pill).textContent = speed(w.speed); };
  const paint = () => {
    dial.style.setProperty('--to', val.towards + 'deg'); dial.setAttribute('aria-valuenow', val.towards); dial.setAttribute('aria-valuetext', val.towards + '°');
    $('#wdeg').textContent = val.towards + '°'; $('#wspd').textContent = speed(val.speed); range.value = val.speed;
    $('#wnote').textContent = t(caseNow() ? 'wp_note' : 'wp_home');
  };
  function place() {
    const r = pill.getBoundingClientRect(), w = box.offsetWidth, low = r.top > innerHeight / 2;
    box.style.left = Math.max(8, Math.min(innerWidth - w - 8, low ? r.right - w : r.left + (r.width - w) / 2)) + 'px';
    box.style.top = low ? '' : r.bottom + 8 + 'px'; box.style.bottom = low ? innerHeight - r.top + 8 + 'px' : '';
    box.style.maxHeight = (low ? r.top : innerHeight - r.bottom) - 16 + 'px';
  }
  // Puts the measured wind back. "keep" is for when the map is about to be drawn again anyway.
  function measured(keep) {
    clearTimeout(timer); seq++; out.textContent = ''; pill.classList.remove('trial');
    if (!base) return; val = {...base}; sheet.wind(base); label(base); if (!keep) show(null);
  }
  function change(next) {
    val = {towards: turn(next.towards ?? val.towards), speed: +(next.speed ?? val.speed)}; paint(); sheet.wind(val); label(val); pill.classList.add('trial');
    const c = caseNow(); if (!c) return; clearTimeout(timer); const mine = ++seq;
    timer = setTimeout(async () => { try { const r = await api(`/api/cases/${c.id}/windtry?towards=${val.towards}&speed=${val.speed}`); if (mine !== seq || !open) return;
      out.textContent = r.best ? t('wp_area', {a: area(r.area_km2)}) : t('wp_none'); show(r); } catch (e) { if (mine === seq) out.textContent = e.message; } }, 220);
  }
  function close(keep) { if (!open) return; measured(keep); open = false; box.hidden = true; pill.setAttribute('aria-expanded', 'false'); }
  pill.onclick = () => { if (open) return close(); if (!base) return; open = true; val = {...base}; box.hidden = false; pill.setAttribute('aria-expanded', 'true'); paint(); place(); };
  $('#wclose').onclick = () => { close(); pill.focus(); }; $('#wreset').onclick = () => { measured(); paint(); };
  range.oninput = () => change({speed: range.value});
  const point = e => { const r = dial.getBoundingClientRect(); change({towards: Math.atan2(e.clientX - r.left - r.width / 2, r.top + r.height / 2 - e.clientY) * 180 / Math.PI}); };
  dial.onpointerdown = e => { e.preventDefault(); dial.setPointerCapture(e.pointerId); dial.focus({preventScroll: true}); point(e); };
  dial.onpointermove = e => { if (dial.hasPointerCapture(e.pointerId)) point(e); };
  dial.onkeydown = e => { const d = {ArrowLeft: -10, ArrowDown: -10, ArrowRight: 10, ArrowUp: 10}[e.key]; if (d) { e.preventDefault(); change({towards: val.towards + d}); } };
  addEventListener('resize', () => open && place());
  return {
    get open() { return open; }, close,
    // The tape in the header turns the same wind as the dial.
    turn(to) { if (!open) pill.onclick(); if (open) change({towards: to}); },
    // The wind that was measured, or null where there is none to show.
    set(w) { base = w && {towards: turn(w.towards), speed: Math.max(.5, Math.min(12, w.speed))}; if (!w) close(true); },
    words() { if (open) { paint(); out.textContent = ''; } }
  };
}

// What each mark means. Pointing at a line, or pressing it, makes that layer stand out and fades the rest.
const KEYS = ['zone', 'b1', 'b2', 'b3', 'yes', 'no', 'peak', 'probe'];
export function mapKey(moved) {
  const box = $('#mapkey'), btn = $('#mkbtn'), list = $('#mklist'); let held = '';
  const focus = k => { document.body.dataset.focus = k; if (!k) delete document.body.dataset.focus; };
  for (const k of KEYS) {
    const li = document.createElement('li'), b = document.createElement('button'), i = document.createElement('i'), s = document.createElement('span');
    b.type = 'button'; b.dataset.k = k; b.setAttribute('aria-pressed', 'false'); i.className = 'sw ' + k; i.setAttribute('aria-hidden', 'true'); b.append(i, s); li.append(b); list.append(li);
    b.onpointerenter = b.onfocus = () => focus(k); b.onpointerleave = b.onblur = () => focus(held);
    b.onclick = () => { held = held === k ? '' : k; $$('button', list).forEach(x => x.setAttribute('aria-pressed', x.dataset.k === held)); focus(held); };
  }
  // It stays closed until there is a likely area or it is pressed. What the reader chose by hand is left alone.
  let pressed = false, chose = null;
  const openUp = v => { list.hidden = !v; btn.setAttribute('aria-expanded', v); };
  const press = () => { chose = pressed = list.hidden; openUp(list.hidden); moved?.(); };
  btn.onclick = press;
  // A window narrowed to phone size has no room to leave it open.
  matchMedia('(max-width:800px)').addEventListener('change', e => e.matches && openUp(false));
  openUp(false);
  return {
    press,
    // There is a likely area, or there no longer is one.
    area(has) { openUp(chose ?? (has && innerWidth >= 1100 && innerHeight >= 700)); },
    // How much of the map's side the open key takes.
    width: () => !list.hidden && innerWidth > 800 ? list.offsetWidth + 16 : 0,
    // Escape closes a key that was opened by hand. It says whether it did.
    shut() { if (!pressed || list.hidden) return false; pressed = chose = false; openUp(false); moved?.(); return true; },
    clear() { held = ''; $$('button', list).forEach(x => x.setAttribute('aria-pressed', 'false')); focus(''); },
    // Survey Print draws its bands at other steps, so the numbers follow the theme.
    words() {
      const cuts = prefs.look === 'print' ? [.3, .55, .8] : BANDS, pc = v => num(v * 100, 0) + '%';
      const text = {zone: t('mk_zone', {p: pc(.8)}), b1: t('mk_band', {p: pc(cuts[0])}), b2: t('mk_band', {p: pc(cuts[1])}), b3: t('mk_band', {p: pc(cuts[2])}), yes: t('s_yes'), no: t('s_no'), peak: t('mk_peak'), probe: t('k_ask')};
      for (const b of $$('button', list)) b.lastChild.textContent = text[b.dataset.k];
    }
  };
}
