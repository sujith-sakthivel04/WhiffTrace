import {createSheet, $} from './sheet.js';
import {KINDS, LANGS, mem, prefs, loadWords, t, smellName, num, pct, clock, dist, area, areaOf, areaUnit, speed, miles, applyPrefs, resetPrefs, GLASS, locale, grain, api, apiUrl, where, teller, twice} from './i18n.js';
import {stamp, paper, tick, buzz} from './sound.js';
import {steps} from './progress.js';
import {windPanel, mapKey} from './mapui.js';

const $$ = s => [...document.querySelectorAll(s)], TOWN = [[40.318, -80.027], [40.482, -79.813]], wait = ms => new Promise(r => setTimeout(r, ms));
const LIVE_SITE = import.meta.env.VITE_PUBLIC_URL || 'https://whifftrace.deployxa.online';
const LOCAL = /^(localhost|127\.|\[::1\])/.test(location.hostname);
let coach = null, lounge = null, city = null; // The guide and the live room. Each is downloaded when it is first opened.
let cur = null, timer = null, busy = false, picking = false, hero = 0;
let device = mem.get('device') || (crypto.randomUUID?.() || 'tab-' + Math.random().toString(36).slice(2) + 'xxxxxxxx'); mem.set('device', device);
const owners = mem.get('owners', {}), ownerHead = () => ({'X-Owner': owners[cur.id] || ''});
const say = m => { $('#msg').textContent = m || ''; }, tell = teller(say), still = () => prefs.still;
const span = s => Object.assign(document.createElement('span'), {textContent: s});
const row = (a, b) => { const e = document.createElement('li'), s = document.createElement('strong'); e.append(span(a), s); s.textContent = b; return e; };
const hide = (o, v = true) => { for (const s of [].concat(o)) $(s).hidden = v; };

const barH = () => $('.mast').offsetHeight;
const sheet = createSheet($('#stage'), {onClick: mapClick, metric: () => miles() ? [.621371, 'mi'] : [1, 'km']});
sheet.setInset(() => innerWidth > 800 ? {[prefs.lang === 'ar' ? 'right' : 'left']: board.offsetWidth + 60, [prefs.lang === 'ar' ? 'left' : 'right']: 60, top: barH() + 24, bottom: coach?.on ? $('#coach').offsetHeight + 44 : 50} : {top: barH() + 24, bottom: Math.min(innerHeight * .5, peek()) + 72, left: 24, right: 24});

// ---- Page changes: the headline, the area counter and the contours move from the old state to the new one ----
// Only transform, opacity and clip-path are animated. The browser's default size animation is switched off in CSS.
let moving = null;
async function morph(change) {
  if (!document.startViewTransition || still() || document.hidden) { change(); return; }
  const names = ['.headline', '.km'], at = s => { const e = $$(s).find(e => e.offsetParent); return e && e.getBoundingClientRect(); }, before = names.map(at);
  const v = moving = document.startViewTransition(change); v.ready.then(() => names.forEach((s, i) => { const a = before[i], b = at(s); if (!a || !b) return;
    document.documentElement.animate({transform: [`translate(${a.left - b.left}px,${a.top - b.top}px)`, 'translate(0,0)']}, {duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)', composite: 'add', pseudoElement: `::view-transition-group(${s === '.km' ? 'km' : 'headline'})`}); })).catch(() => {});
  v.finished.catch(() => {}); await v.updateCallbackDone;
}

function act(b, fn) { $(b).addEventListener('click', async () => { const e = $(b); if (e.disabled) return; e.disabled = true; say(); tell(e, ''); try { await fn(e); } catch (x) { tell(e, x.cancel ? '' : x.message); } e.disabled = false; gates(); }); }
// When the phone cannot give a location, the person taps their place on the map instead.
let tap = null; const cancelled = () => Object.assign(Error('cancelled'), {cancel: true});
function dropTap() { if (tap) { const w = tap; tap = null; cap(''); w.no(cancelled()); } }
// Closing a hint that waits for a tap on the map also gives up that step.
function closeHint() { const waits = cap.waits; cap(''); if (waits === 'tap') { dropTap(); if (document.body.dataset.at === 'begin') drawer(true); } else if (waits === 'pick') picking = false; }
async function locate(btn) { dropTap(); const screen = hero, note = m => tell(btn, m);
  try { const p = await where(note); if (screen !== hero) throw cancelled(); note(''); return p; } catch (x) { if (screen !== hero) throw cancelled(); if (!x.location) throw x;
    note(x.message + ' ' + t('tapmap')); if (!cur) sheet.look(20, 0, 1.4); cap(t('tapmap'), 0, 'tap'); drawer(false); picking = false; return new Promise((ok, no) => tap = {no, ok: p => { cap(''); note(''); ok(p); }}); } }
function gates() { if (!cur) return; $('#predict').disabled = !cur.best || cur.historical; $('#predwhy').textContent = cur.best ? '' : t(cur.status === 'waiting_for_wind' ? 'needwind' : 'needlead'); $('#blind').disabled = !cur.witnesses.available;
  $('#whatif').disabled = !cur.best || !cur.next.length; $('#back').disabled = $('#trace').disabled = !cur.reports.some(r => r.smell && r.used) || !Object.keys(cur.paths).length; }

function wipe() { sheet.clearPins(); sheet.clearMarks(); sheet.draw(sheet.main, []); sheet.setTrails([], {}); sheet.back(0); home1 = null; split(null); cap(''); }
function show(id) { if (document.body.dataset.at === 'begin' && id !== 'begin') leftAt = Date.now(); trial.close(true); legendKey.clear(); hero++; dropTap(); stopTrace(); $$('.note').forEach(n => n.remove()); for (const s of ['start', 'begin', 'case', 'more', 'game', 'real', 'privacy']) $('#' + s).hidden = s !== id; wipe(); setWind(null); say(); picking = false; live = null; stopReplay(); coach?.moved(id); if (id !== 'case') { lounge?.leave(); clearTimeout(timer); cur = null; }
  document.body.dataset.at = id; status(); $('#scroll').scrollTop = 0; sheet.options(knobs()); dockSync(); }
// The header says what is on screen. "Live" is only for an open real case that is still running: never for
// simulations, past cases, the Pittsburgh reports, or the two possible futures of "What if?".
// Small phones show the label as a dot, so the word also stands at the top of the drawer.
const TITLES = {begin: 'start', game: 'm_play', real: 'm_proof', privacy: 'privacy'};
function status() { const at = document.body.dataset.at, c = at === 'case' ? cur : null, demo = at === 'start' || at === 'game' || (at === 'more' ? !live || live.c.demo : !!c?.demo), k = demo ? 'simtag' : c && !c.historical ? 'live' : '';
  const tag = $('#simtag'); tag.hidden = !k; if (k) { tag.dataset.t = k; tag.textContent = t(k); } tag.title = $('#grip').dataset.sim = k ? t(k) : ''; $('#grip').dataset.kind = k;
  const h = $('#mtitle'), title = c ? upper(smellName(c.target)) : at === 'more' ? t(live ? 'whatif' : 'm_more') : TITLES[at] ? t(TITLES[at]) : ''; h.textContent = h.title = title; h.hidden = !title; fitBar(); }
// Words in the header give way to icons when they would not fit on one line.
function fitBar() { const bar = $('.mast'), h = $('#mtitle'); bar.classList.remove('compact'); const used = ['#home', '#simtag', '#strip'].reduce((a, s) => a + $(s).offsetWidth, 0) + (h.hidden ? 0 : Math.min(110, h.scrollWidth)) + 68; bar.classList.toggle('compact', used > bar.clientWidth); }
{ const o = new ResizeObserver(fitBar); for (const s of ['.mast', '#home', '#simtag', '#strip']) o.observe($(s)); }
// On a phone the map controls stay above the drawer. On wider screens they are part of the header.
const narrow = matchMedia('(max-width:800px)'), dockTools = () => narrow.matches ? $('#stage').append($('#tools')) : $('#strip').prepend($('#tools'));
narrow.addEventListener('change', dockTools); dockTools();
function windSync() { const b = $('#windtag'); b.classList.toggle('off', !prefs.wind); b.setAttribute('aria-label', `${t('wp_h')}: ${$('#windtag span').textContent}`); b.title = t('wp_h'); }
// Where a reader tries another wind, the areas, the peak and the trails follow it until the panel is closed.
const trial = windPanel({pill: $('#windtag'), sheet, caseNow: () => cur && !$('#case').hidden ? cur : null, show: r => {
  if (!cur || $('#case').hidden) return; if (r) $('#why').open = false; const c = r || cur; sheet.draw(sheet.main, c.cells); peak(c, !!r); if (r) sheet.back(0); else setBack(+$('#back').value);
  // An area that moved out of sight is brought back, unless the reader has placed the map themselves.
  if (c.best && !sheet.touched) { const q = sheet.project(...c.best); if (q.x < (innerWidth > 800 ? board.offsetWidth + 40 : 20) || q.x > sheet.cam.w - 80 || q.y < barH() + 40 || q.y > sheet.cam.h - (innerWidth > 800 ? 60 : peek() + 60)) sheet.fit(frameOf(c.cells)); } }});
const legendKey = mapKey();
function setWind(w) { sheet.wind(w); sheet.rate(1); trial.set(w); $('#windtag').hidden = !w; if (w) { $('#windtag svg').style.setProperty('--to', +w.towards + 'deg'); $('#windtag span').textContent = speed(w.speed); windSync(); } }
function cap(s, ms, waits) { const c = $('#caption'); $('span', c).textContent = s; c.hidden = !s; cap.waits = waits; document.body.classList.toggle('aim', !!s && !!waits); if (!s && document.body.dataset.at === 'begin') readout(); clearTimeout(cap.t); if (ms) cap.t = setTimeout(() => c.hidden = true, ms); }

const answer = (p, yes, o = {}) => sheet.pin(p[0], p[1], yes ? 'yes' : 'no', o), person = (p, o = {}) => sheet.pin(p[0], p[1], 'person', o);
const probe = (p, text, o) => sheet.pin(p[0], p[1], 'probe', {text, ...o}), named = (p, label, cls) => sheet.pin(p[0], p[1], cls, {label, name: label});

// ---- Rolling area counter ----
function roll(box, km2, ms) { const el = $(box); el.hidden = km2 == null; clearInterval(el.timer); if (km2 == null) { el.at = 0; return; } const to = areaOf(km2), from = el.at || to * 1.6, t0 = performance.now(), dp = to < 10 ? 1 : 0; el.at = to; $('span', el).textContent = areaUnit();
  const put = v => $('b', el).textContent = num(v, dp); if (still()) return put(to); put(from); el.timer = setInterval(() => { const k = Math.min(1, (performance.now() - t0) / ms); put(from + (to - from) * (1 - (1 - k) ** 3)); if (k === 1) clearInterval(el.timer); }, 40); }
const counter = km2 => roll('#km', km2, 900);

let top = null;
// The distance from the best guess that takes in 80% of the belief drawn on the map.
function reach([lat, lon], cells) { const k = Math.cos(lat * Math.PI / 180), d = cells.map(c => [Math.hypot((c[0] - lat) * 110.57, (c[1] - lon) * 111.32 * k), c[2]]).sort((a, b) => a[0] - b[0]), all = d.reduce((s, c) => s + c[1], 0); let had = 0;
  for (const [km, w] of d) if ((had += w) >= all * .8) return km; return 0; }
function peak(c, tried) { if (top) sheet.unpin([top]); top = null; if (!c.best || !c.cells.length) return; const s = `${t(tried ? 'peakt' : 'mk_peak')}\n${t('peakr', {d: dist(reach(c.best, c.cells))})}\n${t('fromn', {n: c.used}).replace(/[.。]\s*$/, '')}`; top = sheet.pin(c.best[0], c.best[1], 'peak', {label: s, name: s}); }

// ---- One case ----
const blew = w => w ? ' · ' + t('tipwind', {s: speed(w.speed), d: w.towards}) : '';
// Dots that would sit on top of each other become one pin that says how many answers are there.
let answered = [], fresh = new Set();
function answers(list) { sheet.unpin(answered); const groups = [];
  for (const r of list) { const p = sheet.project(r.lat, r.lon), g = groups.find(g => Math.hypot(g.p.x - p.x, g.p.y - p.y) < 13); g ? g.all.push(r) : groups.push({p, all: [r]}); }
  answered = groups.map(g => { const r = g.all[0], y = g.all.filter(r => r.smell).length, n = g.all.length - y, one = g.all.length === 1;
    const pin = sheet.pin(r.lat, r.lon, (one ? r.smell ? 'yes' : 'no' : y && n ? 'mixed' : y ? 'yes many' : 'no many') + (one && !r.used ? ' unused' : '') + (g.all.some(r => fresh.has(r)) ? ' landed' : ''), {text: one ? '' : g.all.length,
      tip: one ? `${r.smell ? smellName(r.kind) : t('s_no')}, ${clock(r.t)}${blew(r.wind)}${r.used ? '' : ' · ' + t('notused')}` : `${t('dotsum', {y, n})} · ${clock(g.all.at(-1).t)}${blew(g.all.at(-1).wind)}`}); pin.all = g.all; return pin; }); answered.list = list; }
// Pointing at or focusing a line of the tape lights up the marker that holds that report.
let lit = null; function light(r) { lit?.el.classList.remove('hl'); lit = r && answered.find(p => p.all.includes(r)); lit?.el.classList.add('hl'); }
let zoomed = 0; setInterval(() => { if (!document.hidden && cur && !$('#case').hidden && Math.abs(sheet.cam.z - zoomed) > .4) { zoomed = sheet.cam.z; answers(answered.list || []); } }, 400);
const HEAD = {not_enough_evidence: 'nolead', narrowing: 'narrow', located: 'lead', waiting_for_wind: 'wind'}, SAY = {not_enough_evidence: 'd_none', narrowing: 'd_narrow', located: 'd_lead', waiting_for_wind: 'd_wind'};
const paint = async c => !cur || cur.id !== c.id || cur.status !== c.status || $('#case').hidden ? morph(() => draw(c)) : draw(c);
function draw(c) {
  trial.close(true); if ($('#case').hidden) show('case'); $('#crow').hidden = fromReport !== c.id; const first = cur?.id !== c.id, was = first ? 0 : cur.reports.length; cur = c; document.body.dataset.at = 'case'; status(); split(null);
  hide(['#live', '#liveq'], c.demo || c.historical); hide(['#sim', '#reveal'], !c.demo); $('#stamps').classList.toggle('watch', c.demo || c.historical); for (const s of ['#ryes', '#rno']) $(s).disabled = c.demo || c.historical;
  $('#head').textContent = t(c.historical ? 'past' : HEAD[c.status]); counter(c.best ? c.area_km2 : null);
  const out = [c.older && t('old_n', {n: c.older}), c.other_smell && t('diff_n', {n: c.other_smell})].filter(Boolean);
  $('#detail').textContent = [c.historical && t('asof', {d: new Date(c.as_of * 1000).toLocaleString(locale(), {dateStyle: 'medium', timeStyle: 'short'})}), t(SAY[c.status]), t('fromn', {n: c.used}), out.length && t('leftout', {l: out.join(', ')})].filter(Boolean).join(' ');
  sheet.clearPins(); sheet.clearMarks(); answered = []; sheet.origin(c.lat, c.lon); const close = () => frameOf([...c.cells, ...c.reports.filter(r => r.smell && r.used).map(r => [r.lat, r.lon])]);
  if (first) { sheet.touched = false; sheet.fit(c.best ? close() : c.demo ? TOWN : around(c.lat, c.lon, 7)); }
  // As the search tightens, the view follows it, unless the person has moved the map themselves.
  else if (c.best && c.reports.length > was && !sheet.touched) sheet.fit(close());
  sheet.draw(sheet.main, c.cells);
  const p = c.predictions.at(-1); if (p && p.target >= c.now - 1800) for (const [a, o] of p.points) sheet.ring(sheet.main, a, o, .48, 'forecast');
  fresh = new Set(c.reports.slice(was)); answers(c.reports); peak(c);
  c.next.forEach((n, i) => probe([n.lat, n.lon], i + 1, {tip: t(c.best ? 'tipbest' : 'tipask'), click: () => c.best ? liveFuture(c, n) : say(t('askhere'))}));
  for (const s of c.suspects) sheet.pin(s.lat, s.lon, 'site', {tip: s.name});
  setWind(c.wind); $('#sus').hidden = !c.suspects.length; $('#sus ul').replaceChildren(...c.suspects.map(s => row(s.name, pct(s.share))));
  $('#preds').replaceChildren(...c.predictions.map(p => row(t('sealedfor', {t: clock(p.target)}), p.checked ? t('matched', {a: p.matched, b: p.checked}) : t('waiting'))));
  $('#evidence').href = apiUrl(`/case/${c.id}/evidence`); $('#csv').href = apiUrl(`/case/${c.id}/answers.csv`); $('#steps').replaceChildren(...steps(c)); inspector(c); after(c); letter(c); $('#data').hidden = c.demo && !owners[c.id]; $('#takeback').hidden = c.demo; $('#delcase').hidden = !owners[c.id]; $('#rep').hidden = c.reports.length < 2; $('#pre').hidden = $('#str').hidden = c.historical; people(c.witnesses); tape(c.reports, was);
  sheet.setTrails(c.reports.filter(r => r.smell && r.used), c.paths); stopTrace(); setBack(18);
  if (first) { coach?.moved('case', c.id); lounge?.leave(); history.replaceState(null, '', '#' + c.id); if (owners[c.id]) { invite(c); remember(c); } for (const d of $$('#case details')) d.open = false; pane('explore'); $('#hours').hidden = true; $('#strtext').textContent = t('strpick'); beat(); const m = mem.get('place'); if (m && !c.demo && c.best && !c.historical) street(m, true); }
  if (myPlace) house(myPlace); gates(); dockSync(); $('#whyb').hidden = $('#why').hidden = !c.best; if (first || !c.best) { spot8 = null; $('#why').open = false; } else if ($('#why').open) explain(spot8, true).catch(() => {}); }
// The smallest frame that holds these areas and answers, at least a few km wide so there is context around them.
function frameOf(points, km = 3.5) { const a = points.map(p => p[0]), o = points.map(p => p[1]), lat = (Math.min(...a) + Math.max(...a)) / 2, lon = (Math.min(...o) + Math.max(...o)) / 2, m = around(lat, lon, km); return [[Math.min(m[0][0], ...a), Math.min(m[0][1], ...o)], [Math.max(m[1][0], ...a), Math.max(m[1][1], ...o)]]; }
const around = (lat, lon, km) => { const a = km / 110.57, o = km / (111.32 * Math.cos(lat * Math.PI / 180)); return [[lat - a, lon - o], [lat + a, lon + o]]; };
// The strip under the stamps: every report in order, newest at the end.
function tape(list, was) { const el = $('#ticker'), y = list.filter(r => r.smell).length; $('#ryes i').textContent = y || ''; $('#rno i').textContent = list.length - y || '';
  el.replaceChildren(...list.map((r, i) => { const li = document.createElement('li'); li.className = (r.smell ? 'y' : 'n') + (was && i >= was ? ' in' : ''); li.style.setProperty('--i', i - was); const b = document.createElement('button'); b.type = 'button';
    b.innerHTML = `<b>${String(i + 1).padStart(2, '0')}</b> <em></em> <span dir="ltr">${clock(r.t)} ${r.lat.toFixed(3)}, ${r.lon.toFixed(3)}</span>`; b.querySelector('em').textContent = t(r.smell ? 's_yes' : 's_no');
    b.onclick = () => { const q = sheet.project(r.lat, r.lon), at = answered.find(p => { const z = sheet.project(p.lat, p.lon); return Math.hypot(z.x - q.x, z.y - q.y) < 14; }); if (at) sheet.point(at); }; b.onpointerenter = b.onfocus = () => light(r); b.onpointerleave = b.onblur = () => light(null); li.append(b); return li; }));
  el.scrollTo({left: prefs.lang === 'ar' ? -el.scrollWidth : el.scrollWidth, behavior: still() || !was ? 'auto' : 'smooth'}); if (was && list.length > was) tick(); }
function press(yes) { const b = $(yes ? '#ryes' : '#rno'); b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); stamp(); buzz(18); }

let heard = {};
function arrived(w) { if (heard.id === cur.id) { if (w.answered > heard.answered) say(t('newanswer')); else if (w.not_sure > heard.not_sure) say(t('notcounted')); else if (!w.waiting && $('#msg').textContent === t('asked')) say(); }
  heard = {id: cur.id, answered: w.answered, not_sure: w.not_sure}; }
// Below the main question the case has three groups. "Ask" is there only for the person who started the case.
let group = 'explore'; function pane(k) { group = k; for (const p of $$('[data-pane]')) p.classList.toggle('off', p.dataset.pane !== k); $$('#groups button').forEach(b => b.setAttribute('aria-pressed', b.dataset.group === k)); }
const askTab = $('[data-group=ask]'); askTab.parentNode.onclick = e => { const k = e.target.closest('button')?.dataset.group; if (!k || k === group) return; if (k === 'ask') $('#vol').open = true; else if (group === 'explore') $('#rep').open = false; tick(); pane(k); };
function people(w) { arrived(w); lounge?.sync({...cur, witnesses: w}); $('#roomb').hidden = !cur.demo || !owners[cur.id]; const mine = !!owners[cur.id]; $('#vol').hidden = !mine || cur.historical; if ($('#vol').hidden) { askTab.remove(); if (group === 'ask') pane('explore'); } else if (!askTab.isConnected) $('#groups').prepend(askTab);
  $('#asknow').hidden = !mine || cur.historical || !w.available; $('#readytext').textContent = w.available === 1 ? t('readyone') : t('readymany', {n: w.available});
  $('#voltext').textContent = w.available ? t('volpick') : w.recent ? t('allrecent') : t('nobody');
  $('#score').replaceChildren(...(w.asked ? [row(t('c_asked'), w.asked), row(t('c_ans'), w.answered), w.waiting ? row(t('c_wait'), w.waiting) : '', w.no_reply ? row(t('c_none'), w.no_reply) : '', w.not_sure ? row(t('c_unsure'), w.not_sure) : '', w.answered >= 10 ? row(t('c_ours'), w.ours) : '', w.answered >= 10 ? row(t('c_simple'), w.simple) : ''] : []));
  $('#scorenote').textContent = w.asked ? `${w.answered < 10 ? t('scorewait', {n: w.answered}) : t('scorehow')} ${t('silence')}` : ''; }
async function invite(c) { const near = LOCAL, u = `${location.origin}/v/${c.id}`; $('#qr').hidden = $('#copyv').hidden = $('#poster').hidden = near; $('#poster').href = '/poster/' + c.id;
  if (near) { $('#invitetext').replaceChildren(t('localqr') + ' ', Object.assign(document.createElement('a'), {href: LIVE_SITE, textContent: LIVE_SITE.replace('https://', '')})); return; }
  $('#invitetext').textContent = t(c.demo ? 'scan' : 'invitetext'); $('#copyv').onclick = () => copy(u);
  const {default: qrcode} = await import('qrcode-generator'), q = qrcode(0, 'M'); q.addData(u); q.make(); $('#qr').innerHTML = q.createSvgTag({cellSize: 4, margin: 0, scalable: true}); }
const copy = async u => { try { await navigator.clipboard.writeText(u); say(t('copied')); } catch { say(u); } };
async function beat() { clearTimeout(timer); if (!cur) return; const id = cur.id; if (!document.hidden && !busy && !live && !trial.open) try { const p = await api(`/api/cases/${id}/pulse`); if (cur?.id === id && !playing && !busy) { if (p.rev !== cur.rev || p.outcome !== (cur.outcome?.what ?? null) || p.visit !== (cur.visit?.what ?? null)) { const d = await api('/api/cases/' + id); if (cur?.id === id && !busy) { const n = cur.reports.length; await paint(d); for (const r of d.reports.slice(n)) press(r.smell); } } else if (JSON.stringify(p.witnesses) !== JSON.stringify(cur.witnesses)) { cur.witnesses = p.witnesses; people(p.witnesses); gates(); } } } catch {} if (cur?.id === id) timer = setTimeout(beat, lounge?.on ? 1500 : 3000); }
document.addEventListener('visibilitychange', () => document.hidden || beat());
const impact = i => { const f = v => num(areaOf(v), 0), u = areaUnit(); return i.before && i.after ? Math.round(i.before) === Math.round(i.after) ? t('thanks') : t(i.after < i.before ? 'narrowed' : 'widened', {a: f(i.before), b: f(i.after), u}) : !i.before && i.after ? t('firstlead') : t('thanks'); };
async function report(smell, kind, btn) { const p = await locate(btn), d = await api(`/api/cases/${cur.id}/reports`, {...p, smell, kind: kind || cur.target, device}); remember(d); press(smell); await paint(d); say(impact(d.impact)); }
const chips = (el, fn, skip) => $(el).replaceChildren(...Object.keys(KINDS).filter(k => k !== skip).map(k => { const b = document.createElement('button'); b.textContent = smellName(k); b.dataset.kind = k; b.onclick = () => fn(k, b); return b; }));
// Cases this device started or answered, so nobody has to keep the link. The list never leaves the device.
const mine = () => mem.get('mine', []), unlist = id => mem.set('mine', mine().filter(m => m.id !== id));
function remember(c) { mem.set('mine', [{id: c.id, kind: c.target, demo: c.demo, t: Date.now() / 1000}, ...mine().filter(m => m.id !== c.id)].slice(0, 12)); }
const upper = s => s.charAt(0).toLocaleUpperCase(prefs.lang) + s.slice(1);
const choice = (title, note, fn) => { const li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('b'); s.textContent = title; b.append(s, span(note)); b.onclick = () => fn(b); li.append(b); return li; };
function yours() { const l = [...mine().filter(m => !m.demo), ...mine().filter(m => m.demo)].slice(0, 3); $('#yours').hidden = !l.length;
  $('#yours ul').replaceChildren(...l.map(m => choice(upper(smellName(m.kind)), [new Date(m.t * 1000).toLocaleString(locale(), {dateStyle: 'medium', timeStyle: 'short'}), m.demo && t('simtag')].filter(Boolean).join(' · '), () => { location.hash = m.id; }))); }
// Follow my area: live cases near one place, looked up when the home page opens and once a minute while it stays open.
let watch = 0; async function followed(note) { clearTimeout(watch); const p = mem.get('follow'), on = !$('#start').hidden; $('#follow').textContent = t(p ? 'f_stop' : 'f_b'); $('#followed').hidden = !p; if (!p || !on) return;
  if (!document.hidden || note) try { const l = (await api('/api/near', {...p, kind: 'other'})).cases, seen = mem.get('seen', []); if ($('#start').hidden || !mem.get('follow')) return; $('#fnone').hidden = !!l.length;
    $('#followed ul').replaceChildren(...l.map(c => { const li = choice(upper(smellName(c.target)), t('nearrow', {d: dist(c.km), n: c.answers, t: clock(c.last)}), () => { mem.set('seen', [c.id, ...seen.filter(i => i !== c.id)].slice(0, 40)); location.hash = c.id; }); if (!seen.includes(c.id)) li.querySelector('b').append(Object.assign(document.createElement('em'), {textContent: t('f_new')})); return li; })); } catch (e) { console.warn(e); }
  watch = setTimeout(followed, 60000); }
act('#follow', async b => { if (mem.get('follow')) { mem.set('follow', null); return followed(); } const p = await locate(b), r = v => +(Math.round(v / .005) * .005).toFixed(3); mem.set('follow', {lat: r(p.lat), lon: r(p.lon)}); drawer(true); await followed(true); $('#followed').scrollIntoView({block: 'nearest'}); });
let kind = null, started = null, spot = null;
// ---- The report form ----
// Five steps: where, the smell, when and what else, a check, and any neighbours already searching; then a confirmation.
// Each step forward is an entry in the browser's history, so the browser's Back button and the one on screen do the same.
// The first smell picked names the search. Everything else travels in the report's note and never moves the map.
let smells = [], strength = '', since = 0, expo = '', pattern = '', conds = [], feels = [], est = null, estFor = '', digest = '', place = null, placedBy = '', mark = null, air = null, step = 0, form = 0, leftAt = 0, unwound = null, fromReport = null, sentAs = null;
const STRENGTH = {faint: 'Faint', clear: 'Clear', strong: 'Strong'}, STEP_TITLES = ['r_location', 'r_smelld', 'r_timing', 'r_check', 'r_nearby', 'r_submitted'];
// Chips are worded by what people actually notice. The names of cases stay as they were: fuel is searched as "other".
const ODOR = {'rotten egg': 'rf_sulfur', burning: 'rf_smoke', chemical: 'rf_chem', garbage: 'rf_trash', sewage: 'rf_sewage', fuel: 'rf_fuel', other: 'rf_other'}, odor = k => t(ODOR[k]);
// The choices that only go in the note: the label on screen, and the words saved.
const EXPO = {out: ['rf_outdoors', 'Outdoors'], open: ['rf_inopen', 'Indoors, windows open'], shut: ['rf_inshut', 'Indoors, windows closed']},
  PATTERN = {constant: ['rf_constant', 'constant'], waves: ['rf_waves', 'coming in waves'], brief: ['rf_brief', 'brief whiff']},
  COND = {calm: ['rf_calm', 'calm, trapped air'], breeze: ['rf_breeze', 'light breeze'], rain: ['rf_rain', 'after rain'], fog: ['rf_fog', 'fog or haze']},
  FEEL = {none: ['rf_none', 'none'], eyes: ['rf_eyes', 'eye or throat irritation'], head: ['rf_head', 'headache'], nausea: ['rf_nausea', 'nausea']};
// How far air moves in the time since the smell began. It is wind speed times time, and says nothing about the source.
const travel = () => since && air ? t(since >= 120 ? 'rf_travel2' : 'rf_travel', {m: since, d: dist(air.speed * since * .06)}) : '';
const sentence = s => /[.!?。！？]$/.test(s) ? s : s + '.';
const noteText = () => { const typed = $('#rnote').value.trim(), said = (table, list) => list.map(k => table[k][1]).join(', ');
  return [typed && sentence(typed), smells[0] === 'fuel' && 'Fuel or exhaust.', strength && `Strength: ${STRENGTH[strength]}.`, since >= 120 ? 'Began 2 hours or more before this report.' : since && `Began about ${since} min before this report.`,
    expo && `${EXPO[expo][1]}.`, pattern && `Pattern: ${PATTERN[pattern][1]}.`, conds.length && `Conditions: ${said(COND, conds)}.`, feels.length && `Effects: ${said(FEEL, feels)}.`,
    smells.length > 1 && `Also: ${smells.slice(1).map(k => KINDS[k] || 'fuel or exhaust').join(', ')}.`].filter(Boolean).join(' ').slice(0, 600); };
// What was chosen, as label and value. The review and the copied summary both read it.
function rows() { const list = (table, a) => a.map(k => t(table[k][0])).join(', ');
  return [['r_smell', smells.length ? upper(smells.map(odor).join(', ')) : ''], ['r_strength', strength && t(`r_${strength}`)], ['rf_pattern', pattern && t(PATTERN[pattern][0])], ['rf_started', t(`rf_${since || 'now'}`)],
    ['rf_expo', expo && t(EXPO[expo][0])], ['rf_cond', list(COND, conds)], ['rf_feel', list(FEEL, feels)], ['rf_landmark', $('#rnote').value.trim()]].filter(r => r[1]); }
// From a point to the likeliest spot of a search nearby, when its map already shows one.
function toPeak(p) { const k = est?.peak; if (!p || !k) return null; const n = (k[0] - p.lat) * 110.57, e = (k[1] - p.lon) * 111.32 * Math.cos(p.lat * Math.PI / 180); return {km: Math.hypot(n, e), deg: Math.round(Math.atan2(e, n) * 180 / Math.PI + 360) % 360}; }
const upwind = () => (air.towards + 180) % 360, apart = (a, b) => Math.min((a - b + 360) % 360, (b - a + 360) % 360);
// The strip under the title: an arrow the way the air is moving, a dashed line back upwind and a dot towards that spot.
function strip() { const p = toPeak(place), turn = (s, deg) => { const e = $(s); e.style.display = deg == null ? 'none' : ''; if (deg != null) e.setAttribute('transform', `rotate(${deg} 24 24)`); };
  turn('#rarrow', air?.towards); turn('#rline', air ? upwind() : null); turn('#rpeak', p && p.km >= .1 ? p.deg : null);
  $('#rwind').textContent = air ? speed(air.speed) : ''; $('#rupl').textContent = air ? t('rf_windline', {t: air.towards, u: upwind()}) : t('rf_nowind'); }
// What is about to be sent, one line each.
function summary() { const line = (k, v) => { const d = document.createElement('div'); if (k) d.append(Object.assign(document.createElement('dt'), {textContent: t(k)})); d.append(Object.assign(document.createElement('dd'), {textContent: v})); return d; }, far = travel();
  $('#rsum').replaceChildren(...[line('r_where', place ? `${place.lat.toFixed(3)}, ${place.lon.toFixed(3)}` : t('r_noplace')), ...rows().map(r => line(...r)), air && line('', t('tipwind', {s: speed(air.speed), d: air.towards})), far && line('', far)].filter(Boolean));
  $('#rtravel').textContent = far; hide('#rtravel', !far); forecast(); impactLine(); readout(); strip(); }
// How wide the search would be with this answer in it. Asked again only when the smell or the place changes. Before a
// smell is chosen it is asked as "other", which finds any search nearby.
function forecast() { const k = kind || 'other', key = place ? `${k} ${place.lat} ${place.lon}` : ''; if (key === estFor) return; estFor = key; est = null; if (!key) return;
  api('/api/preview', {lat: place.lat, lon: place.lon, kind: k}).then(r => { if (estFor === key) { est = r; impactLine(); readout(); strip(); } }, () => { if (estFor === key) estFor = ''; }); }
// The evidence card: the search radius, and how the likeliest spot lies against the reader's own upwind line.
function impactLine() { const box = $('#rimpact'), p = toPeak(place); box.hidden = !est && !air; if (box.hidden) return; $('b', box).textContent = t(est ? est.joining ? 'rf_join' : 'rf_new' : 'rf_card');
  $('#rradius').textContent = est ? t('rf_radius', {a: dist(est.before_km), b: dist(est.after_km)}) : '';
  $('#rcorr').textContent = !air ? '' : p && p.km >= .1 ? t('rf_angle', {a: apart(p.deg, upwind()), d: dist(p.km)}) : t('rf_upline', {u: upwind()}); }
// Coordinates, and where the likeliest spot nearby is from them. While a pin is being placed, they follow the pointer.
function readout(at) { const p = at || place, box = $('#rplace'); if (!p) return hide('#rplace'); const k = toPeak(p);
  $('b', box).textContent = `${p.lat.toFixed(3)}, ${p.lon.toFixed(3)}`;
  $('span', box).textContent = k ? t('rf_peak', {d: dist(k.km)}) + (k.km >= .1 ? ' · ' + t('rf_bearing', {b: k.deg}) : '') : est ? t('rf_nopeak') : ''; hide('#rplace', false); }
$('#stage').addEventListener('pointermove', e => { if (!tap || document.body.dataset.at !== 'begin' || e.pointerType === 'touch') return; const r = $('#stage').getBoundingClientRect(); readout(sheet.unproject(e.clientX - r.left, e.clientY - r.top)); }, {passive: true});
// A short account to paste elsewhere. The place is rounded to about 500 m, as others see it on the map.
const rough = v => (Math.round(v / .005) * .005).toFixed(3);
const account = id => ['WhiffTrace', ...rows().map(([k, v]) => `${t(k)}: ${v}`), place && `${t('r_where')}: ≈ ${rough(place.lat)}, ${rough(place.lon)}`, air && t('tipwind', {s: speed(air.speed), d: air.towards}), new Date().toLocaleString(locale()), `${location.origin}/#${id}`].filter(Boolean).join('\n');
// Anything changed after a search for neighbours means searching again.
function stale() { spot = null; summary(); }
function chosen() { for (const [id, v] of [['strength', [strength]], ['pattern', [pattern]], ['expo', [expo]], ['since', [String(since)]], ['cond', conds], ['feel', feels]]) $$(`#${id} button`).forEach(b => b.setAttribute('aria-pressed', v.includes(b.value))); }
function picked() { kind = smells.length ? smells[0] === 'fuel' ? 'other' : smells[0] : null; $$('#kinds button').forEach(b => { b.setAttribute('aria-pressed', smells.includes(b.dataset.kind)); b.toggleAttribute('data-main', smells.length > 1 && b.dataset.kind === smells[0]); }); stale(); }
const kindChips = () => { $('#kinds').replaceChildren(...Object.keys(ODOR).map(k => { const b = Object.assign(document.createElement('button'), {type: 'button', textContent: odor(k)}); b.dataset.kind = k;
  b.onclick = () => { smells = smells.includes(k) ? smells.filter(x => x !== k) : [...smells, k]; tick(); tell('#rnext2', ''); picked(); }; return b; })); picked(); };
// The step slides in from the side it lies on: from the right going on, from the left going back.
function showStep(n, way = 0) { step = n; $$('#begin .note').forEach(e => e.remove());
  const title = $('#rtitle'), key = n === 3 && sentAs ? 'r_sentview' : STEP_TITLES[n]; title.dataset.t = key; title.textContent = t(key);
  $('#rcount').textContent = n < 4 ? `${n + 1}/4` : ''; $$('#rprog i').forEach((e, i) => e.classList.toggle('on', i <= n));
  for (const s of $$('#begin .step')) s.hidden = +s.dataset.step !== n;
  // A report already sent can be looked at, never sent again.
  hide(['#go', '#nopen'], !!sentAs); hide('#rmore', !sentAs); $('#rmsg').textContent = sentAs?.msg() || '';
  const moved = [title, $(`#begin .step[data-step="${n}"]`)]; $$('#rtitle, #begin .step').forEach(e => e.classList.remove('fwd', 'bwd'));
  if (way) { void title.offsetWidth; moved.forEach(e => e.classList.add(way > 0 ? 'fwd' : 'bwd')); }
  summary(); $('#scroll').scrollTop = 0; }
// "depth" counts the form's entries in the history, so that Close can leave all of them at once.
const push = (n, how = 'pushState') => history[how]({report: form, step: n, depth: how === 'pushState' && history.state?.report === form ? history.state.depth + 1 : 1}, '');
// Never more than one step at a time, so the step shown and the number of history entries stay the same.
function onward(n) { if (step !== n - 1) return; push(n); showStep(n, 1); }
// A wait for a tap on the map is its own small step: Back gives it up first.
function cancelPick() { if (!tap) return false; dropTap(); drawer(true); return true; }
function back() { if (cancelPick()) return; if (history.state?.report === form) history.back(); else if (step) showStep(step - 1, -1); else welcome(); }
function leaveForm() { dropTap(); if (history.state?.report === form) history.go(-history.state.depth); else welcome(); }
// Once a report is sent, its steps leave the history, so Back goes home and never to a form already used.
function unwind() { const s = history.state; form = 0; if (!s?.report || s.depth < 2) return Promise.resolve(); return new Promise(done => { unwound = done; history.go(1 - s.depth); }); }
addEventListener('popstate', async e => { if (unwound) { const done = unwound; unwound = null; return done(); }
  const s = e.state, at = document.body.dataset.at;
  if (s?.report) { if (s.report !== form) return history.back();
    // The browser's Forward button may bring back a form that was left.
    const here = at === 'begin'; if (!here) await openForm(); else { dropTap(); cap(''); } showStep(s.step, here ? Math.sign(s.step - step) : 0); }
  else if (at === 'begin' || at === 'case' && fromReport && !location.hash) await welcome(); });
async function setPlace(p, from) { place = p; placedBy = from; air = null; $('#rpin').setAttribute('aria-pressed', from === 'pin'); $('#rgps').setAttribute('aria-pressed', from === 'gps');
  if (mark) sheet.unpin([mark]); mark = sheet.pin(p.lat, p.lon, 'report', {tip: t('yourplace')}); tell('#rnext1', ''); stale();
  // The wind at that place. Without it the report still goes through.
  const w = await api('/api/wind', {lat: p.lat, lon: p.lon}).catch(() => null); if (place !== p || !w || $('#begin').hidden) return; air = w; summary(); }
async function openForm() { await morph(() => show('begin')); mark = null; estFor = ''; est = null; kindChips(); chosen(); $('#rtime').textContent = clock(Date.now() / 1000);
  for (const [s, k] of [['#go', 'r_send'], ['#fresh', 'fresh']]) { $(s).classList.remove('sent'); $(s).textContent = t(k); }
  if (place) setPlace(place, placedBy); else { $$('#rpin, #rgps').forEach(b => b.setAttribute('aria-pressed', 'false')); summary(); }
  drawer(true); }
const reset = () => { kind = started = spot = place = air = sentAs = null; smells = []; strength = expo = pattern = ''; conds = []; feels = []; since = 0; $('#rnote').value = ''; };
// A form that was left keeps what was in it for ten minutes.
act('#new', async () => { if (!form || sentAs || Date.now() - leftAt > 600000) { reset(); form = Date.now(); } await openForm(); push(0); showStep(0); });
// The next reading starts from the same place.
async function another() { const p = place, by = placedBy; await unwind(); reset(); place = p; placedBy = by; form = Date.now(); push(0, 'replaceState'); await openForm(); showStep(0); }
$('#ragain').onclick = another; $('#rmore').onclick = another;
$('#rback').onclick = back;
$('#rclose').onclick = leaveForm;
$('#cback').onclick = () => welcome();
$('#rnext1').onclick = () => { if (!place) return tell('#rnext1', t('r_needplace')); cancelPick(); tick(); onward(1); };
$('#rnext2').onclick = () => { if (!kind) return tell('#rnext2', t('picksmell')); tick(); onward(2); };
$('#rnext3').onclick = () => { tick(); onward(3); };
$('#begin').addEventListener('click', e => { const b = e.target.closest('button[value]'); if (!b) return; const v = b.value, id = b.parentElement.id, one = x => x === v ? '' : v, many = a => a.includes(v) ? a.filter(x => x !== v) : [...a, v];
  if (id === 'strength') strength = one(strength); else if (id === 'pattern') pattern = one(pattern); else if (id === 'expo') expo = one(expo); else if (id === 'since') since = +v; else if (id === 'cond') conds = many(conds);
  // "None" stands alone.
  else if (id === 'feel') feels = many(feels).filter(x => (x === 'none') === (v === 'none')); else return;
  chosen(); tick(); stale(); });
const copySent = async () => { try { await navigator.clipboard.writeText(digest); say(t('rf_copied')); } catch { say(digest); } };
$('#ccopy').onclick = copySent; $('#rcopy').onclick = copySent;
$('#rnote').oninput = stale;
$('#rpin').onclick = () => { dropTap(); picking = false; tick(); cap(t('tapmap'), 0, 'tap'); drawer(false); tap = {no() {}, ok: p => { cap(''); setPlace(p, 'pin'); drawer(true); }}; };
act('#rgps', async b => { const p = await locate(b); await setPlace(p, 'gps'); drawer(true); });
// A tick on what was pressed, and then the confirmation.
async function sent(b) { b.classList.add('sent'); if (b.matches('.b')) b.textContent = t('r_sent'); buzz(18); if (!still()) await wait(550); }
// Sent: the steps before it leave the history. What stays is a read-only look at what went, and the confirmation.
async function confirmSent(b, d, msg, after) { await sent(b); if ($('#begin').hidden) { form = 0; return; } digest = account(d.id); await unwind(); form = Date.now(); sentAs = {d, msg, after}; push(3, 'replaceState'); push(5); showStep(5, 1); }
async function arrive(d) { fromReport = d.id; await unwind(); sentAs = null; await paint(d); }
act('#rsee', async () => { const s = sentAs; if (!s) return; await arrive(s.d); s.after(); });
act('#go', async btn => { if (sentAs) return; if (!kind) throw Error(t('picksmell')); if (!place) throw Error(t('r_needplace'));
  if (started?.kind !== kind) { const p = place, k = kind, f = form; tell(btn, t('starting'));
    // If the search fails, starting a case still works.
    const l = await api('/api/near', {...p, kind: k}).then(d => d.cases, () => []); if (kind !== k || form !== f || step !== 3 || $('#begin').hidden) throw cancelled(); spot = p;
    if (l.length) { tell(btn, ''); $('#near ul').replaceChildren(...l.map(c => choice(upper(smellName(c.target)), t('nearrow', {d: dist(c.km), n: c.answers, t: clock(c.last)}), b => joinCase(c, b)))); onward(4); return; } }
  await startCase(btn); });
act('#fresh', startCase);
async function joinCase(c, b) { if (busy || !spot) return; busy = true; try { const d = await api(`/api/cases/${c.id}/reports`, {...spot, smell: true, kind, note: noteText(), device}); remember(d); await confirmSent(b, d, () => impact(d.impact), () => { press(true); say(impact(d.impact)); }); }
  catch (e) { if (e.status !== 429 || e.raw?.code) tell(b, e.message); else { const d = await api('/api/cases/' + c.id); remember(d); digest = account(d.id); await arrive(d); say(e.message); } } finally { busy = false; } }
async function startCase(btn) {
  // If the case was made but the first answer failed, pressing again sends only the answer.
  if (started?.kind !== kind) { const p = spot; tell(btn, t('starting')); const c = await api('/api/cases', {title: 'Smell of ' + KINDS[kind], kind, ...p}); owners[c.id] = c.owner; mem.set('owners', owners); started = {id: c.id, kind, p}; }
  const s = started; tell(btn, t('starting')); let d; try { d = await api(`/api/cases/${s.id}/reports`, {...s.p, smell: true, kind: s.kind, note: noteText(), device}); }
  catch (x) { if (x.status !== 429) throw Error(t('noreport') + ' ' + x.message); d = await api('/api/cases/' + s.id); }
  started = null; tell(btn, ''); await confirmSent(btn, d, () => t('casestarted'), () => { press(true); $('#vol').open = true; pane('ask'); say(t('casestarted')); }); }
act('#ryes', b => report(true, undefined, b)); act('#rno', b => report(false, undefined, b));
act('#rdiff', async () => { chips('#rkinds', async k => { tell('#rkinds', ''); try { await report(true, k, '#rkinds'); $('#rkinds').hidden = true; } catch (e) { tell('#rkinds', e.cancel ? '' : e.message); } }, cur.target); $('#rkinds').hidden = !$('#rkinds').hidden; });
const seedOf = () => { const s = new URLSearchParams(location.search).get('seed'); return s && /^\d{1,6}$/.test(s) ? +s : null; };
async function openDemo(s) { const d = await api('/api/demo' + (s === null ? '' : '?seed=' + s), {}); owners[d.id] = d.owner; mem.set('owners', owners); await paint(d); }
act('#demo', () => openDemo(seedOf()));
async function askBest() { busy = true; try { const n = cur.reports.length, id = cur.id, d = await api(`/api/demo/${id}/ask`, {}); if (cur?.id !== id) return; for (const r of d.reports.slice(n)) { press(r.smell); if (!still()) await wait(260); if (cur?.id !== id) return; } await paint(d); } finally { busy = false; } }
act('#ask', askBest); act('#rbest', askBest);
async function reveal() { const id = cur.id, r = await api(`/api/demo/${id}/reveal`); if (cur?.id !== id) return; await morph(() => { named([r.lat, r.lon], t('hidden'), 'source'); if (cur.best) sheet.link(sheet.main, cur.best, [r.lat, r.lon], 'gap'); $('#head').textContent = t('offby', {d: dist(r.error_km)}); $('#detail').textContent = t(cur.best ? 'revealed' : 'revealed0'); }); stamp(); if (lounge?.on) say(t('offby', {d: dist(r.error_km)})); return r; }
act('#reveal', reveal); act('#rrev', reveal);
const askPeople = n => api(`/api/cases/${cur.id}/ask`, {n}, ownerHead());
async function askOne() { const r = await askPeople(1); cur.witnesses = r.witnesses; people(r.witnesses); say(t('asked')); } act('#blind', askOne); act('#now', askOne);
act('#predict', async () => { await paint(await api(`/api/cases/${cur.id}/predict`, {})); $('#pre').open = true; stamp(); say(t('sealed')); }); 
// Phones get their own share sheet. Everywhere else, and if that fails, the link is copied.
async function share(url, text, done) { if (navigator.share && matchMedia('(pointer:coarse)').matches) try { await navigator.share({title: 'WhiffTrace', text, url}); return; } catch (e) { if (e.name === 'AbortError') return; } await copy(url); if (done && $('#msg').textContent === t('copied')) say(done); }
act('#share', () => share(location.origin + '/#' + cur.id, cur.demo ? '' : t('shared')));

// ---- What happened next, and taking answers back ----
function after(c) { const o = c.outcome, own = !!owners[c.id]; $('#after').hidden = c.demo || !own && !o; $('#aftert').textContent = o ? t(`o_${o.what}`) + ' · ' + new Date(o.t * 1000).toLocaleDateString(locale(), {dateStyle: 'medium'}) : t('afternone'); $('#aftern').hidden = !o; $('#afterpick').hidden = !own;
  $('#fates2').replaceChildren(...['sent', 'found', 'nothing', 'stopped'].map(k => { const b = document.createElement('button'); b.textContent = t(`o_${k}`); b.setAttribute('aria-pressed', o?.what === k); b.onclick = async () => { try { await paint(await api(`/api/cases/${c.id}/outcome`, {what: k}, ownerHead())); stamp(); } catch (e) { tell('#fates2', e.message); } }; return b; })); }
// The inspector page belongs to the authority. Only the person who started the case gets the link to pass on.
const keys = {}, inspectUrl = id => `${location.origin}/inspect/${id}#${keys[id]}`;
async function inspector(c) { const own = !!owners[c.id]; if (own && !keys[c.id]) { keys[c.id] = ''; try { keys[c.id] = (await api(`/api/cases/${c.id}/inspector`, {}, ownerHead())).key; if (cur?.id === c.id) letter(cur); } catch { delete keys[c.id]; } }
  if (cur?.id !== c.id) return; $('#inspector').hidden = !keys[c.id]; if (keys[c.id]) $('#iopen').href = inspectUrl(c.id); }
act('#icopy', () => copy(inspectUrl(cur.id)));
// A plain message for whoever looks after the air there. The person reads it, picks the address and sends it themselves.
function letter(c) { const used = c.reports.filter(r => r.used), y = used.filter(r => r.smell).length, when = s => new Date(s * 1000).toLocaleString(locale(), {dateStyle: 'medium', timeStyle: 'short'}); $('#letter').hidden = !y; if (!y) return;
  const at = used.map(r => r.t), text = [c.demo && t('vdemo'), t('lt1', {k: smellName(c.target), a: when(Math.min(...at)), b: when(Math.max(...at)), y, n: used.length - y}), c.best ? t('lt2', {a: area(c.area_km2), p: c.best.map(v => v.toFixed(3)).join(', ')}) : t('lt3'), t('lt4', {u: new URL(apiUrl(`/case/${c.id}/evidence`), location.href).href}), keys[c.id] && t('lt5', {u: inspectUrl(c.id)})].filter(Boolean).join('\n\n');
  // New answers update the text, but never overwrite what the person has typed.
  const b = $('#lettertext'), key = c.id + prefs.lang; if (b.dataset.key !== key || b.value === b.dataset.made) b.value = text; b.dataset.key = key; b.dataset.made = text; mailTo(); }
const mailTo = () => { $('#lettermail').href = `mailto:?subject=${encodeURIComponent(t('lt0'))}&body=${encodeURIComponent($('#lettertext').value.replace(/\n/g, '\r\n'))}`; };
$('#lettertext').oninput = mailTo; act('#lettercopy', async b => { try { await navigator.clipboard.writeText($('#lettertext').value); tell(b, t('copied2')); } catch { $('#lettertext').select(); } });
act('#takeback', async b => { if (!twice(b)) return; const r = await api(`/api/cases/${cur.id}/withdraw`, {device}); await paint(r.case); tell(b, r.withdrawn ? t('takenback', {n: r.withdrawn}) : t('nothingback')); });
act('#delcase', async b => { if (!twice(b)) return; const id = cur.id; await api(`/api/cases/${id}/delete`, {device}, ownerHead()); unlist(id); delete owners[id]; mem.set('owners', owners); await welcome(t('deleted')); });
$('#priv').onclick = () => morph(() => { show('privacy'); sheet.fit(TOWN); });

// ---- Wind the clock back. 18 is now; each step is ten minutes earlier. ----
let auto = 0, settle = 0;
function setBack(v) { $('#back').value = v; const m = Math.round((18 - v) * 10); $('#backt').textContent = m ? t('ago', {n: m}) : ''; sheet.back(18 - v); }
$('#back').oninput = e => { stopTrace(); const v = +e.target.value, was = $('#back').dataset.v ?? 18; sheet.hold(true); sheet.rate(v < was ? -3.2 : 3.2); $('#back').dataset.v = v; setBack(v); clearTimeout(settle); settle = setTimeout(rest, 160); };
function rest() { sheet.hold(false); sheet.rate(+$('#back').value >= 18 ? 1 : 0); }
function stopTrace() { cancelAnimationFrame(auto); auto = 0; clearTimeout(settle); sheet.main.area.g.classList.remove('wait'); }
// Runs time backwards by itself: the ink wind reverses, and each "yes" is drawn back towards where the air came from.
function trace(from, paths, step, end) { stopTrace(); sheet.setTrails(from, paths); sheet.main.area.g.classList.add('wait'); const t0 = performance.now(), ms = still() ? 1 : 4200; sheet.rate(-3.2); paper();
  return new Promise(ok => { const run = n => { const k = Math.min(1, (n - t0) / ms); step(Math.max(0, k) * 18); if (k < 1) auto = requestAnimationFrame(run); else { auto = 0; sheet.rate(1); sheet.main.area.g.classList.remove('wait'); sheet.back(18, true); cap(end, 9000); ok(); } }; auto = requestAnimationFrame(run); }); }
const rewind = () => { drawer(false); cap(t('tracing')); return trace(cur.reports.filter(r => r.smell && r.used), cur.paths, k => setBack(18 - k), t('overlap')).then(() => { $('#back').value = $('#back').dataset.v = 18; $('#backt').textContent = ''; }); };
act('#trace', async () => { rewind(); });

// ---- Why here? ----
// Every answer is taken out in turn on the server. What comes back says only which way each one points, and how much.
let spot8 = null; // The place that was asked about. Null means the best guess.
const kmTo = (a, b) => Math.hypot((a.lat - b.lat) * 110.57, (a.lon - b.lon) * 111.32 * Math.cos(a.lat * Math.PI / 180));
async function explain(at, quiet) { const c = cur, w = await api(`/api/cases/${c.id}/why` + (at ? `?lat=${at.lat}&lon=${at.lon}` : '')); if (cur !== c || $('#case').hidden || w.pulls.length !== c.reports.length) return; spot8 = at;
  const all = c.reports.map((r, i) => ({r, pull: w.pulls[i], km: kmTo(w, r)})).filter(a => a.pull), side = (s, k) => { const l = all.filter(a => a.pull * s > 0).sort((a, b) => Math.abs(b.pull) - Math.abs(a.pull) || a.km - b.km); if (!l.length) return []; const h = document.createElement('h3'), ul = Object.assign(document.createElement('ul'), {className: 'rows'}); h.textContent = `${t(k)} (${num(l.length)})`; ul.append(...l.slice(0, 5).map(a => { const e = row(`${t(a.r.smell ? 's_yes' : 's_no')}, ${clock(a.r.t)} · ${dist(a.km)}`, t(Math.abs(a.pull) > 1 ? 'w_strong' : 'w_some')); e.className = a.r.smell ? 'y' : 'n'; e.onpointerenter = () => light(a.r); e.onpointerleave = () => light(null); return e; })); return [h, ul]; };
  const few = c.reports.filter((r, i) => w.pulls[i] === 0).length, p = Object.assign(document.createElement('p'), {textContent: all.length ? few ? t('w_rest', {n: few}) : '' : t('w_none')});
  $('#wshare').textContent = t('w_share', {p: w.share < .01 ? '<' + pct(.01) : pct(w.share)}); $('#wlist').replaceChildren(...side(1, 'w_for'), ...side(-1, 'w_away'), p);
  sheet.clearMarks(); sheet.ring(sheet.main, w.lat, w.lon, 1, 'circle'); for (const a of all) sheet.link(sheet.main, [w.lat, w.lon], [a.r.lat, a.r.lon], `${a.pull > 0 ? 'for' : 'away'} p${Math.abs(a.pull)}`); if (!quiet) tick(); }
async function askWhy(at) { trial.close(); pane('explore'); $('#why').dataset.busy = 1; $('#why').open = true; try { await explain(at); $('#why').scrollIntoView({block: 'start', behavior: still() ? 'auto' : 'smooth'}); } catch (e) { $('#why').open = false; throw e; } finally { delete $('#why').dataset.busy; } }
$('#why').addEventListener('toggle', () => { if (!cur || $('#why').dataset.busy) return; if (!$('#why').open) { spot8 = null; if (trial.open) sheet.clearMarks(); else draw(cur); } else { trial.close(); explain(null).catch(e => tell('#wshare', e.message)); } });
act('#whyb', () => askWhy(null));
// Tapping the coloured area asks about that spot. While the answer is open, any place can be compared.
const canWhy = at => cur?.best && !$('#case').hidden && !lounge?.on && ($('#why').open || cur.cells.some(c => kmTo({lat: c[0], lon: c[1]}, at) < .4));

// ---- My street ----
let myPlace = null, home1 = null; function house(p) { myPlace = p; if (home1) sheet.unpin([home1]); home1 = sheet.pin(p.lat, p.lon, 'home', {tip: t('yourplace')}); }
async function street(p, quiet) { try { const d = await api(`/api/cases/${cur.id}/street`, p), h = d.hours, m = h.reduce((a, b) => b.chance > a.chance ? b : a); house(p); $('#str').open = true; $('#hours').hidden = false;
  $('#hours').replaceChildren(...h.map(x => { const e = document.createElement('div'), i = document.createElement('i'); i.style.height = Math.max(3, x.chance * 74) + 'px'; e.append(pct(x.chance), i, x.t === h[0].t ? t('now') : clock(x.t).replace(/\s?[ap]\.?m\.?/i, '')); return e; }));
  $('#strtext').textContent = m.chance < .1 ? t('st_no') : t(m.chance < .4 ? 'st_maybe' : 'st_likely') + ' ' + t(m.t === h[0].t ? 'st_now' : 'st_at', {p: pct(m.chance), t: clock(m.t)}); } catch (e) { if (!quiet) throw e; } }
act('#pick', async () => { dropTap(); picking = true; drawer(false); cap(t('tapstreet'), 0, 'pick'); }); act('#here', async b => { const p = await locate(b); if (!cur.demo) mem.set('place', p); await street(p); });
async function mapClick(at) { sheet.point(null); if (gauge.on && !tap && !picking) { const q = sheet.project(at.lat, at.lon); return gaugeAt(q.x, q.y); } const p = {lat: +at.lat.toFixed(3), lon: +(((at.lon + 540) % 360) - 180).toFixed(3)};
  if (tap) { if (sheet.cam.z < 11) { sheet.look(at.lat, at.lon, Math.min(13, sheet.cam.z + 5)); cap(t('zoomin'), 0, 'tap'); return; } const w = tap; tap = null; return w.ok(p); }
  if (!picking && canWhy(p)) return askWhy(p).catch(x => cap(x.message, 5000));
  if (!picking || !cur) return; picking = false; cap(''); say(); if (!cur.demo) mem.set('place', p); try { await street(p); drawer(true); } catch (x) { tell('#pick', x.message); } }

// ---- Replay ----
let film = null, playing = null; function stopReplay() { clearInterval(playing); playing = null; $('#runrep').textContent = t('playb'); }
async function loadFilm() { if (film?.id === cur.id && film.n === cur.reports.length) return; const id = cur.id, n = cur.reports.length, d = await api(`/api/cases/${id}/replay`); film = {id, n, f: d.frames}; $('#slide').max = film.f.length - 1; $('#slide').value = film.f.length - 1; graph(film.f.length - 1); }
function graph(k) { const f = film.f, m = Math.log(620), x = i => f.length < 2 ? 350 : 10 + i * 340 / (f.length - 1), y = a => 66 - Math.log(Math.max(1, a)) / m * 58, s = f.map((q, i) => `${x(i)},${y(q.area_km2)}`).join(' ');
  $('#graph').innerHTML = `<polyline points="${s}" class="gl"/><line x1="${x(k)}" x2="${x(k)}" y1="2" y2="72" class="gc"/>`; const q = f[k]; $('#slidetext').textContent = t(q.status === 'not_enough_evidence' ? 'rep_none' : 'rep_area', {n: q.n, a: area(q.area_km2)}); }
function frame(k) { const f = film.f[k]; $('#slide').value = k; graph(k); counter(f.status === 'not_enough_evidence' ? null : f.area_km2); sheet.draw(sheet.main, f.cells); const used = cur.reports.filter(r => r.used), old = k ? film.f[k - 1].n : 0; fresh = new Set(used.slice(old, f.n)); answers(used.slice(0, f.n)); }
$('#rep').addEventListener('toggle', () => { if ($('#rep').open) loadFilm().catch(e => tell('#runrep', e.message)); else if (cur && film?.id === cur.id) { stopReplay(); draw(cur); } });
$('#slide').oninput = e => { stopReplay(); if (!film) return; const v = +e.target.value; sheet.hold(true); sheet.rate(v < (film.at ?? film.f.length - 1) ? -3.2 : 3.2); film.at = v; frame(v); clearTimeout(settle); settle = setTimeout(() => { sheet.hold(false); sheet.rate(1); }, 420); };
act('#runrep', async () => { if (playing) return stopReplay(); await loadFilm(); let k = 0; frame(0); playing = setInterval(() => { if (++k >= film.f.length) { stopReplay(); return; } frame(k); }, 1300); $('#runrep').textContent = t('stop'); });

// ---- Tracing paper: "if yes" on one side of the edge, "if no" on the other ----
let at = 50, mid = 50, fork = null, side = '';
// Frames both possible areas and starts the edge. On a wide screen it starts over the middle of the current area,
// 62% of the way across (38% in Arabic, where the clipboard is on the right).
function lay(f, centre, extra = []) { const points = [...f.yes.cells, ...f.no.cells, ...extra];
  if (innerWidth <= 800) { sheet.fit(frameOf(points), false, 56); return edge(centre); }
  const cells = f.before.cells, sum = cells.reduce((a, c) => a + c[2], 0), lon = cells.reduce((a, c) => a + c[1] * c[2], 0) / sum;
  // A narrow window has too little room on one side of that, so there the edge starts in the middle of the free map.
  const want = prefs.lang === 'ar' ? 38 : 62, tight = (prefs.lang === 'ar' ? want : 100 - want) > 0 && Math.abs(want / 100 * sheet.cam.w - (prefs.lang === 'ar' ? sheet.cam.w : 0)) - board.offsetWidth - 60 < 260, x = tight ? middle() : want;
  const [[s, w], [n, e]] = frameOf(points), half = Math.max(lon - w, e - lon);
  sheet.fit([[s, lon - half], [n, lon + half]], false, 56, () => { const side = board.offsetWidth + 60, mid = x / 100 * sheet.cam.w, room = Math.min(prefs.lang === 'ar' ? mid - 60 : mid - side, prefs.lang === 'ar' ? sheet.cam.w - side - mid : sheet.cam.w - 60 - mid); return {left: mid - room, right: sheet.cam.w - mid - room}; });
  mid = x; $('#split').style.setProperty('--mid', x + '%'); slide(x); }
// Starts the edge right through the current best guess, so both possible areas show at once.
function edge([lat, lon]) { const m = middle(), side = innerWidth > 800 ? 100 - Math.abs(2 * m - 100) : 100, lo = m - side * .32, hi = m + side * .32, x = Math.max(lo, Math.min(hi, sheet.project(lat, lon).x / sheet.cam.w * 100)); mid = x; $('#split').style.setProperty('--mid', x + '%'); slide(x); }
// The map, the cards, the label and the area counter all follow the edge: whichever answer it uncovers more of is the one shown.
function choose() { if (!fork) return; const k = Math.abs(at - mid) < 1 ? side || (fork.p_yes >= .5 ? 'yes' : 'no') : at > mid ? 'yes' : 'no'; if (k === side) return; side = k;
  $$('#fates button').forEach(b => b.setAttribute('aria-pressed', b.dataset.side === k)); roll('#fkm', fork[k].area_km2, 420); if (asked && !more.shown) sheet.tag(asked, says(k)); sheet.fork(k); }
$$('#fates button').forEach(b => b.onclick = () => { if (!fork) return; drawer(false); $('#scroll').scrollTop = 0; tick(); turn(b.dataset.side === 'yes'); });
const says = k => k === 'yes' ? t('ifyes') : t('ifno');
let asked = null; // Once the reply is known, the label would only cover the source. The tabs and cards already say it.
function ask(pin) { asked = pin; if (fork && side && !more.shown) sheet.tag(pin, says(side)); }
// A label with no room on its side of the edge is hidden. The cards below say the same.
function tabs() { const m = mid / 100 * sheet.cam.w, r = board.getBoundingClientRect(), wide = innerWidth > 800, ar = prefs.lang === 'ar', y = $('#side-yes .tab'), n = $('#side-no .tab'); y.classList.toggle('noroom', m - 26 - y.offsetWidth < (wide && !ar ? r.right : 4)); n.classList.toggle('noroom', m + 26 + n.offsetWidth > (wide && ar ? r.left : sheet.cam.w - 4)); }
function slide(p, ease) { at = Math.max(0, Math.min(100, p)); choose(); tabs(); const s = $('#split'), h = $('#handle'); s.classList.toggle('ease', !!ease); h.classList.toggle('ease', !!ease); $('#side-yes').style.clipPath = `inset(0 ${100 - at}% 0 0)`; $('#side-no').style.clipPath = `inset(0 0 0 ${at}%)`; h.style.transform = `translateX(${at / 100 * sheet.cam.w}px)`; h.setAttribute('aria-valuenow', Math.round(at)); h.setAttribute('aria-valuetext', `${t('ifyes')} ${Math.round(at)}%, ${t('ifno')} ${Math.round(100 - at)}%`); }
function split(f, before, centre, tone) { $('#split').hidden = $('#handle').hidden = !f; $('#overlay').classList.toggle('off', !!f); document.body.classList.toggle('splitting', !!f); fork = null; side = ''; asked = null; sheet.tag(null); if (!f) { $('#fkm').at = 0; sheet.fork(null); sheet.draw(sheet.yes, []); sheet.draw(sheet.no, []); return; }
  for (const k of ['yes', 'no']) { const l = sheet[k]; l.under.replaceChildren(); sheet.draw(l, f[k].cells, {ghost: f.before.cells, circle: centre}); sheet.ring(l, centre[0], centre[1], 2, 'circle'); if (f[k].moved_km > .1) sheet.link(l, centre, f[k].best, 'gap'); $(k === 'yes' ? '#ky' : '#kn').textContent = area(f[k].area_km2); }
  tabs();
  fork = f; choose(); sheet.sync(); }
{ const h = $('#handle'); let grab = null; h.addEventListener('pointerdown', e => { e.preventDefault(); h.setPointerCapture(e.pointerId); grab = e.clientX - at / 100 * sheet.cam.w; sheet.hold(true); h.focus({preventScroll: true}); });
  h.addEventListener('pointermove', e => { if (grab !== null) slide((e.clientX - grab) / sheet.cam.w * 100); }); for (const n of ['pointerup', 'pointercancel']) h.addEventListener(n, () => { if (grab !== null) { grab = null; sheet.hold(false); paper(); } });
  h.addEventListener('keydown', e => { const d = {ArrowLeft: -4, ArrowRight: 4, Home: -100, End: 100}[e.key]; if (d) { e.preventDefault(); slide(at + d); } }); addEventListener('resize', () => slide(at)); }
// The middle of the free part of the map, so the edge starts beside the clipboard and not under it.
const middle = () => innerWidth > 800 ? (board.getBoundingClientRect()[prefs.lang === 'ar' ? 'left' : 'right'] + (prefs.lang === 'ar' ? 0 : sheet.cam.w)) / 2 / sheet.cam.w * 100 : 50;

// Moves the edge aside so the reply that came true fills the free part of the map, with the handle still in reach.
const turn = yes => { const px = 30 / sheet.cam.w * 100, m = middle(), left = innerWidth > 800 && prefs.lang !== 'ar' ? 2 * m - 100 : 0, right = innerWidth > 800 && prefs.lang === 'ar' ? 2 * m : 100; slide(yes ? right - px : left + px, true); };

// ---- One more person: two possible futures ----
const H = p => p <= 0 || p >= 1 ? 0 : -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p)), info = f => H(f.before.support) - f.p_yes * H(f.yes.support) - (1 - f.p_yes) * H(f.no.support);
const FAIL = 38, GOOD = [36, 18, 7, 4, 35, 21, 38]; let more = {seed: 36, data: null, who: 'you', shown: false}, live = null;
function panel(f) { $('#fut').hidden = false; for (const [k, s] of [['yes', 'y'], ['no', 'n']]) { $('#a' + s).textContent = area(f[k].area_km2); $('#b' + s).textContent = pct(f[k].support); $('#v' + s).textContent = dist(f[k].moved_km); }
  $('#say2').textContent = t('expect', {p: pct(f.p_yes), a: area(f.before.area_km2), b: pct(f.before.support)}); $$('#who button').forEach(b => b.setAttribute('aria-pressed', b.dataset.who === more.who)); }
const knownPts = d => d.known.map(p => ({smell: p.smell, lat: d.people[p.i][0], lon: d.people[p.i][1], t: 0}));
function drawMore() { const d = more.data, f = d[more.who], known = new Map(d.known.map(p => [p.i, p.smell])); sheet.clearPins(); sheet.clearMarks(); sheet.origin(40.4, -79.92); setWind(d.wind); sheet.setTrails([], {}); sheet.back(0);
  if (f) split({...f, before: d.start.before}, 0, d.start.centre); else { split(null); sheet.draw(sheet.main, d.start.before.cells); sheet.ring(sheet.main, ...d.start.centre, 2, 'circle'); }
  d.people.forEach((p, i) => { if (f && f.i === i) { ask(more.shown ? answer(p, d.answers[more.who], {size: 'big'}) : probe(p, '?', {name: t('beingasked')})); return; } if (known.has(i)) answer(p, known.get(i)); else person(p, more.shown || busy ? {} : {tip: t('tapask'), click: () => pickMore(i)}); });
  if (more.shown) named(d.source, t('hidden'), 'source'); if (f) panel(f); }
async function loadMore(seed) { await morph(() => { show('more'); sheet.fit(TOWN); for (const s of ['#fut', '#rev', '#out', '#mback']) $(s).hidden = true; for (const s of ['#mt', '#mnote', '#mnew', '#mfail', '#who', '#mtrace']) $(s).hidden = false; $('#mnote').textContent = t('mnote'); $('#mh').textContent = t('mh'); });
  live = null; more = {seed, data: null, who: 'you', shown: false}; say(t('setting')); const d = await api('/api/one-more', {seed}); if (more.seed !== seed || $('#more').hidden) return; more.data = d; say(); drawMore(); }
async function pickMore(i) { if (busy) return; busy = true; cap(''); say(t('working')); try { const seed = more.seed, d = await api('/api/one-more', {seed, pick: i}); if ($('#more').hidden || more.seed !== seed) return; more.data = d; more.who = 'you'; say(); lay({...d.you, before: d.start.before}, d.start.centre, [d.people[d.you.i]]);
    await morph(() => { $('#mt').hidden = true; $('#rev').hidden = false; $('#mh').textContent = t('mh2'); busy = false; drawMore(); }); paper(); const r = info(d.you) / Math.max(info(d.app), 1e-6);
    $('#say2').textContent = (d.you.i === d.app.i ? t('samepick') : r >= 1.05 ? t('better') : r >= .95 ? t('aswell') : t('partwell', {p: pct(Math.max(0, r))})) + ' ' + $('#say2').textContent; } catch (e) { say(e.message); } finally { busy = false; } }
$$('#who button').forEach(b => b.onclick = () => { more.who = b.dataset.who; drawMore(); if (more.shown) turn(more.data.answers[more.who]); });
act('#rev', async () => { const d = await api('/api/one-more', {seed: more.seed, pick: more.data.you.i, reveal: true}); more.data = d; more.shown = true; const a = d.answers.app, f = d.app, up = (a ? f.yes : f.no).support > f.before.support, right = d.lead_error_km <= 2, o = $('#out'), h = document.createElement('h3'), p = document.createElement('p');
  h.textContent = t('leadoff', {d: dist(d.lead_error_km)}); p.textContent = [t(d.answers.you ? 'yousaid_y' : 'yousaid_n'), t(a ? 'appsaid_y' : 'appsaid_n'), t(up === right ? 'rightway' : up ? 'mis_wrong' : 'mis_good')].join(' ');
  await morph(() => { $('#rev').hidden = true; o.hidden = false; o.replaceChildren(h, p); drawMore(); }); turn(d.answers[more.who]); stamp(); });
act('#more1', () => loadMore(36)); act('#mnew', () => loadMore(GOOD[(GOOD.indexOf(more.seed) + 1) % GOOD.length])); act('#mfail', () => loadMore(FAIL));
act('#mtrace', async () => { const d = more.data; if (d) { split(null); drawer(false); sheet.draw(sheet.main, d.start.before.cells); cap(t('tracing')); trace(knownPts(d).filter(r => r.smell), {0: d.path}, k => sheet.back(k), t('overlap')).then(() => setTimeout(() => more.data === d && !$('#more').hidden && !auto && d[more.who] && drawMore(), 2500)); } });
const backToCase = () => { const c = live?.c; live = null; return c && morph(() => { show('case'); cur = null; draw(c); }); };
async function liveFuture(c, n, wanted) { if (busy) return; busy = true; say(t('working')); try { const f = await api(`/api/cases/${c.id}/futures?lat=${n.lat}&lon=${n.lon}`); if (cur?.id !== c.id || wanted && !wanted()) return say(); clearTimeout(timer); lay(f, f.centre);
    await morph(() => { const {lat, lon} = c; show('more'); sheet.origin(lat, lon); live = {c, n}; more = {who: 'you', shown: false}; status(); $('#mh').textContent = t('mh3'); for (const s of ['#mt', '#rev', '#out', '#mnew', '#mfail', '#who', '#mtrace']) $(s).hidden = true; $('#mback').hidden = false; $('#mnote').textContent = t('possible'); setWind(c.wind);
      split(f, 0, f.centre); for (const r of c.reports) if (r.used) answer([r.lat, r.lon], r.smell); ask(probe(f.spot, '?', {name: t('beingasked')})); panel(f); }); paper(); $('#mback').onclick = backToCase; } catch (e) { say(e.message); } finally { busy = false; } }
act('#whatif', async () => { if (cur.next[0]) await liveFuture(cur, cur.next[0]); });

// ---- The guide and the live room ----
async function openRoom(own) { try { if (!own) await openDemo(seedOf()); const c = cur; lounge ||= (await import('./room.js')).createRoom({cur: () => cur, near: LOCAL, drawer, refit: () => $('#fitme').click(), askPeople, people}); if (cur === c) await lounge.enter(c); } catch (e) { say(e.message); } }
act('#roomb', () => openRoom(true)); act('#rask', () => lounge.ask());
act('#guide', async () => { coach ||= (await import('./guide.js')).createGuide({cur: () => cur, open: () => openDemo(135), trace: rewind, ask: askBest, wait, dist, drawer, say, reveal, back: backToCase, future: c => liveFuture(c, c.next[0]), room: () => openRoom(false), real: () => $('#new').click()}); coach.start(); });

// ---- Six questions ----
let game = {seed: 0, picks: []}; async function play(seed) { if (seed !== undefined) { await morph(() => { show('game'); sheet.fit(TOWN); $('#gs').replaceChildren(); $('#gh').textContent = t('gh'); $('#again').className = 'quiet'; hide(['#same', '#dare']); }); game = {seed, picks: []}; }
  const g = await api('/api/challenge', game); if ($('#game').hidden) return; sheet.clearPins(); sheet.clearMarks(); sheet.origin(40.4, -79.92); setWind(g.wind); const seen = new Map([...g.start, ...g.picks].map(p => [p.i, p.smell])), mine = new Set(g.picks.map(p => p.i)), done = !!g.you; $('#gt').hidden = done;
  g.people.forEach((p, i) => { if (seen.has(i)) return answer(p, seen.get(i), mine.has(i) ? {size: 'big'} : {}); person(p, done ? {} : {tip: t('tapask'), click: async () => { if (busy) return; busy = true; say(); game.picks.push(i); try { await play(); tick(); buzz(10); } catch (e) { game.picks.pop(); say(e.message); } busy = false; }}); });
  // While a game is on, the next step is to tap a person. The buttons that end it stay small or away until then.
  $('#again').className = done ? 'b main' : 'quiet'; hide(['#same', '#dare'], !done);
  if (!done) { $('#gh').textContent = t('gh'); $('#gs').replaceChildren(Object.assign(document.createElement('p'), {className: 'km', innerHTML: `<b>${g.left}</b><span></span>`})); $('#gs span').textContent = t(g.left === 1 ? 'q1' : 'qn'); return; }
  const y = g.you.error_km, a = g.app.error_km; $('#gh').textContent = t(a < y ? 'g_app' : a > y ? 'g_you' : 'g_tie'); const ul = Object.assign(document.createElement('ul'), {className: 'rows'}); ul.append(row(t('you'), t('off', {d: dist(y)})), row(t('app'), t('off', {d: dist(a)}))); $('#gs').replaceChildren(ul);
  g.app.picks.forEach((p, n) => probe(g.people[p.i], n + 1, {tip: t('appq', {n: n + 1})})); named(g.you.guess, t('yourguess'), 'guess you'); named(g.app.guess, t('appguess'), 'guess'); named(g.source, t('hidden'), 'source'); sheet.link(sheet.main, g.you.guess, g.source, 'gap'); sheet.link(sheet.main, g.app.guess, g.source, 'gap'); }
const dice = () => Math.floor(Math.random() * 1e6); act('#play', () => play(seedOf() ?? dice())); act('#again', () => play(dice())); act('#same', () => play(game.seed)); act('#dare', () => share(location.origin + '/?play=' + game.seed, t('gh'), t('dared')));
const dared = () => { const s = new URLSearchParams(location.search).get('play'); return s && /^\d{1,6}$/.test(s) ? +s : null; };
// Two views of the same reports: the blind test, and when and with which wind they came in.
let realTab = 'test'; $('#rtabs').onclick = e => { const k = e.target.closest('button')?.dataset.real; if (k && k !== realTab) { realTab = k; tick(); real().catch(x => say(x.message)); } };
async function cityMap() { city ||= await (await import('./city.js')).createCity(w => { sheet.origin(40.4, -79.92); sheet.draw(sheet.main, w.cells, {step: 1}); setWind({speed: w.speed, towards: (w.from + 180) % 360}); }); if (realTab !== 'city' || $('#real').hidden) return; city(); }
async function real() { $$('#rtabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.real === realTab)); if (realTab === 'city') { await morph(() => { show('real'); hide('#rtest'); hide('#city', false); sheet.fit([[40.25, -80.1], [40.52, -79.78]]); }); return cityMap(); } const d = await (await fetch(new URL('../pittsburgh.json', import.meta.url))).json(); await morph(() => { show('real'); hide('#city'); hide('#rtest', false); sheet.origin(40.4, -79.9); sheet.fit([[40.27, -80.02], [40.46, -79.8]]); sheet.draw(sheet.main, d.cells, {step: 1}); for (const [n, p] of Object.entries(d.plants)) named(p, n, 'site'); named(d.best, t('bestmatch'), 'guess'); $('#realnum').innerHTML = `<b>${dist(d.error_km).split(' ')[0]}</b><span>${miles() ? 'mi' : 'km'}</span>`; $('#realtext').textContent = t('realtext', {n: num(d.reports)}); }); }
act('#proof', () => { realTab = 'test'; return real(); });

// ---- The dock: zoom, fit the area with north up, and the probe ----
$('#zin').onclick = () => sheet.zoom(1); $('#zout').onclick = () => sheet.zoom(-1);
$('#fitme').onclick = () => { const l = fork ? [...sheet.yes.data.cells, ...sheet.no.data.cells] : sheet.main.data?.cells || [], pts = l.length ? l : sheet.pins.map(p => [p.lat, p.lon]); sheet.touched = false; sheet.north(); sheet.fit(pts.length ? frameOf(pts) : TOWN); };

// How far the pointer is from the best guess, and what a reply from there would do to the area. The estimate is
// the server's own two futures, asked only when the pointer rests, for places rounded to about 500 m.
const gauge = {on: false, x: 0, y: 0, raf: 0, timer: 0, key: '', busy: false, seen: new Map()};
const gaugeCan = () => !!(cur?.best && !$('#case').hidden);
function gaugeSet(on) { gauge.on = on; $('#probebtn').setAttribute('aria-pressed', on); document.body.classList.toggle('probing', on); if (!on) gaugeHide(); }
function gaugeHide() { $('#gauge').hidden = true; clearTimeout(gauge.timer); cancelAnimationFrame(gauge.raf); gauge.raf = 0; gauge.key = ''; }
const delta = d => (Math.abs(d) < .05 ? '±' : d > 0 ? '+' : '−') + area(Math.abs(d));
function gaugeText(at, r) { const el = $('#gauge'), km = Math.hypot((at.lat - cur.best[0]) * 110.57, (at.lon - cur.best[1]) * 111.32 * Math.cos(at.lat * Math.PI / 180));
  $('b', el).textContent = t('pdist', {d: dist(km)}) + (cur.wind ? ' · ' + speed(cur.wind.speed) : '');
  $('span', el).textContent = !r ? t('pwait') : r === 'far' ? t('pfar') : r === 'none' ? t('pnolead') : `${t('ifyes')} ${delta(r.yes)} · ${t('ifno')} ${delta(r.no)}`; }
function gaugeAt(x, y) { if (!gauge.on || !gaugeCan()) return; const at = sheet.unproject(x, y), lat = (Math.round(at.lat * 200) / 200).toFixed(3), lon = (Math.round(at.lon * 200) / 200).toFixed(3), c = cur, key = `${c.id}/${c.reports.length}/${lat}/${lon}`, el = $('#gauge');
  el.hidden = false; gaugeText(at, gauge.seen.get(key)); el.style.transform = `translate(${Math.max(6, Math.min(sheet.cam.w - el.offsetWidth - 64, x + 16))}px,${y + 16 + el.offsetHeight > sheet.cam.h ? y - el.offsetHeight - 12 : y + 16}px)`;
  if (key === gauge.key) return; gauge.key = key; clearTimeout(gauge.timer); if (gauge.seen.has(key)) return;
  const ask = async () => { if (gauge.busy) { gauge.timer = setTimeout(ask, 200); return; } gauge.busy = true; let r;
    try { const f = await api(`/api/cases/${c.id}/futures?lat=${lat}&lon=${lon}`); r = {yes: f.yes.area_km2 - f.before.area_km2, no: f.no.area_km2 - f.before.area_km2}; } catch (e) { r = e.status === 422 ? 'far' : e.status === 409 ? 'none' : null; }
    gauge.busy = false; if (r) gauge.seen.set(key, r); if (r && gauge.key === key && cur === c && !el.hidden) gaugeText(at, r); };
  gauge.timer = setTimeout(ask, 350); }
$('#probebtn').onclick = () => { gaugeSet(!gauge.on); if (gauge.on) { drawer(false); cap(t('pgauge'), 2500); } };
$('#stage').addEventListener('pointermove', e => { if (!gauge.on) return; if (e.buttons || e.target.closest('#dock,#tools,#handle')) return gaugeHide(); gauge.x = e.clientX; gauge.y = e.clientY;
  gauge.raf ||= requestAnimationFrame(() => { gauge.raf = 0; const r = $('#stage').getBoundingClientRect(); gaugeAt(gauge.x - r.left, gauge.y - r.top); }); }, {passive: true});
$('#stage').addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') gaugeHide(); });
$('#stage').addEventListener('wheel', () => { if (gauge.on) gaugeHide(); }, {passive: true});

// ---- The tour: tip the map, run the last three hours, look at one "What if?". Any touch or wheel ends it. ----
let touring = 0, tours = 0, tourRaf = 0, tourRun = false;
function dockSync() { const on = gaugeCan(); $('#probebtn').hidden = !on; if (!on) gaugeSet(false); else gauge.key = '';
  $('#tour').hidden = !touring && !(cur && !$('#case').hidden); tourLabel(); }
function tourLabel() { const b = $('#tour'), s = t(touring ? 'stoptour' : 'tour'); b.replaceChildren(Object.assign(document.createElement('i'), {textContent: touring ? '■' : '▶', ariaHidden: 'true'}), span(s)); b.title = s; b.setAttribute('aria-label', s); }
const interrupt = e => { if (!e.target.closest?.('#tour')) stopTour(true); };
function stopTour(byHand) { if (!touring) return; touring = 0; for (const n of ['pointerdown', 'wheel']) removeEventListener(n, interrupt, true);
  cancelAnimationFrame(tourRaf); if (tourRun) { tourRun = false; busy = false; sheet.hold(false); sheet.rate(1); $('#back').dataset.v = 18; setBack(18); }
  // Stopped by hand, the camera stays exactly where it is.
  if (byHand) { sheet.halt(); if (tourView !== null) tourView = sheet.tilted; } else tourView = null;
  tilt(); tourLabel(); $('#tour').hidden = !(cur && !$('#case').hidden) && document.body.dataset.at !== 'more'; }
async function playTour() { if (touring) return stopTour(true); if (!cur || $('#case').hidden) return; const id = touring = ++tours, on = () => touring === id, c = cur;
  for (const n of ['pointerdown', 'wheel']) addEventListener(n, interrupt, {capture: true, passive: true});
  tourLabel(); drawer(false); gaugeSet(false); stopTrace(); stopReplay(); say(); cap('');
  if (sheet.engine && !still() && prefs.quality !== 'low') { tourView = false; tilt(); await wait(700); if (!on()) return; tourView = true; tilt(); await wait(1500); }
  if (on() && c.reports.some(r => r.smell && r.used) && Object.keys(c.paths).length) { busy = true; tourRun = true; sheet.hold(true); sheet.rate(3.2);
    const t0 = performance.now(), ms = still() ? 1 : 4200; await new Promise(ok => { const run = n => { if (!on()) return ok(); const k = Math.max(0, Math.min(1, (n - t0) / ms)); setBack(18 * k); if (k < 1) tourRaf = requestAnimationFrame(run); else ok(); }; tourRaf = requestAnimationFrame(run); });
    if (!on()) return; tourRun = false; busy = false; sheet.hold(false); sheet.rate(1); await wait(500); }
  if (on() && c.best && c.next[0]) { await liveFuture(c, c.next[0], on); if (!on()) return; await wait(2800); if (!on()) return; if (!$('#more').hidden) $('#mback').click(); await wait(900); }
  if (on()) stopTour(false); }
$('#tour').onclick = playTour;

// ---- Home, settings, start-up ----
let first = null;
async function welcome(note) { fromReport = null; tourView = null; tilt(); await morph(() => { live = null; show('start'); yours(); followed(); sheet.fit(TOWN); }); history.replaceState(null, '', location.pathname.replace(/privacy$/, '') + (dared() === null ? location.search : '')); if (typeof note === 'string') say(note); const me = hero;
  try { const d = first ||= await api('/api/one-more', {seed: 36}); if (hero !== me) return; sheet.origin(40.4, -79.92); setWind(d.wind); d.people.forEach((p, i) => { const k = d.known.find(q => q.i === i); k ? answer(p, k.smell) : person(p); });
    await wait(600); if (hero !== me) return; sheet.draw(sheet.main, d.start.before.cells); trace(knownPts(d).filter(r => r.smell), {0: d.path}, k => hero === me && sheet.back(k), t('simexample')); } catch {} }
$('#home').onclick = () => document.body.dataset.at === 'begin' ? leaveForm() : welcome();
const redraw = () => { const id = document.body.dataset.at; if (live) { panelAgain(); } else if (cur) draw(cur); else if (id === 'more') more.data && drawMore(); else if (id === 'start') welcome(); else if (id === 'begin') { kindChips(); showStep(step); } else if (id === 'real') real(); else if (id === 'game') play(); sheet.sync(); };
const panelAgain = () => { const {c, n} = live; live = null; cur = c; liveFuture(c, n); };
// One button in the header steps through the three looks. It names the one on screen.
const LOOKS = ['light', 'dark', 'print'];
function themeSync() { const b = $('#themes'), name = t(`th_${prefs.look}`); $('span', b).textContent = name; b.title = t('theme'); b.setAttribute('aria-label', `${t('theme')}: ${name}`); }
$('#themes').onclick = () => { prefs.look = LOOKS[(LOOKS.indexOf(prefs.look) + 1) % LOOKS.length]; tick(); changed('look'); };
function legend() { themeSync(); for (const s of ['#slang', '#mlang']) $(s).replaceChildren(...Object.entries(LANGS).map(([k, n]) => new Option(n, k, false, k === prefs.lang))); $('#langpick b').textContent = prefs.lang.toUpperCase(); $$('[data-pref]>button').forEach(b => b.setAttribute('aria-pressed', prefs[b.parentNode.dataset.pref] === b.value)); $$('input[data-pref]').forEach(i => i.checked = prefs[i.dataset.pref]); const glass = $('#sglass'), level = Math.max(0, Object.keys(GLASS).indexOf(prefs.glass)); glass.value = level; glass.disabled = prefs.look === 'print'; hide('#sglassnote', prefs.look !== 'print'); glass.setAttribute('aria-valuetext', t(['st_subtle', 'st_bal', 'st_solid'][level])); anchor(); const p = mem.get('place') || mem.get('follow'); $('#splace').textContent = t(p ? 'saved' : 'notsaved'); $('#sforget').hidden = !p; }
// Settings hangs from its own button, wherever the header has put it.
function anchor() { const b = $('#gear').getBoundingClientRect(), l = $('#legend'); if (!b.width) return; const rtl = document.documentElement.dir === 'rtl';
  Object.assign(l.style, {top: Math.max(b.bottom, $('.mast').getBoundingClientRect().bottom) + 6 + 'px', bottom: 'auto', left: rtl ? Math.max(8, b.left) + 'px' : 'auto', right: rtl ? 'auto' : Math.max(8, innerWidth - b.right) + 'px'}); }
addEventListener('resize', anchor);
const knobs = () => ({density: prefs.density, names: prefs.names, quality: prefs.quality, still: prefs.still, wind: prefs.wind, theme: prefs.look, calm: ['case', 'more', 'game'].includes(document.body.dataset.at)});
// ---- 3D map ----
// The tour may tip the map without touching the saved choice.
let tourView = null; const deep = () => (tourView ?? prefs.relief) && !still() && prefs.quality !== 'low';
function tilt() { const b = $('#tilt'), on = deep(); b.hidden = !sheet.engine; for (const x of b.children) x.setAttribute('aria-pressed', x.dataset.view === (on ? '3d' : '2d')); b.setAttribute('aria-disabled', still() || prefs.quality === 'low'); document.body.classList.toggle('relief', on && !!sheet.engine); sheet.tilt(on); }
$('#tilt').onclick = e => { const want = e.target.closest('button')?.dataset.view; if (!want) return; if (still() || prefs.quality === 'low') return cap(t('flatonly'), 5000); if ((want === '3d') === deep()) return; tourView = null; sheet.point(null); prefs.relief = want === '3d'; mem.set('prefs', prefs); tick(); drawer(false); tilt(); cap(deep() ? t('higher') : '', 4000); };
$('#caption button').onclick = closeHint;
async function changed(k) { if (k === 'lang') await loadWords(); applyPrefs(); tourLabel(); windSync(); status(); legend(); trial.words(); legendKey.words(); sheet.options(knobs()); if (['lang', 'units'].includes(k)) { redraw(); coach?.words(); } if (k === 'large') sheet.sync(); if (['look', 'ink'].includes(k)) sheet.retheme(); tilt(); }
$$('[data-pref]>button').forEach(b => b.onclick = () => { const k = b.parentNode.dataset.pref; prefs[k] = b.value; tick(); changed(k); }); $$('input[data-pref]').forEach(i => i.onchange = () => { prefs[i.dataset.pref] = i.checked; tick(); changed(i.dataset.pref); });
$('#sglass').oninput = e => { prefs.glass = Object.keys(GLASS)[e.target.value]; tick(); applyPrefs(); legend(); };
// The screens are only drawn again if the language or the units actually change.
$('#sreset').onclick = async () => { const was = [prefs.lang, prefs.units]; resetPrefs(); tick(); await changed(prefs.lang !== was[0] ? 'lang' : prefs.units !== was[1] ? 'units' : 'reset'); sheet.retheme(); sheet.sync(); $('#sdone').textContent = t('st_resetd'); };
$('#slang').onchange = $('#mlang').onchange = e => { prefs.lang = e.target.value; changed('lang'); };
let offer = null; addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; hide('#install', false); }); addEventListener('appinstalled', () => { offer = null; hide('#install'); });
$('#install').onclick = async () => { const o = offer; offer = null; hide('#install'); await o?.prompt(); };
// A pulse that grows from the point that was clicked. None while motion is reduced.
addEventListener('pointerdown', e => { const b = e.target.closest?.('.b,.chips button,.fold button,#mkbtn,button.stamp,.seg:not(#tilt) button'); if (!b || b.disabled || e.button || still() || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  const r = b.getBoundingClientRect(), d = Math.max(r.width, r.height), s = Object.assign(document.createElement('span'), {className: 'ripple'}), gone = () => s.remove();
  s.setAttribute('aria-hidden', 'true'); s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - b.clientLeft - d / 2}px;top:${e.clientY - r.top - b.clientTop - d / 2}px`;
  s.addEventListener('animationend', gone); setTimeout(gone, 700); b.append(s); }, {passive: true});
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});
$('#sforget').onclick = () => { mem.set('place', null); mem.set('follow', null); followed(); myPlace = null; if (home1) sheet.unpin([home1]); home1 = null; legend(); };
$('#legend').addEventListener('beforetoggle', e => { if (e.newState === 'open') { $('#sdone').textContent = ''; legend(); paper(); } });
$('#legend').addEventListener('toggle', e => { if (e.newState === 'closed' && (document.activeElement === document.body || $('#legend').contains(document.activeElement))) $('#gear').focus({preventScroll: true}); });
if (!('popover' in HTMLElement.prototype)) { const l = $('#legend'); l.hidden = true; $('#gear').onclick = () => { legend(); l.hidden = !l.hidden; }; $('#sclose').onclick = () => l.hidden = true; }
// Escape closes Settings first, then the wind panel. In the report form it goes back a step.
addEventListener('keydown', e => { if (e.key !== 'Escape' || e.repeat || e.isComposing || e.target.closest?.('select')) return; if ($('#legend').matches(':popover-open')) { e.preventDefault(); $('#legend').hidePopover(); $('#gear').focus({preventScroll: true}); } else if (trial.open) trial.close(); else if (document.body.dataset.at === 'begin') back(); else if (!$('#caption').hidden) closeHint(); });

// ---- The clipboard is a drawer on phones. It only ever moves by transform. ----
const board = $('#board'); let up = false; function peek() { return innerHeight * .47; }
function drawer(open) { up = open; board.classList.toggle('up', open); document.body.classList.toggle('raised', open); $('#grip').setAttribute('aria-expanded', open); board.style.transform = ''; }
{ const g = $('#grip'); let y0 = null, moved = 0; g.addEventListener('pointerdown', e => { if (innerWidth > 800) return; g.setPointerCapture(e.pointerId); y0 = e.clientY; moved = 0; board.classList.add('drag'); sheet.hold(true); });
  g.addEventListener('pointermove', e => { if (y0 === null) return; moved = e.clientY - y0; const h = board.offsetHeight, base = up ? 0 : h - peek(); board.style.transform = `translateY(${Math.max(0, Math.min(h - 60, base + moved))}px)`; });
  const drop = () => { if (y0 === null) return; y0 = null; board.classList.remove('drag'); sheet.hold(false); drawer(Math.abs(moved) < 6 ? !up : moved < 0); paper(); }; g.addEventListener('pointerup', drop); g.addEventListener('pointercancel', drop);
  g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); drawer(!up); } }); }

async function openHash() { const id = location.hash.slice(1); if (id.length < 2 || cur?.id === id && !$('#case').hidden) return;
  try { const c = await api('/api/cases/' + encodeURIComponent(id)); if (location.hash.slice(1) !== id) return; stopReplay(); live = null; await morph(() => { show('case'); cur = null; draw(c); }); } catch (e) { if (e.status === 404) unlist(id); await welcome(e.message); } }
addEventListener('hashchange', openHash);
async function startEngine() { try { const {createEngine} = await import('./engine.js'); const e = await createEngine($('#map'), sheet, {onClick: mapClick, opts: knobs(), onLost: v => document.body.classList.toggle('plain', v)}); sheet.attach(e); sheet.sync(); tilt(); window.__engine = e; } catch (e) { console.warn('The map could not start. Showing plain paper.', e); document.body.classList.add('plain'); } }
applyRoot(); grain(); await loadWords(); applyPrefs(); legend(); legendKey.words(); slide(50); if (location.hash.length > 2) openHash(); else if (/\/privacy$/.test(location.pathname)) { show('privacy'); sheet.fit(TOWN); } else if (dared() !== null) play(dared()).catch(e => welcome(e.message)); else welcome();
('requestIdleCallback' in window ? requestIdleCallback : setTimeout)(startEngine);
function applyRoot() { const r = document.documentElement; r.dataset.ink = prefs.ink; r.dataset.still = prefs.still ? '1' : '0'; r.dataset.text = prefs.large ? 'large' : 'normal'; }
