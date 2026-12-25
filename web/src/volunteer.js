import {KINDS, LANGS, mem, prefs, loadWords, t, smellName, num, areaOf, areaUnit, applyPrefs, grain, api, where, teller, twice} from './i18n.js';
import {stamp, buzz} from './sound.js';
const $ = s => document.querySelector(s), cid = new URLSearchParams(location.search).get('c') || location.pathname.split('/')[2], KEY = 'seat.' + cid; let info, me, seat = mem.get(KEY), timer, busy = false;
const say = m => { $('#msg').textContent = m || ''; }, tell = teller(say), see = id => { for (const s of ['join', 'wait', 'q', 'gone']) $('#' + s).hidden = s !== id; }, head = () => ({'X-Token': seat.token});
async function text() { applyPrefs(); $('#lang').replaceChildren(...Object.entries(LANGS).map(([k, n]) => new Option(n, k, false, k === prefs.lang))); $('#for').replaceChildren(...[[30, 'mins', 30], [60, 'mins', 60], [120, 'hrs', 2], [240, 'hrs', 4]].map(([v, k, n]) => new Option(t(k, {n}), v, v === 60, v === 60)));
  $('#kchips').replaceChildren(...Object.keys(KINDS).filter(k => k !== info?.target && k !== 'other').map(k => { const b = document.createElement('button'); b.textContent = smellName(k); b.onclick = () => send('yes', k, '#kinds'); return b; })); alertText(); listenText(); if (me) paint(); }
const left = () => { if (!me?.question) return; const s = Math.max(0, Math.round(me.question.expires - Date.now() / 1000)); $('#left').textContent = t('vclose', {m: Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')}); }; setInterval(left, 1000);
function paint() { const q = me.question; if (q) { if ($('#q').hidden) { see('q'); $('#kinds').hidden = true; buzz(200); ring(q); }
    $('#ask').textContent = q.card === null ? t('vq', {k: smellName(info.target)}) : t('q'); $('#card').hidden = q.card === null; $('#card').className = 'turn ' + (q.card ? 'y' : 'n'); $('#card').textContent = t(q.card ? 'cardyes' : 'cardno'); $('#diff').hidden = q.card !== null; left(); document.title = t('vq1'); return; }
  document.title = 'WhiffTrace'; if (!me.active) { see('join'); return; }
  see('wait'); const i = me.impact; $('#impact').textContent = i ? say2(i) : ''; $('#w2').textContent = t(me.email_on ? 'vmailon' : 'vwait2'); $('#mail').hidden = !info.email || me.email_on;
  if (info.email) $('#mailto').href = `mailto:${info.email}?subject=${encodeURIComponent('Join WhiffTrace')}&body=${encodeURIComponent('JOIN ' + seat.code)}`; }
const say2 = i => Math.round(i.before) === Math.round(i.after) ? t('thanks') : t(i.after < i.before ? 'narrowed' : 'widened', {a: num(areaOf(i.before)), b: num(areaOf(i.after)), u: areaUnit()});
async function poll() { clearTimeout(timer); if (seat && !busy) try { me = await api('/api/me', undefined, head()); paint(); } catch (e) { if (/no longer valid/.test(e.raw)) { seat = null; mem.set(KEY, null); see('join'); } else say(e.message); } if (seat) timer = setTimeout(poll, 4000); }
async function send(answer, kind, btn) { if (busy || !me?.question) return; busy = true; hush(); say(); tell(btn, ''); if (btn.classList?.contains('stamp')) { btn.classList.remove('hit'); void btn.offsetWidth; btn.classList.add('hit'); stamp(); buzz(18); }
  try { await api('/api/me/answer', {check: me.question.id, answer, kind}, head()); say(t('thanks')); if (answer === 'away') { seat = null; mem.set(KEY, null); see('gone'); } } catch (e) { tell(btn, e.message); } busy = false; poll(); }
document.querySelectorAll('[data-a]').forEach(b => b.onclick = () => send(b.dataset.a, undefined, b)); $('#diff').onclick = () => $('#kinds').hidden = false; $('#lang').onchange = async e => { prefs.lang = e.target.value; await loadWords(); text(); };
// Alerts work while this page is open in the background. They say only that a question is waiting.
const canAlert = 'Notification' in window && 'serviceWorker' in navigator && isSecureContext; let worker = null;
const alertsOn = () => canAlert && Notification.permission === 'granted' && mem.get('alerts', false);
if (canAlert) navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(r => { worker = r; }).catch(e => console.warn(e));
function alertText() { const on = alertsOn(), no = canAlert && Notification.permission === 'denied'; $('#alert').hidden = !canAlert || on || no; $('#alertnote').hidden = !on && !no; $('#alertnote').textContent = on ? t('v_alerton') : no ? t('v_alertoff') : ''; }
$('#alert').onclick = async () => { mem.set('alerts', await Notification.requestPermission() === 'granted'); alertText(); };
function ring(q) { if (document.hidden && alertsOn() && worker) worker.showNotification(t('v_alertw'), {tag: q.id, data: location.href, lang: prefs.lang, dir: prefs.lang === 'ar' ? 'rtl' : 'ltr'}).catch(e => console.warn(e)); }
// Reads the question aloud, for people who find that easier. Shown only when the device has a voice for the language.
const voice = () => speechSynthesis.getVoices().find(v => v.lang.slice(0, 2).toLowerCase() === prefs.lang), hush = () => window.speechSynthesis?.cancel();
const listenText = () => { $('#listen').hidden = !window.speechSynthesis || !voice(); }; window.speechSynthesis?.addEventListener?.('voiceschanged', listenText);
$('#listen').onclick = () => { hush(); const s = new SpeechSynthesisUtterance([$('#ask').textContent, $('#card').hidden ? '' : $('#card').textContent].join(' ')); s.voice = voice(); s.lang = s.voice?.lang || prefs.lang; speechSynthesis.speak(s); };
let joining = false, map = null;
async function signUp(p) { if (joining) return; joining = true; $('#go').disabled = true; try { if (!info.demo) p = {lat: +(Math.round(p.lat / .005) * .005).toFixed(3), lon: +(Math.round(p.lon / .005) * .005).toFixed(3)}; seat = await api(`/api/cases/${cid}/volunteers`, {...p, minutes: +$('#for').value, lang: prefs.lang}); mem.set(KEY, seat); tell('#go', ''); $('#vmap').hidden = true; await poll(); } catch (e) { tell('#go', e.message); } joining = false; $('#go').disabled = false; }
// A plain map for when the phone gives no location. It shows nothing about the case, and loads only if it is needed.
async function pickPlace() { $('#vmap').hidden = false; $('#vmap').scrollIntoView({block: 'nearest'}); if (map) return;
  const {createSheet} = await import('./sheet.js'), onClick = at => { if (map.cam.z < 11) { map.look(at.lat, at.lon, Math.min(13, map.cam.z + 5)); tell('#go', t('zoomin')); return; } signUp({lat: at.lat, lon: ((at.lon + 540) % 360) - 180}); };
  map = createSheet($('#stage'), {onClick, metric: () => [1, 'km']}); map.look(20, 0, 1); try { const {createEngine} = await import('./engine.js'); map.attach(await createEngine($('#map'), map, {onClick, opts: {quality: prefs.quality, still: prefs.still, wind: false, theme: prefs.look}})); } catch (e) { console.warn(e); } }
$('#go').onclick = async () => { $('#go').disabled = true; say(); tell('#go', ''); let p = {}; try { if (!info.demo) p = await where(m => tell('#go', m)); } catch (e) { $('#go').disabled = false; tell('#go', e.location ? e.message + ' ' + t('tapmap') : e.message); if (e.location) pickPlace(); return; } signUp(p); };
$('#leave').onclick = async () => { try { await api('/api/me/leave', {}, head()); seat = null; mem.set(KEY, null); see('gone'); } catch (e) { tell('#leave', e.message); } };
$('#erase').onclick = async e => { if (!twice(e.currentTarget)) return; try { await api('/api/me/erase', {}, head()); seat = null; mem.set(KEY, null); $('#bye').dataset.t = 'vgone2'; $('#bye').textContent = t('vgone2'); see('gone'); } catch (x) { tell('#erase', x.message); } };
document.addEventListener('visibilitychange', () => document.hidden || poll());
grain(); await loadWords(); applyPrefs(); try { info = await api('/api/join/' + encodeURIComponent(cid)); $('#practice').hidden = !info.demo; $('#priv').hidden = $('#mins').hidden = info.demo; text(); seat ? poll() : see('join'); } catch (e) { say(e.message); }
