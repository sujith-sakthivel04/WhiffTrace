// Text, preferences and small shared helpers. Only the chosen language is downloaded.
// All languages except English were drafted with AI. Ask fluent speakers to check them.
export const LANGS = {en: 'English', es: 'Español', fr: 'Français', pt: 'Português', de: 'Deutsch', tr: 'Türkçe', ru: 'Русский', id: 'Bahasa Indonesia', ar: 'العربية', zh: '简体中文', ja: '日本語', ko: '한국어'};
const files = import.meta.glob('./locales/*.json', {import: 'default'});
export const KINDS = {'rotten egg': 'rotten eggs', burning: 'burning', chemical: 'chemicals', sewage: 'sewage', garbage: 'garbage', other: 'an unusual smell'};
let words = {k: KINDS};
// Names on the device keep their old prefix, so people who already joined or started a case stay joined.
export const mem = {get(k, d) { try { return JSON.parse(localStorage.getItem('nw.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('nw.' + k, JSON.stringify(v)); } catch {} }};
// A link may name a language (posters do). Otherwise the first of the visitor's own languages that we have.
function firstLang() { const link = new URLSearchParams(location.search).get('lang'); return [link, ...(navigator.languages || [navigator.language])].map(l => (l || '').slice(0, 2).toLowerCase()).find(l => LANGS[l]) || 'en'; }
const defaults = () => ({lang: firstLang(), look: 'light', large: false, wind: true, relief: false, ink: 'stamp', units: 'km', quality: 'auto', sound: false, breeze: false, spark: 'soft', vibrate: true, still: matchMedia('(prefers-reduced-motion:reduce)').matches, density: 'balanced', grid: true, names: true, glass: 'balanced'});
export const prefs = {...defaults(), ...mem.get('prefs', {})};
// Choices only. Cases, keys and the saved place are kept elsewhere and are not touched.
export const resetPrefs = () => Object.assign(prefs, defaults());
// How solid the glass panels are: [on the light map, on the dark map].
export const GLASS = {subtle: [.22, .3], balanced: [.5, .58], solid: [.86, .9]};
if (!LANGS[prefs.lang]) prefs.lang = 'en';
if (!['light', 'dark', 'print'].includes(prefs.look)) prefs.look = 'light';
delete prefs.theme;
export async function loadWords() { try { words = await files[`./locales/${prefs.lang}.json`](); } catch (e) { if (prefs.lang === 'en') throw e; prefs.lang = 'en'; return loadWords(); } }
export const wordsOf = lang => files[`./locales/${lang}.json`]();
export const fill = (s, v = {}) => s.replace(/\{(\w)\}/g, (_, x) => v[x] ?? '');
export const t = (k, v) => fill(words[k] ?? k, v);
export const smellName = k => words.k[k] || k;
export const locale = () => prefs.lang === 'ar' ? 'ar-u-nu-latn' : prefs.lang;
export const num = (v, d = 0) => new Intl.NumberFormat(locale(), {maximumFractionDigits: d, minimumFractionDigits: d}).format(v);
export const pct = v => new Intl.NumberFormat(locale(), {style: 'percent', maximumFractionDigits: 0}).format(v);
export const clock = s => new Date(s * 1000).toLocaleTimeString(locale(), {hour: 'numeric', minute: '2-digit'});
export const miles = () => prefs.units === 'mi';
export const dist = (km, d = 1) => miles() ? num(km * .621371, d) + ' mi' : num(km, d) + ' km';
export const areaOf = km2 => miles() ? km2 * .386102 : km2;
export const areaUnit = () => miles() ? 'mi²' : 'km²';
export const area = km2 => { const a = areaOf(km2); return num(a, a < 10 ? 1 : 0) + ' ' + areaUnit(); };
export const speed = ms => miles() ? num(ms * 2.23694, 1) + ' mph' : num(ms, 1) + ' m/s';
export function applyPrefs() {
  const r = document.documentElement; r.lang = prefs.lang; r.dir = prefs.lang === 'ar' ? 'rtl' : 'ltr'; r.dataset.theme = prefs.look; r.dataset.ink = prefs.ink; r.dataset.text = prefs.large ? 'large' : 'normal'; r.dataset.still = prefs.still ? '1' : '0'; r.dataset.grid = prefs.grid ? '1' : '0'; r.style.setProperty('--glass-alpha', (GLASS[prefs.glass] || GLASS.balanced)[prefs.look === 'dark' ? 1 : 0]);
  document.querySelectorAll('[data-t]').forEach(e => e.textContent = t(e.dataset.t)); document.querySelectorAll('[data-l]').forEach(e => e.setAttribute('aria-label', t(e.dataset.l))); mem.set('prefs', prefs);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', {light: '#FFFFFF', dark: '#0A0A0A', print: '#F4EFE4'}[prefs.look]);
}
// The paper grain is made once, on one small tile, and then repeated as a picture.
export function grain() { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'), d = g.createImageData(256, 256); for (let i = 0; i < d.data.length; i += 4) { const v = Math.random(); d.data[i] = 23; d.data[i + 1] = 25; d.data[i + 2] = 26; d.data[i + 3] = v > .985 ? 26 : v * 9; } g.putImageData(d, 0, 0); c.toBlob(b => document.documentElement.style.setProperty('--tile', `url(${URL.createObjectURL(b)})`)); }

const ROOT = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');
export const apiUrl = p => ROOT + p;
const SAID = {'Thanks, you just reported. Try again in three minutes.': 'e_recent', 'You are more than 12 km from this case. Start a new one instead.': 'e_far', 'That place is too far from this case.': 'e_place', 'There is no current lead yet, so we cannot say. Check again after more answers.': 'e_nolead', 'This simulation is over. Start a new one.': 'e_over', 'Case not found': 'e_missing',
  'This question has closed. Your answer was not counted.': 'e_closed', 'You are more than 12 km from this case.': 'e_place', 'There is no current lead to predict from.': 'needlead', 'There is no lead to test yet. More answers are needed first.': 'needlead', 'Wind data is unavailable right now. Reports are saved; try again shortly.': 'd_wind'};
export async function api(path, body, headers = {}) {
  let r; const signal = AbortSignal.timeout?.(60000);
  try { r = await fetch(ROOT + path, body === undefined ? {headers, signal} : {method: 'POST', headers: {'Content-Type': 'application/json', ...headers}, body: JSON.stringify(body), signal}); } catch (x) { throw Error(t(x.name === 'TimeoutError' ? 'slow' : 'offline')); }
  const d = await r.json().catch(() => null), s = d?.detail;
  if (!r.ok || !d) throw Object.assign(Error(typeof s === 'string' ? SAID[s] ? t(SAID[s]) : s : s?.code ? t(s.code, {r: s.ref}) : t('failed')), {status: r.status, raw: s}); return d;
}
// High accuracy first, then normal accuracy. The outer timer covers phones that never answer at all.
export const where = note => new Promise((ok, no) => { const fail = k => Object.assign(Error(t(k)), {location: true}); if (!navigator.geolocation) return no(fail('nogeo')); note?.(t('finding'));
  let done = false; const end = (f, v) => { if (done) return; done = true; clearTimeout(guard); f(v); }, guard = setTimeout(() => end(no, fail('locfail')), 30000);
  const good = p => end(ok, {lat: +p.coords.latitude.toFixed(3), lon: +p.coords.longitude.toFixed(3)}), bad = e => end(no, fail(e.code === 1 ? 'locblocked' : 'locfail'));
  const get = (high, err) => navigator.geolocation.getCurrentPosition(good, err, {enableHighAccuracy: high, timeout: high ? 10000 : 12000, maximumAge: high ? 0 : 300000});
  get(true, e => e.code === 1 ? bad(e) : done || get(false, bad)); });
// For steps that cannot be undone: the first press asks, a second press within five seconds goes ahead.
export function twice(b) { if (b.dataset.sure) { clearTimeout(b.timer); delete b.dataset.sure; b.textContent = t(b.dataset.t); return true; }
  b.dataset.sure = 1; b.textContent = t('sure'); b.timer = setTimeout(() => { delete b.dataset.sure; b.textContent = t(b.dataset.t); }, 5000); return false; }
// A message right under the button that was pressed, or in the top strip if that button is no longer on screen.
export function teller(say) { return (el, m) => { const e = typeof el === 'string' ? document.querySelector(el) : el; if (!e?.offsetParent) { say(m); return; } const box = e.closest('.pair') || e; let n = box.nextElementSibling;
  if (!n?.classList.contains('note')) { if (!m) return; n = Object.assign(document.createElement('p'), {className: 'note'}); n.setAttribute('role', 'status'); box.after(n); } n.textContent = m || ''; if (m) n.scrollIntoView?.({block: 'nearest'}); }; }
