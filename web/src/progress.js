// The four steps of a case, from the first report to a result. Used by the case and by the inspector page.
import {t, clock, locale} from './i18n.js';
const day = s => new Date(s * 1000).toLocaleDateString(locale(), {dateStyle: 'medium'}) + ', ' + clock(s);
export function steps(c) {
  const o = c.outcome, v = c.visit, first = Math.min(...c.reports.map(r => r.t)), last = [v, o].filter(x => x && ['found', 'nothing', 'stopped'].includes(x.what)).sort((a, b) => b.t - a.t)[0];
  // A newer "received" or "inspected" from the inspector page reopens a result given earlier there.
  const with_ = v && ['received', 'inspected'].includes(v.what) ? v : null, end = last && last !== v && with_ && with_.t > last.t ? null : last;
  const list = [[t('pr1'), c.reports.length ? day(first) : '', c.reports.length > 0], [t('pr2'), '', !!c.best], [with_ ? t(`i_${with_.what}`) : t('pr3'), with_ ? day(with_.t) : o?.what === 'sent' ? day(o.t) : '', !!(v || o && o.what !== 'stopped')], [end ? t(`o_${end.what}`) : t('pr4'), end ? day(end.t) : '', !!end]];
  return list.map(([name, when, done]) => { const li = document.createElement('li'), b = document.createElement('b'), s = document.createElement('span'); li.className = done ? 'done' : ''; b.textContent = name; s.textContent = when; li.append(b, s); return li; });
}
