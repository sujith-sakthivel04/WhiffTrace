// A flat two-colour survey print: ink on paper, water as horizontal hairlines, parks as dots.
const INK = '#17191A', CONTOUR = '#6F7D75', PAPER = '#F4EFE4';
const FONT = ['IBM Plex Mono'], SERIF = ['Instrument Serif'];
const width = (...s) => ['interpolate', ['exponential', 1.5], ['zoom'], ...s];

// Small repeating patterns, drawn once.
export const PATTERNS = {
  water: g => { g.strokeStyle = CONTOUR; g.lineWidth = 1; g.globalAlpha = .62; for (let y = 2.5; y < 32; y += 4) { g.beginPath(); g.moveTo(0, y); g.lineTo(32, y); g.stroke(); } },
  green: g => { g.fillStyle = CONTOUR; g.globalAlpha = .5; for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) g.fillRect(x * 8 + (y % 2) * 4 + 1, y * 8 + 3, 1.4, 1.4); }
};
const pattern = (id, source, layer, name, extra = {}) => ({id, type: 'fill', source, 'source-layer': layer, paint: {'fill-pattern': name}, ...extra});
const line = (id, source, layer, filter, w, color = INK, o = 1, extra = {}) => ({id, type: 'line', source, 'source-layer': layer, ...(filter ? {filter} : {}), layout: {'line-cap': 'round', 'line-join': 'round'}, paint: {'line-color': color, 'line-width': w, 'line-opacity': o, ...extra}});
const label = (id, source, layer, filter, size, extra = {}, paint = {}) => ({id, type: 'symbol', source, 'source-layer': layer, ...(filter ? {filter} : {}), layout: {'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': size, 'text-max-width': 8, ...extra}, paint: {'text-color': INK, 'text-halo-color': PAPER, 'text-halo-width': 1.6, ...paint}});

// The packed archive for the Pittsburgh area. It ships with the site, so the built-in cases need no map server.
export function local(url) {
  const s = 'local', k = n => ['==', ['get', 'k'], n];
  return {version: 8, sources: {[s]: {type: 'vector', url: 'pmtiles://' + url, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, Overture Maps'}}, layers: [
    pattern('green', s, 'green', 'green'), pattern('water', s, 'water', 'water'), line('shore', s, 'water', null, .8, CONTOUR), line('stream', s, 'stream', ['!=', ['get', 'river'], 1], .5, CONTOUR, .6),
    line('street', s, 'road', k(5), width(12, .25, 15, 1.1), INK, .4), line('tertiary', s, 'road', k(4), width(11, .35, 15, 1.8), INK, .5), line('secondary', s, 'road', k(3), width(9, .35, 12, .8, 15, 2.6), INK, .62), line('primary', s, 'road', k(2), width(8, .5, 12, 1.2, 15, 3.4), INK, .78),
    line('rail', s, 'rail', null, width(9, .5, 14, 1.1), CONTOUR, .9, {'line-dasharray': [4, 2]}),
    line('highway-case', s, 'road', k(1), width(8, 1.8, 12, 3.6, 15, 7), INK), line('highway', s, 'road', k(1), width(8, .7, 12, 1.9, 15, 5), PAPER),
    label('river-name', s, 'stream', ['==', ['get', 'river'], 1], 12, {'symbol-placement': 'line', 'text-font': SERIF, 'text-letter-spacing': .15}, {'text-color': CONTOUR}),
    label('road-name', s, 'road', ['<=', ['get', 'k'], 3], 10, {'symbol-placement': 'line', 'symbol-spacing': 420}),
    label('place-small', s, 'place', ['>=', ['get', 'r'], 5], 10, {}, {'text-color': CONTOUR}), label('place-mid', s, 'place', ['==', ['get', 'r'], 3], 11),
    label('place-town', s, 'place', ['==', ['get', 'r'], 2], width(9, 14, 13, 20), {'text-font': SERIF}), label('place-city', s, 'place', ['==', ['get', 'r'], 1], width(7, 20, 12, 32), {'text-font': SERIF})
  ]};
}

// Everywhere else: take any ordinary vector style and print it in the same two inks.
export function printed(style) {
  const main = style.layers.find(l => l['source-layer'] === 'transportation'); if (main && style.sources[main.source]?.type === 'vector') return world(main.source, style.sources[main.source]);
  const known = {water: ['water'], landcover: ['green'], landuse: ['green'], park: ['green']}, layers = [];
  for (const l of style.layers) {
    const src = l['source-layer'] || ''; if (l.type === 'fill') {
      const p = known[src]; if (!p || src.startsWith('land') && !/wood|grass|park|forest|green/.test(l.id)) continue;
      layers.push({...l, paint: {'fill-pattern': p[0]}});
    } else if (l.type === 'line') {
      const soft = /water|bound|admin|rail|path|minor|ferry|tunnel/.test(l.id), casing = /casing/.test(l.id), w = l.paint?.['line-width'];
      if (/building|aeroway/.test(src)) continue; layers.push({...l, paint: {'line-color': soft ? CONTOUR : casing || !/motorway|trunk|highway|major/.test(l.id) ? INK : PAPER, 'line-opacity': soft ? .6 : .85, ...(w !== undefined ? {'line-width': w} : {}), ...(l.paint?.['line-gap-width'] !== undefined ? {'line-gap-width': l.paint['line-gap-width']} : {}), ...(l.paint?.['line-dasharray'] ? {'line-dasharray': l.paint['line-dasharray']} : {})}});
    } else if (l.type === 'symbol' && l.layout?.['text-field']) {
      const {'icon-image': _, ...layout} = l.layout; layers.push({...l, layout, paint: {'text-color': /water|other|minor/.test(l.id) ? CONTOUR : INK, 'text-halo-color': PAPER, 'text-halo-width': 1.6}});
    }
  }
  const {sprite, ...rest} = style; return {...rest, layers};
}

// Styles that use the common OpenMapTiles layout get the same drawing as the local sheet, with our own fonts.
function world(s, source) {
  const c = (...n) => ['match', ['get', 'class'], n, true, false], name = {'text-field': ['coalesce', ['get', 'name:latin'], ['get', 'name']]};
  return {version: 8, sources: {[s]: source}, layers: [
    pattern('green', s, 'park', 'green'), pattern('wood', s, 'landcover', 'green', {filter: c('wood', 'grass')}), pattern('water', s, 'water', 'water'), line('shore', s, 'water', null, .8, CONTOUR),
    line('stream', s, 'waterway', null, width(9, .5, 14, 1.2), CONTOUR, .7),
    line('street', s, 'transportation', c('minor'), width(12, .25, 15, 1.1), INK, .4), line('tertiary', s, 'transportation', c('tertiary'), width(11, .35, 15, 1.8), INK, .5), line('secondary', s, 'transportation', c('secondary'), width(9, .35, 12, .8, 15, 2.6), INK, .62), line('primary', s, 'transportation', c('primary'), width(8, .5, 12, 1.2, 15, 3.4), INK, .78),
    line('rail', s, 'transportation', c('rail', 'transit'), width(9, .5, 14, 1.1), CONTOUR, .9, {'line-dasharray': [4, 2]}),
    line('highway-case', s, 'transportation', c('motorway', 'trunk'), width(6, 1, 8, 1.8, 12, 3.6, 15, 7), INK), line('highway', s, 'transportation', c('motorway', 'trunk'), width(6, .3, 8, .7, 12, 1.9, 15, 5), PAPER),
    line('border', s, 'boundary', ['==', ['get', 'admin_level'], 2], 1, INK, .6, {'line-dasharray': [5, 3]}),
    label('water-name', s, 'water_name', null, 13, {...name, 'text-font': SERIF}, {'text-color': CONTOUR}), label('river-name', s, 'waterway', null, 12, {...name, 'symbol-placement': 'line', 'text-font': SERIF, 'text-letter-spacing': .15}, {'text-color': CONTOUR}),
    label('road-name', s, 'transportation_name', c('motorway', 'trunk', 'primary', 'secondary'), 10, {...name, 'symbol-placement': 'line', 'symbol-spacing': 420}),
    label('place-small', s, 'place', c('suburb', 'neighbourhood', 'quarter', 'hamlet'), 10, name, {'text-color': CONTOUR}), label('place-mid', s, 'place', c('village'), 11, name),
    label('place-town', s, 'place', c('town'), width(9, 14, 13, 20), {...name, 'text-font': SERIF}), label('place-city', s, 'place', c('city'), width(7, 18, 12, 32), {...name, 'text-font': SERIF}), label('country', s, 'place', c('country'), width(1, 11, 6, 24), {...name, 'text-font': SERIF})
  ]};
}
