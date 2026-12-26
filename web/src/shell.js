// The parts of the frame that move: the wind tape in the header, the footer with its scent line, and how buttons
// answer. Downloaded right after the first screen. Nothing here changes data or results.
import {prefs, mem} from './i18n.js';
import {buzz} from './sound.js';

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const calm = matchMedia('(prefers-reduced-motion:reduce)'), narrow = matchMedia('(max-width:800px)');
const NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], mod = v => (v % 360 + 360) % 360;
const PX = 2.6; // Pixels for one degree of the tape.
const SCRIPTS = ['あ', 'Я', '한', 'ع', '中'];

export function createShell({trial, sheet, still, tick, wheel: actions, drawer, keys}) {
  const root = document.documentElement, foot = $('#foot'), vane = $('#vane'), tag = $('#windtag'), arrow = $('svg', tag);
  const quiet = () => still() || calm.matches;
  function canvas(c) {
    const r = Math.min(2, devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight; if (!w || !h) return null;
    if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
    const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); return [g, w, h];
  }
  let ink, red, land, clear, sans;
  function colours() { const s = getComputedStyle(root), v = n => s.getPropertyValue(n).trim(); [ink, red, land, clear, sans] = ['--ink', '--stamp', '--paper', '--clear', '--display'].map(v); wake(); }

  // ---- The wind tape. Its middle is where the wind blows toward, the same as the arrow under it. ----
  let shown = 0, aim = 0, speed = 0, pace = 1.5;
  const heading = () => { const to = parseFloat(arrow.style.getPropertyValue('--to')); if (!Number.isFinite(to)) return;
    aim = shown + ((to - shown + 540) % 360 - 180); pace = Math.max(.5, Math.min(8, parseFloat(tag.textContent.replace(',', '.')) || 1.5));
    const a = to * Math.PI / 180; root.style.setProperty('--gx', Math.sin(a).toFixed(3)); root.style.setProperty('--gy', (-Math.cos(a)).toFixed(3)); wake(); };
  function drawTape(at) {
    const c = canvas($('canvas', vane)); if (!c) return; const [g, w, h] = c, mid = w / 2; if (tag.hidden) return;
    g.strokeStyle = g.fillStyle = ink; g.textAlign = 'center'; g.font = `700 13px ${sans}`;
    for (let d = Math.ceil((at - mid / PX) / 5) * 5; d <= at + mid / PX; d += 5) {
      const x = mid + (d - at) * PX, m = mod(d), far = Math.abs(x - mid) / mid; g.globalAlpha = Math.max(0, Math.min(1, (1 - far) * 1.8));
      g.lineWidth = m % 45 ? 1 : 2; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, m % 45 ? m % 15 ? 4 : 8 : 10); g.stroke();
      if (m % 45 === 0) g.fillText(NAMES[m / 45], x, 25); }
    g.globalAlpha = 1; g.fillStyle = red; g.beginPath(); g.moveTo(mid - 5, h); g.lineTo(mid + 5, h); g.lineTo(mid, h - 6); g.fill();
  }
  // Dragging it turns the reader's own wind, exactly like the dial it opens. A plain press opens the dial.
  let grab = null, slid = 0, dragged = false;
  tag.addEventListener('pointerdown', e => { if (narrow.matches || e.button) return; grab = e.clientX; slid = 0; dragged = false; });
  tag.addEventListener('pointermove', e => { if (grab === null) return; const d = e.clientX - grab; if (!dragged) { if (Math.abs(d) < 5) return; dragged = true; tag.setPointerCapture(e.pointerId); vane.classList.add('drag'); slid = aim; }
    grab = e.clientX; slid -= d / PX; trial.turn(mod(slid)); });
  const drop = () => { grab = null; vane.classList.remove('drag'); }; tag.addEventListener('pointerup', drop); tag.addEventListener('pointercancel', drop);
  tag.addEventListener('click', e => { if (dragged) { e.stopImmediatePropagation(); dragged = false; } }, true);
  tag.addEventListener('keydown', e => { const d = {ArrowLeft: -10, ArrowRight: 10}[e.key]; if (d && !narrow.matches) { e.preventDefault(); trial.turn(mod(aim + d)); } });
  new MutationObserver(heading).observe(arrow, {attributes: true, attributeFilter: ['style']});
  new MutationObserver(() => wake()).observe(tag, {attributes: true, attributeFilter: ['hidden']});

  // ---- The scent line along the footer. Every answer of the open case lands on it, oldest first. ----
  let marks = [], mx = -999, near = 0;
  function answers() {
    const list = document.body.dataset.at === 'case' ? $$('#ticker li') : [], now = performance.now(), had = marks.length, fresh = list.length < had ? 0 : had; if (list.length < had) marks = [];
    list.forEach((li, i) => { const x = (i + .5) / list.length, m = marks[i] ||= {x, at: now + Math.min(45, 550 / Math.max(1, list.length - fresh)) * (i - fresh)}; m.to = x; m.yes = li.classList.contains('y'); }); wake(); }
  new MutationObserver(answers).observe($('#ticker'), {childList: true});
  new MutationObserver(answers).observe(document.body, {attributes: true, attributeFilter: ['data-at']});
  function drawScent(t, dt) {
    const c = canvas($('#scent')); if (!c) return; const [g, w, h] = c, mid = h / 2, k = quiet() ? 0 : t / 1000 * (.5 + pace * .3) * (Math.sin(shown * Math.PI / 180) < 0 ? -1 : 1), amp = marks.length ? 1.6 : 3.4;
    const y = x => { const d = x - mx; return mid + Math.sin(x / 90 - k * 1.6) * amp + Math.sin(x / 37 - k * 2.3) * amp * .35 - near * 9 * Math.exp(-d * d / 7000); };
    g.strokeStyle = ink; g.lineWidth = 1.8; g.beginPath(); g.moveTo(0, y(0)); for (let x = 6; x <= w + 6; x += 6) g.lineTo(x, y(x)); g.stroke();
    for (const m of marks) { const f = quiet() ? 1 : Math.min(1, Math.max(0, (t - m.at) / 420)); if (!f) continue; const e = 1 - (1 - f) ** 3; m.x += (m.to - m.x) * (quiet() ? 1 : Math.min(1, dt * 6));
      const x = 20 + (root.dir === 'rtl' ? 1 - m.x : m.x) * (w - 40), yy = y(x) - (1 - e) * 16, r = 5 * (.4 + .6 * e); g.globalAlpha = e; g.lineWidth = 2; g.beginPath();
      if (m.yes) { g.fillStyle = red; g.strokeStyle = land; g.rect(x - r, yy - r, r * 2, r * 2); } else { g.fillStyle = land; g.strokeStyle = clear; g.arc(x, yy, r, 0, 7); } g.fill(); g.stroke(); g.globalAlpha = 1; }
  }
  addEventListener('pointermove', e => { mx = e.clientX; hot = e.clientY > innerHeight - 110; }, {passive: true}); let hot = false;

  // ---- One loop for both, at 30 pictures a second. With motion off, or on Low quality, it draws only when something changed. ----
  let last = 0, beat = 0, running = 0, seen = true;
  const idle = () => quiet() || prefs.quality === 'low';
  function frame(t) {
    running = 0; if (document.hidden) return; const dt = Math.min(.06, (t - last) / 1000);
    if (beat === (beat = Math.floor(t / 33.4))) { running = requestAnimationFrame(frame); return; } last = t;
    if (quiet()) { shown = aim; speed = 0; near = 0; }
    else { speed += ((aim - shown) * 60 - speed * 9) * dt; shown += speed * dt; near += ((hot && !narrow.matches ? 1 : 0) - near) * Math.min(1, dt * 5); }
    // A real vane never stands quite still.
    if (!narrow.matches) drawTape(shown + (idle() || grab !== null ? 0 : Math.sin(t / 900) * .9 + Math.sin(t / 370) * .5));
    if (seen) drawScent(t, dt);
    const moving = Math.abs(aim - shown) > .05 || Math.abs(speed) > .05 || Math.abs(near - (hot ? 1 : 0)) > .02 || marks.some(m => t - m.at < 440 || Math.abs(m.x - m.to) > .001);
    if (!idle() || !quiet() && moving) running = requestAnimationFrame(frame);
  }
  function wake() { if (!running) running = requestAnimationFrame(frame); }
  document.addEventListener('visibilitychange', wake); addEventListener('resize', wake); addEventListener('pointermove', () => hot && wake(), {passive: true});
  new IntersectionObserver(l => { seen = l.at(-1).isIntersecting; wake(); }).observe($('#scent'));
  new MutationObserver(colours).observe(root, {attributes: true, attributeFilter: ['data-theme', 'data-ink', 'data-still']});

  // ---- Letters that the wind carries ----
  const spell = (el, word) => el.replaceChildren(...[...word].map((c, i) => { const s = document.createElement('span'); s.textContent = c; s.style.setProperty('--i', i); return s; }));
  const name = $('#home .word'); spell(name, 'WhiffTrace'); spell($('#fbig'), 'WhiffTrace');
  // The big name in the footer always fills its line and never runs past it, whatever the letters or the text size.
  function fit() { const el = $('#fbig'), room = $('#fmore').clientWidth; if (!room) return; el.style.fontSize = '100px'; const wide = el.lastChild.offsetLeft + el.lastChild.offsetWidth - el.firstChild.offsetLeft + 34; el.style.fontSize = Math.min(100 * room / wide, innerHeight * (narrow.matches ? 1 : .4)) + 'px'; }
  document.fonts.ready.then(fit); new ResizeObserver(fit).observe($('#fmore'));
  const once = (el, cls, ms) => { if (quiet() || el.classList.contains(cls)) return; el.classList.add(cls); setTimeout(() => el.classList.remove(cls), ms); };
  $('#home').addEventListener('pointerenter', () => once($('#home'), 'go', 1300)); setTimeout(() => once($('#home'), 'go', 1300), 500);
  $('#fbig').addEventListener('pointerover', e => { const s = e.target.closest('span'); if (!s || quiet() || s.getAnimations().some(a => a.id)) return; const x = +root.style.getPropertyValue('--gx') * 26, y = +root.style.getPropertyValue('--gy') * 26;
    s.animate({translate: ['0 0', `${x}px ${y - 10}px`, '0 0'], rotate: ['0deg', x > 0 ? '9deg' : '-9deg', '0deg']}, {duration: 900, easing: 'cubic-bezier(.3,.7,.2,1)', id: 'blow'}); });

  // ---- The footer pulls up over the map. On phones it is the end of the home page and always open. ----
  const more = $('#fmore'), up = $('#fup'); let open = false;
  function pull(on) { open = on; const free = narrow.matches; more.inert = !on && !free; up.setAttribute('aria-expanded', on); foot.style.setProperty('--pull', on ? `${-more.offsetHeight}px` : '0px'); foot.classList.toggle('open', on || free && foot.classList.contains('open')); }
  up.onclick = () => { tick(); pull(!open); };
  addEventListener('resize', () => pull(open && !narrow.matches)); narrow.addEventListener('change', () => pull(false)); pull(false);
  addEventListener('pointerdown', e => { if (open && !foot.contains(e.target)) pull(false); }, {passive: true, capture: true});
  new IntersectionObserver(l => { if (narrow.matches && l.at(-1).isIntersecting) foot.classList.add('open'); }, {threshold: .4}).observe($('#fbig'));
  foot.addEventListener('click', e => { const to = e.target.closest('[data-go]')?.dataset.go; if (!to) return; pull(false); $('#' + to).click(); });
  $('#fkeys').onclick = () => { pull(false); keys(); };
  // Where the pointer is on the map, for people who want to write a place down.
  const here = $('#fhere'); $('#stage').addEventListener('pointermove', e => { if (!here.offsetParent) return; const p = sheet.unproject(e.clientX, e.clientY); here.textContent = `${p.lat.toFixed(3)}, ${p.lon.toFixed(3)}`; }, {passive: true});

  // ---- Buttons ----
  // Ink flows in from the side the pointer came from, and leaves by the side it goes out of.
  const FLOW = '.b,.chips button,.fold button,.stamp,.fates button,.fkey,#mkbtn,#strip>button,#langpick,#tour,#dock button';
  const side = (b, e) => { const r = b.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5, flat = Math.abs(x) * r.width / r.height > Math.abs(y) * 1.2;
    b.style.setProperty('--fx', flat ? Math.sign(x) || 1 : 0); b.style.setProperty('--fy', flat ? 0 : Math.sign(y) || 1); };
  for (const n of ['pointerover', 'pointerout']) addEventListener(n, e => { if (e.pointerType === 'touch') return; const b = e.target.closest?.(FLOW); if (!b || b.contains(e.relatedTarget)) return;
    if (n === 'pointerover') { b.classList.add('nojump'); side(b, e); void b.offsetWidth; b.classList.remove('nojump'); } else side(b, e); }, {passive: true});
  // A press lets go a small whiff: squares and rings, like the answers on the map, carried by the wind that is shown.
  const PUFF = FLOW + ',.links button,.seg button,.fcols button,.tick';
  addEventListener('pointerdown', e => { const b = e.target.closest?.(PUFF); if (!b || b.disabled || e.button || quiet() || prefs.spark === 'off') return;
    const box = Object.assign(document.createElement('div'), {className: 'puffs', ariaHidden: 'true'}), gx = +root.style.getPropertyValue('--gx') || .7, gy = +root.style.getPropertyValue('--gy') || -.7; box.setAttribute('aria-hidden', 'true');
    box.style.left = e.clientX + 'px'; box.style.top = e.clientY + 'px'; const strong = b.matches('.main,.stamp'), big = prefs.spark === 'big' ? 1.7 : 1, n = Math.round((strong ? 11 : 6) * big);
    for (let i = 0; i < n; i++) { const p = document.createElement('i'), a = i / n * 6.283 + Math.random() * .7, r = (14 + Math.random() * (strong ? 26 : 14)) * big, far = (26 + Math.random() * (strong ? 70 : 34)) * big, s = (7 + Math.random() * 5) * (big > 1 ? 1.25 : 1); if (i % 2) p.className = 'ring'; p.style.width = p.style.height = s + 'px'; box.append(p);
      p.animate({transform: ['translate(-50%,-50%) scale(.2)', `translate(${Math.cos(a) * r}px,${Math.sin(a) * r}px) scale(1) rotate(${a * 40}deg)`, `translate(${Math.cos(a) * r * 1.3 + gx * far}px,${Math.sin(a) * r * 1.3 + gy * far}px) scale(.3) rotate(${a * 90}deg)`], offset: [0, .45, 1], opacity: [1, 1, 0]}, {duration: 560 + Math.random() * 260, easing: 'cubic-bezier(.2,.5,.5,1)', fill: 'forwards'}); }
    (b.closest('[popover]') || document.body).append(box); setTimeout(() => box.remove(), 820); }, {passive: true});
  // The block of a segmented choice stretches as it travels, then settles.
  addEventListener('click', e => { const b = e.target.closest?.('.seg button'), s = b?.parentNode; if (!s || quiet() || b.getAttribute('aria-pressed') === 'true' && !e.isTrusted) return;
    s.animate({scale: ['1 1', '1.14 .8', '.95 1.07', '1 1'], easing: 'ease-out'}, {duration: 420, pseudoElement: '::before'}); }, true);
  // On a touch screen the block follows the finger, and the choice is made where the finger lets go.
  let slide = null, skip = 0;
  const under = (s, x) => [...s.children].find(b => { const r = b.getBoundingClientRect(); return x >= r.left && x < r.right; }), point = (s, b) => { for (const x of s.children) x.classList.toggle('at', x === b); };
  addEventListener('pointerdown', e => { const s = e.target.closest?.('.seg'); if (!s || e.pointerType === 'mouse') return; slide = {s, x: e.clientX, y: e.clientY, on: e.target.closest('button'), moved: false}; }, {passive: true});
  addEventListener('pointermove', e => { if (!slide || !slide.moved && Math.abs(e.clientX - slide.x) < 8) return; slide.moved = true; const b = under(slide.s, e.clientX); if (b && b !== slide.on) { slide.on = b; buzz(6); tick(); } point(slide.s, slide.on); }, {passive: true});
  for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => { if (!slide) return; const {s, on, moved} = slide; slide = null; point(s, null); if (!moved || n === 'pointercancel' || !on) return; skip = performance.now(); if (on.getAttribute('aria-pressed') !== 'true') on.click(); });
  addEventListener('click', e => { if (e.isTrusted && performance.now() - skip < 350 && e.target.closest?.('.seg')) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  // Swiping the panel sideways on a phone goes to the next group: Ask, Explore, Share.
  let swipe = null; const board = $('#board');
  board.addEventListener('touchstart', e => { const c = e.touches[0]; swipe = e.touches.length === 1 && !e.target.closest('.seg,#grip,input,textarea,select,#ticker,.hours') ? [c.clientX, c.clientY] : null; }, {passive: true});
  board.addEventListener('touchend', e => { if (!swipe) return; const c = e.changedTouches[0], dx = c.clientX - swipe[0], dy = c.clientY - swipe[1]; swipe = null; if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 2) return;
    const s = $$('#groups,#rtabs').find(x => x.offsetParent); if (!s) return; const l = [...s.children], i = l.findIndex(b => b.getAttribute('aria-pressed') === 'true'), to = l[i + (dx < 0 ? 1 : -1) * (root.dir === 'rtl' ? -1 : 1)]; if (to) { buzz(8); to.click(); } }, {passive: true});
  // The new group comes in from the side it lies on.
  let was = 0; $('#groups').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const i = [...b.parentNode.children].indexOf(b), way = Math.sign(i - was) * (root.dir === 'rtl' ? -1 : 1); was = i; if (!way || quiet()) return;
    $$('#case [data-pane]').filter(p => p.offsetParent).forEach((p, n) => p.animate({transform: [`translateX(${way * 34}px)`, 'none'], opacity: [0, 1]}, {duration: 300, delay: n * 35, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards'})); });

  // ---- The map wheel: a right click, or a finger held still, on the map ----
  let wheel = null, press = null; const stage = $('#stage'), onMap = e => e.target.closest?.('#stage') && !e.target.closest('button:not(.pin),[role=slider],#dock,#tools,#mapkey,a');
  const theWheel = async () => wheel ||= (await import('./wheel.js')).createWheel(actions);
  async function spread(x, y, keys) { const r = stage.getBoundingClientRect(), p = sheet.unproject(x - r.left, y - r.top), at = {lat: +p.lat.toFixed(3), lon: +(((p.lon + 540) % 360) - 180).toFixed(3)}; if (!actions.now()) return false; (await theWheel()).open(x, y, at, keys); mem.set('held', 1); document.querySelector('#tip')?.remove(); return true; }
  addEventListener('contextmenu', e => { if (!onMap(e)) return; e.preventDefault(); if (press || wheel?.open_) return; const r = stage.getBoundingClientRect(), k = e.clientX || e.clientY; spread(k ? e.clientX : r.left + r.width * .65, k ? e.clientY : r.top + r.height / 2, !k || e.button !== 2); });
  addEventListener('pointerdown', e => { clearTimeout(press?.timer); if (e.pointerType === 'mouse') { press = null; return; } if (!e.isPrimary || !onMap(e)) { press = null; return; } const me = press = {x: e.clientX, y: e.clientY, open: false};
    me.timer = setTimeout(async () => { if (press !== me || !await spread(me.x, me.y)) return; if (press === me) me.open = true; }, 460); }, {passive: true});
  addEventListener('pointermove', e => { if (!press || !e.isPrimary) return; if (press.open) return wheel.aim(e.clientX, e.clientY); if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) { clearTimeout(press.timer); press = null; } }, {passive: true});
  // While a finger steers the wheel, the map under it keeps still.
  addEventListener('touchmove', e => { if (press?.open) { e.stopPropagation(); if (e.cancelable) e.preventDefault(); } }, {capture: true, passive: false});
  for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => { if (!press) return; clearTimeout(press.timer); if (press.open) { wheel.swallow(); if (n === 'pointerup') wheel.pick(); } press = null; });

  // ---- What is easy to miss: a button for the wheel and a few shortcuts on the home page ----
  import('./tips.js').then(m => m.createTips({stage, spread, now: actions.now, tick, drawer})).catch(e => console.warn(e));

  // ---- The sound of the wind, downloaded when it is first turned on ----
  let breeze = null; const air = async () => { if (!breeze && !prefs.breeze) return; breeze ||= (await import('./breeze.js')).createBreeze(); breeze.sync(); };
  addEventListener('change', e => { if (e.target.matches?.('[data-pref=breeze],[data-pref=still]')) air(); }); $('#sreset').addEventListener('click', air);
  if (prefs.breeze) addEventListener('pointerdown', air, {once: true});

  // The language key shuffles through other alphabets.
  const lang = $('#langpick'), code = $('b', lang); let roll = 0;
  lang.addEventListener('pointerenter', () => { if (quiet() || roll) return; let i = 0; roll = setInterval(() => { if (i < SCRIPTS.length) code.textContent = SCRIPTS[i++]; else { clearInterval(roll); roll = 0; code.textContent = prefs.lang.toUpperCase(); } }, 95); });

  // ---- A new look spreads over the page from the button that asked for it ----
  // The letters of the new look are fetched first, and the map is repainted inside the change, so nothing jumps afterwards.
  const FACES = {print: ['400 16px "Instrument Serif"', '400 16px "IBM Plex Mono"', '600 16px "IBM Plex Mono"', '400 16px "IBM Plex Sans"', '600 16px "IBM Plex Sans"'], flat: ['16px "Bricolage Grotesque"', '16px "Schibsted Grotesk"', '16px "Azeret Mono"', '16px "Plus Jakarta Sans"']};
  const faces = l => Promise.all(l.map(f => document.fonts.load(f))).catch(() => {}), all = () => faces([...FACES.print, ...FACES.flat]);
  $('#legend').addEventListener('beforetoggle', all, {once: true}); $('#themes').addEventListener('pointerenter', all, {once: true});
  let turning = null;
  async function sweep(from, change) {
    if (quiet() || document.hidden) return change();
    const me = turning = {}, r = from.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    await Promise.race([faces(FACES[prefs.look] || FACES.flat), new Promise(ok => setTimeout(ok, 900))]); if (turning !== me) return;
    root.classList.add('sweep'); sheet.hold(true);
    if (document.startViewTransition) { const v = document.startViewTransition(change);
      v.ready.then(() => root.animate({clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`]}, {duration: 620, easing: 'cubic-bezier(.5,0,.2,1)', pseudoElement: '::view-transition-new(root)'})).catch(() => {});
      await v.finished.catch(() => {}); }
    else { await change(); await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))); }
    if (turning === me) { root.classList.remove('sweep'); sheet.hold(false); fit(); }
  }

  colours(); heading(); shown = aim - (quiet() ? 0 : 50); answers();
  return {sweep, escape() { if (wheel?.close(true)) return true; if (!open) return false; pull(false); up.focus({preventScroll: true}); return true; }};
}
