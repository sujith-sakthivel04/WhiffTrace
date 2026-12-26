// Follow my area: live cases near one place, looked up when the home page opens and once a minute while it stays open.
// Downloaded by people who follow a place.
import {t, api, mem, dist, clock, smellName} from './i18n.js';
const $ = s => document.querySelector(s);

export function createFollow({choice, upper}) {
  let watch = 0;
  return async function look(note) { clearTimeout(watch); const p = mem.get('follow'); if (!p || $('#start').hidden) return;
    if (!document.hidden || note) try { const l = (await api('/api/near', {...p, kind: 'other'})).cases, seen = mem.get('seen', []); if ($('#start').hidden || !mem.get('follow')) return; $('#fnone').hidden = !!l.length;
      $('#followed ul').replaceChildren(...l.map(c => { const li = choice(upper(smellName(c.target)), t('nearrow', {d: dist(c.km), n: c.answers, t: clock(c.last)}), () => { mem.set('seen', [c.id, ...seen.filter(i => i !== c.id)].slice(0, 40)); location.hash = c.id; }); if (!seen.includes(c.id)) li.querySelector('b').append(Object.assign(document.createElement('em'), {textContent: t('f_new')})); return li; })); } catch (e) { console.warn(e); }
    clearTimeout(watch); watch = setTimeout(look, 60000); };
}
