// A sheet to hang in a hallway or shop window. It shows the question and the volunteer link, and nothing about the case.
import {LANGS, prefs, loadWords, wordsOf, fill, t, applyPrefs, api} from './i18n.js';
const $ = s => document.querySelector(s), cid = new URLSearchParams(location.search).get('c') || location.pathname.split('/')[2]; let info, second = '';
const el = (tag, text, cls = '') => Object.assign(document.createElement(tag), {textContent: text, className: cls});
async function say(lang) { const w = await wordsOf(lang), d = el('section', '', 'say'); d.lang = lang; d.dir = lang === 'ar' ? 'rtl' : 'ltr';
  d.append(el('h1', w.q), el('p', fill(w.po_lead, {k: w.k[info.target] || w.k.other})), el('p', w.po_ask), el('p', w.po_note, 'small')); return d; }
async function draw() { await loadWords(); applyPrefs(); document.documentElement.dataset.theme = 'light';
  const names = Object.entries(LANGS); $('#l1').replaceChildren(...names.map(([k, n]) => new Option(n, k, false, k === prefs.lang))); if (second === prefs.lang) second = '';
  $('#l2').replaceChildren(new Option('–', ''), ...names.filter(([k]) => k !== prefs.lang).map(([k, n]) => new Option(n, k, false, k === second)));
  const all = await Promise.all([prefs.lang, second].filter(Boolean).map(say)); $('#words').replaceChildren(...all); $('#sheet').classList.toggle('two', !!second); $('#practice').hidden = !info.demo; $('#practice').textContent = t('vdemo');
  // With one language on the sheet, the phone opens in that language too, unless its owner has already chosen one.
  const url = `${location.origin}/v/${cid}` + (second || prefs.lang === 'en' ? '' : '?lang=' + prefs.lang); $('#url').textContent = url.replace(/^https?:\/\//, '');
  const {default: qrcode} = await import('qrcode-generator'), q = qrcode(0, 'M'); q.addData(url); q.make(); $('#qr').innerHTML = q.createSvgTag({cellSize: 4, margin: 0, scalable: true}); }
$('#l1').onchange = e => { prefs.lang = e.target.value; draw(); }; $('#l2').onchange = e => { second = e.target.value; draw(); }; $('#print').onclick = () => print();
await loadWords(); applyPrefs(); document.documentElement.dataset.theme = 'light';
try { info = await api('/api/join/' + encodeURIComponent(cid)); await draw(); } catch (e) { $('#msg').textContent = e.message; $('#sheet').hidden = $('#print').hidden = true; }
