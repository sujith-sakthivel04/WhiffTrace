// What is easy to miss: a button that opens the map wheel without a long press or a right click,
// one note that says so, and shortcuts on the home page. Downloaded after the first screen is up.
import {t, mem} from './i18n.js';

const $ = s => document.querySelector(s), touch = matchMedia('(pointer:coarse)'), hint = () => touch.matches ? 'tp_touch' : 'tp_mouse';
// Each shortcut presses a control that is already there, so nothing here can work differently from it.
const LIST = [['', () => $('#morebtn').click()], ['to3d', () => $('#tilt [data-view="3d"]').click(), () => !$('#tilt').hidden], ['wp_h', () => $('#windtag').click(), () => !$('#windtag').hidden],
  ['st_breeze', () => $('[data-pref=breeze]').click()], ['x_clean', () => $('#cleanbtn').click()], ['x_keys', () => $('#fkeys').click(), () => !touch.matches]];

export function createTips({stage, spread, now, tick, drawer}) {
  const more = document.createElement('button'); more.id = 'morebtn'; more.type = 'button'; more.innerHTML = '<i aria-hidden="true"><b></b><b></b><b></b></i>'; more.setAttribute('aria-haspopup', 'menu'); $('#dock').prepend(more);
  // The wheel opens in the middle of the part of the map that no panel covers.
  more.onclick = e => { tick(); const s = stage.getBoundingClientRect(), b = $('#board').getBoundingClientRect(), wide = innerWidth > 800, top = $('.mast').offsetHeight, rtl = document.documentElement.dir === 'rtl';
    const left = wide && !rtl ? b.right : s.left, right = wide && rtl ? b.left : s.right; spread((left + right) / 2, wide ? (top + s.bottom) / 2 : (top + b.top) / 2, !e.detail); };

  const easy = document.createElement('div'); easy.id = 'easy'; easy.innerHTML = '<h3></h3><div class="chips"></div>'; $('#start .links:not(#yours .links)').after(easy);
  const chips = LIST.map(([k, run, can]) => { const b = document.createElement('button'); b.type = 'button'; b.onclick = () => { if (innerWidth <= 800 && document.body.classList.contains('raised')) { drawer(false); setTimeout(run, 380); } else run(); }; b.can = can; b.k = k; return b; }); easy.lastChild.append(...chips);

  let tip = null; const drop = () => { tip?.remove(); tip = null; };
  function place() { if (!tip) return; const r = more.getBoundingClientRect(), s = stage.getBoundingClientRect(), rtl = document.documentElement.dir === 'rtl'; tip.style.top = r.top - s.top + r.height / 2 - tip.offsetHeight / 2 + 'px'; tip.style[rtl ? 'left' : 'right'] = (rtl ? r.right - s.left : s.right - r.left) + 12 + 'px'; tip.style[rtl ? 'right' : 'left'] = 'auto'; }
  // It is shown on the first three visits, until it is closed or the wheel has been opened once.
  function show() { const n = mem.get('tips', 0); if (mem.get('held') || n >= 3 || !now() || document.body.dataset.at !== 'start') return; mem.set('tips', n + 1);
    tip = document.createElement('div'); tip.id = 'tip'; tip.setAttribute('role', 'status'); tip.innerHTML = '<span></span><button type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg></button>'; tip.lastChild.onclick = () => { mem.set('held', 1); drop(); }; stage.append(tip); words(); place(); }
  addEventListener('resize', place); setTimeout(show, 2600);

  function words() { more.setAttribute('aria-label', t('w_title')); more.title = t('w_title'); easy.firstChild.textContent = t('tp_h'); for (const b of chips) { b.textContent = t(b.k || hint()); b.hidden = !!b.can && !b.can(); }
    if (tip) { tip.firstChild.textContent = t(hint()); tip.lastChild.setAttribute('aria-label', t('done')); place(); } }
  words(); new MutationObserver(words).observe(document.documentElement, {attributes: true, attributeFilter: ['lang']});
  // Some shortcuts only make sense once the map or its wind is there.
  for (const s of ['#tilt', '#windtag']) new MutationObserver(words).observe($(s), {attributes: true, attributeFilter: ['hidden']});
}
