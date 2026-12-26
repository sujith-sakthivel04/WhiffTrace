// One map drawing, three sets of colours. Survey Print is ink on paper: water as horizontal hairlines, parks as dots.
// Light and Dark use quiet flat fills. All three have the same layers, so changing theme only changes their properties.
const INK = '#17191A', CONTOUR = '#6F7D75', PAPER = '#F4EFE4';
const inks = {street: INK, tertiary: INK, secondary: INK, primary: INK, case: INK, rail: CONTOUR, shore: CONTOUR, border: INK, label: INK, soft: CONTOUR, paper: PAPER};
const THEMES = {
  print: {...inks, motorway: PAPER, small: ['IBM Plex Mono'], big: ['Instrument Serif'], wind: [23, 25, 26, .58]},
  light: {flat: true, street: '#F1F2F0', tertiary: '#FAFAF9', secondary: '#FFFFFF', primary: '#FFFFFF', motorway: '#FFFFFF', case: '#A9ADAB', rail: '#C3C6C4', shore: '#8FA3AD', border: '#7D8280', label: '#111111', soft: '#4C5150', paper: '#DCDEDC', water: '#A7B9C2', green: '#C6D1BE', small: ['Schibsted Grotesk'], big: ['Bricolage Grotesque'], wind: [17, 17, 17, .36]},
  dark: {flat: true, street: '#1A1A1A', tertiary: '#222222', secondary: '#2B2B2B', primary: '#3A3A3A', motorway: '#4A4A4A', case: '#4A4A4A', rail: '#262626', shore: '#343434', border: '#6E6E6E', label: '#DEDEDE', soft: '#969696', paper: '#0A0A0A', water: '#1E1E1E', green: '#121212', small: ['Schibsted Grotesk'], big: ['Bricolage Grotesque'], wind: [245, 245, 245, .4]}
};
export const windInk = theme => THEMES[theme].wind;
// The ground is drawn by the map in Light and Dark, so that it fades with the rest. Print keeps the grain under a clear one.
const ground = T => ({id: 'ground', type: 'background', paint: {'background-color': T.paper, 'background-opacity': T.flat ? 1 : 0}});
// A city's name moves beside a marker rather than going away.
const STEP_ASIDE = {'text-variable-anchor': ['center', 'right', 'bottom', 'top', 'left'], 'text-radial-offset': 1.4, 'text-justify': 'auto'};
const width = (...s) => ['interpolate', ['exponential', 1.5], ['zoom'], ...s];
// In Light and Dark each class of road is wider than the one below it at every zoom. Survey Print keeps its own.
const FLAT_ROADS = {street: width(11, .2, 13, .6, 15, 1.4, 18, 5), tertiary: width(9, .3, 11, .6, 13, 1.3, 15, 2.4, 18, 8), secondary: width(8, .4, 11, .9, 13, 1.8, 15, 3.2, 18, 11), primary: width(8, .6, 11, 1.3, 13, 2.4, 15, 4.2, 18, 14),
  casing: width(6, 1.2, 8, 1.9, 11, 3.4, 13, 5, 15, 7.8, 18, 22), highway: width(6, .5, 8, 1, 11, 2, 13, 3.2, 15, 5.6, 18, 19)};
const roads = (T, print) => T.flat ? FLAT_ROADS : print;

// Small repeating patterns, drawn once.
export const PATTERNS = {
  water: g => { g.fillStyle = CONTOUR; g.globalAlpha = .1; g.fillRect(0, 0, 32, 32); g.strokeStyle = CONTOUR; g.lineWidth = 1; g.globalAlpha = .62; for (let y = 2.5; y < 32; y += 4) { g.beginPath(); g.moveTo(0, y); g.lineTo(32, y); g.stroke(); } },
  green: g => { g.fillStyle = CONTOUR; g.globalAlpha = .07; g.fillRect(0, 0, 32, 32); g.globalAlpha = .5; for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) g.fillRect(x * 8 + (y % 2) * 4 + 1, y * 8 + 3, 1.4, 1.4); }
};
const area = (T, id, source, layer, name, extra = {}) => ({id, type: 'fill', source, 'source-layer': layer, paint: T.flat ? {'fill-color': T[name], 'fill-antialias': false} : {'fill-pattern': name}, ...extra});
// The opacity is the print's way to make a lighter line. The flat themes have a colour for each line instead.
const line = (T, id, source, layer, filter, w, tone, o = 1, extra = {}) => ({id, type: 'line', source, 'source-layer': layer, ...(filter ? {filter} : {}), layout: {'line-cap': 'round', 'line-join': 'round'}, paint: {'line-color': T[tone], 'line-width': w, 'line-opacity': T.flat ? 1 : o, ...extra}});
const label = (T, id, source, layer, filter, size, extra = {}, tone = 'label', o = 1) => ({id, type: 'symbol', source, 'source-layer': layer, ...(filter ? {filter} : {}), layout: {'text-field': ['get', 'name'], 'text-font': T.small, 'text-size': size, 'text-max-width': 8, ...extra}, paint: {'text-color': T[tone], 'text-halo-color': T.paper, 'text-halo-width': 1.6, 'text-opacity': o}});

// While a case is open, street and quarter names step back in Light and Dark so the likely area reads first.
const veil = (theme, calm) => THEMES[theme].flat && calm ? {'road-name': .3, 'place-small': .55} : {'road-name': 1, 'place-small': 1};
export const hush = (map, theme, calm) => { for (const [id, o] of Object.entries(veil(theme, calm))) if (map.getLayer(id)) map.setPaintProperty(id, 'text-opacity', o); };

// Changes the colours, fills and lettering of a map that is already on screen. Tiles, camera and layers stay as they are.
export function repaint(map, style, ms = 300) {
  const set = (id, k, v) => { map.setPaintProperty(id, k + '-transition', {duration: ms, delay: 0}); map.setPaintProperty(id, k, v); };
  for (const l of style.layers) { if (!map.getLayer(l.id)) continue;
    if (l.type === 'fill') { set(l.id, 'fill-pattern', l.paint['fill-pattern']); map.setPaintProperty(l.id, 'fill-antialias', l.paint['fill-antialias']); if (l.paint['fill-color']) set(l.id, 'fill-color', l.paint['fill-color']); continue; }
    for (const k in l.paint) if (/color|opacity|width/.test(k)) set(l.id, k, l.paint[k]);
    if (l.type === 'symbol') map.setLayoutProperty(l.id, 'text-font', l.layout['text-font']); }
}

// The packed archive for the Pittsburgh area. It ships with the site, so the built-in cases need no map server.
export function local(url, theme, calm) {
  const T = THEMES[theme], v = veil(theme, calm), s = 'local', k = n => ['==', ['get', 'k'], n];
  return {version: 8, sources: {[s]: {type: 'vector', url: 'pmtiles://' + url, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, Overture Maps'}}, layers: [
    ground(T), area(T, 'green', s, 'green', 'green'), area(T, 'water', s, 'water', 'water'), line(T, 'shore', s, 'water', null, .8, 'shore'), line(T, 'stream', s, 'stream', ['!=', ['get', 'river'], 1], .5, 'shore', .6),
    line(T, 'street', s, 'road', k(5), roads(T, {street: width(12, .25, 15, 1.1)}).street, 'street', .4), line(T, 'tertiary', s, 'road', k(4), roads(T, {tertiary: width(11, .35, 15, 1.8)}).tertiary, 'tertiary', .5), line(T, 'secondary', s, 'road', k(3), roads(T, {secondary: width(9, .35, 12, .8, 15, 2.6)}).secondary, 'secondary', .62), line(T, 'primary', s, 'road', k(2), roads(T, {primary: width(8, .5, 12, 1.2, 15, 3.4)}).primary, 'primary', .78),
    line(T, 'rail', s, 'rail', null, width(9, .5, 14, 1.1), 'rail', .9, {'line-dasharray': [4, 2]}),
    line(T, 'highway-case', s, 'road', k(1), roads(T, {casing: width(8, 1.8, 12, 3.6, 15, 7)}).casing, 'case'), line(T, 'highway', s, 'road', k(1), roads(T, {highway: width(8, .7, 12, 1.9, 15, 5)}).highway, 'motorway'),
    label(T, 'river-name', s, 'stream', ['==', ['get', 'river'], 1], 12, {'symbol-placement': 'line', 'text-font': T.big, 'text-letter-spacing': .15}, 'soft'),
    label(T, 'road-name', s, 'road', ['<=', ['get', 'k'], 3], 10, {'symbol-placement': 'line', 'symbol-spacing': 420}, 'label', v['road-name']),
    label(T, 'place-small', s, 'place', ['>=', ['get', 'r'], 5], 10, {}, 'soft', v['place-small']), label(T, 'place-mid', s, 'place', ['==', ['get', 'r'], 3], 11),
    label(T, 'place-town', s, 'place', ['==', ['get', 'r'], 2], width(9, 14, 13, 20), {'text-font': T.big}), label(T, 'place-city', s, 'place', ['==', ['get', 'r'], 1], width(7, 20, 12, 32), {'text-font': T.big, ...STEP_ASIDE})
  ]};
}

// Everywhere else: take any ordinary vector style and draw it in the colours of the theme.
export function printed(style, theme, calm) {
  const T = THEMES[theme], main = style.layers.find(l => l['source-layer'] === 'transportation'); if (main && style.sources[main.source]?.type === 'vector') return world(main.source, style.sources[main.source], T, veil(theme, calm));
  const known = {water: ['water'], landcover: ['green'], landuse: ['green'], park: ['green']}, layers = [];
  for (const l of style.layers) {
    const src = l['source-layer'] || ''; if (l.type === 'fill') {
      const p = known[src]; if (!p || src.startsWith('land') && !/wood|grass|park|forest|green/.test(l.id)) continue;
      layers.push({...l, paint: area(T, l.id, '', '', p[0]).paint});
    } else if (l.type === 'line') {
      const soft = /water|bound|admin|rail|path|minor|ferry|tunnel/.test(l.id), casing = /casing/.test(l.id), w = l.paint?.['line-width'];
      if (/building|aeroway/.test(src)) continue; layers.push({...l, paint: {'line-color': soft ? T.shore : casing || !/motorway|trunk|highway|major/.test(l.id) ? T.primary : T.motorway, 'line-opacity': T.flat ? 1 : soft ? .6 : .85, ...(w !== undefined ? {'line-width': w} : {}), ...(l.paint?.['line-gap-width'] !== undefined ? {'line-gap-width': l.paint['line-gap-width']} : {}), ...(l.paint?.['line-dasharray'] ? {'line-dasharray': l.paint['line-dasharray']} : {})}});
    } else if (l.type === 'symbol' && l.layout?.['text-field']) {
      const {'icon-image': _, ...layout} = {...l.layout, 'text-font': T.small}; layers.push({...l, layout, paint: {'text-color': /water|other|minor/.test(l.id) ? T.soft : T.label, 'text-halo-color': T.paper, 'text-halo-width': 1.6}});
    }
  }
  const {sprite, ...rest} = style; return {...rest, layers: [ground(T), ...layers]};
}

// Styles that use the common OpenMapTiles layout get the same drawing as the local sheet, with our own fonts.
function world(s, source, T, v) {
  const c = (...n) => ['match', ['get', 'class'], n, true, false], name = {'text-field': ['coalesce', ['get', 'name:latin'], ['get', 'name']]};
  return {version: 8, sources: {[s]: source}, layers: [
    ground(T), area(T, 'green', s, 'park', 'green'), area(T, 'wood', s, 'landcover', 'green', {filter: c('wood', 'grass')}), area(T, 'water', s, 'water', 'water'), line(T, 'shore', s, 'water', null, .8, 'shore'),
    line(T, 'stream', s, 'waterway', null, width(9, .5, 14, 1.2), 'shore', .7),
    line(T, 'street', s, 'transportation', c('minor'), roads(T, {street: width(12, .25, 15, 1.1)}).street, 'street', .4), line(T, 'tertiary', s, 'transportation', c('tertiary'), roads(T, {tertiary: width(11, .35, 15, 1.8)}).tertiary, 'tertiary', .5), line(T, 'secondary', s, 'transportation', c('secondary'), roads(T, {secondary: width(9, .35, 12, .8, 15, 2.6)}).secondary, 'secondary', .62), line(T, 'primary', s, 'transportation', c('primary'), roads(T, {primary: width(8, .5, 12, 1.2, 15, 3.4)}).primary, 'primary', .78),
    line(T, 'rail', s, 'transportation', c('rail', 'transit'), width(9, .5, 14, 1.1), 'rail', .9, {'line-dasharray': [4, 2]}),
    line(T, 'highway-case', s, 'transportation', c('motorway', 'trunk'), roads(T, {casing: width(6, 1, 8, 1.8, 12, 3.6, 15, 7)}).casing, 'case'), line(T, 'highway', s, 'transportation', c('motorway', 'trunk'), roads(T, {highway: width(6, .3, 8, .7, 12, 1.9, 15, 5)}).highway, 'motorway'),
    line(T, 'border', s, 'boundary', ['==', ['get', 'admin_level'], 2], 1, 'border', .6, {'line-dasharray': [5, 3]}),
    label(T, 'water-name', s, 'water_name', null, 13, {...name, 'text-font': T.big}, 'soft'), label(T, 'river-name', s, 'waterway', null, 12, {...name, 'symbol-placement': 'line', 'text-font': T.big, 'text-letter-spacing': .15}, 'soft'),
    label(T, 'road-name', s, 'transportation_name', c('motorway', 'trunk', 'primary', 'secondary'), 10, {...name, 'symbol-placement': 'line', 'symbol-spacing': 420}, 'label', v['road-name']),
    label(T, 'place-small', s, 'place', c('suburb', 'neighbourhood', 'quarter', 'hamlet'), 10, name, 'soft', v['place-small']), label(T, 'place-mid', s, 'place', c('village'), 11, name),
    label(T, 'place-town', s, 'place', c('town'), width(9, 14, 13, 20), {...name, 'text-font': T.big}), label(T, 'place-city', s, 'place', c('city'), width(7, 18, 12, 32), {...name, 'text-font': T.big, ...STEP_ASIDE}), label(T, 'country', s, 'place', c('country'), width(1, 11, 6, 24), {...name, 'text-font': T.big})
  ]};
}
