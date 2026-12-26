// Six questions: the reader picks who to ask, then sees how near they and the app each came. Downloaded when first played.
import {t, api, dist} from './i18n.js';
import {tick, buzz} from './sound.js';
const $ = s => document.querySelector(s);

export function createGame(app) {
  const {sheet, setWind, answer, person, probe, named, row, hide} = app;
  let game = {seed: 0, picks: []}, busy = false;
  async function play(seed) { if (seed !== undefined) { await app.morph(() => { app.show('game'); sheet.fit(app.TOWN); $('#gs').replaceChildren(); $('#gh').textContent = t('gh'); $('#again').className = 'quiet'; hide(['#same', '#dare']); }); game = {seed, picks: []}; }
  const g = await api('/api/challenge', game); if ($('#game').hidden) return; sheet.clearPins(); sheet.clearMarks(); sheet.origin(40.4, -79.92); setWind(g.wind); const seen = new Map([...g.start, ...g.picks].map(p => [p.i, p.smell])), mine = new Set(g.picks.map(p => p.i)), done = !!g.you; $('#gt').hidden = done;
  g.people.forEach((p, i) => { if (seen.has(i)) return answer(p, seen.get(i), mine.has(i) ? {size: 'big'} : {}); person(p, done ? {} : {tip: t('tapask'), click: async () => { if (busy) return; busy = true; app.say(); game.picks.push(i); try { await play(); tick(); buzz(10); } catch (e) { game.picks.pop(); app.say(e.message); } busy = false; }}); });
  // While a game is on, the next step is to tap a person. The buttons that end it stay small or away until then.
  $('#again').className = done ? 'b main' : 'quiet'; hide(['#same', '#dare'], !done);
  if (!done) { $('#gh').textContent = t('gh'); $('#gs').replaceChildren(Object.assign(document.createElement('p'), {className: 'km', innerHTML: `<b>${g.left}</b><span></span>`})); $('#gs span').textContent = t(g.left === 1 ? 'q1' : 'qn'); return; }
  const y = g.you.error_km, a = g.app.error_km; $('#gh').textContent = t(a < y ? 'g_app' : a > y ? 'g_you' : 'g_tie'); const ul = Object.assign(document.createElement('ul'), {className: 'rows'}); ul.append(row(t('you'), t('off', {d: dist(y)})), row(t('app'), t('off', {d: dist(a)}))); $('#gs').replaceChildren(ul); if (a > y) app.nose();
  g.app.picks.forEach((p, n) => probe(g.people[p.i], n + 1, {tip: t('appq', {n: n + 1})})); named(g.you.guess, t('yourguess'), 'guess you'); named(g.app.guess, t('appguess'), 'guess'); named(g.source, t('hidden'), 'source'); sheet.link(sheet.main, g.you.guess, g.source, 'gap'); sheet.link(sheet.main, g.app.guess, g.source, 'gap'); }
  return {play, get seed() { return game.seed; }};
}
