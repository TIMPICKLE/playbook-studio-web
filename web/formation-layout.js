import { BUILT_IN_FORMATIONS, LEAGUE_SIZES, formationOptions, resolveFormation } from './game-formats.js';
import { formationMarker, formationMarkers } from './model.js';
import { SCRIMMAGE_Y } from './field-metrics.js';

// The legacy catalogue crops eleven-player diagrams in reduced formats. Offer
// actual personnel counts here instead of calling a cropped diagram a 4–3.
const reduced = new Map([
  [6, ['2–2–2', '1–2–3']], [7, ['2–3–2', '2–2–3']],
  [8, ['3–2–3', '2–3–3']], [9, ['3–3–3', '3–2–4']],
]);
const fronts = new Map([['4–3', [4, 3]], ['3–4', [3, 4]], ['Nickel', [4, 2]], ['Dime', [4, 1]]]);
const names = new Map(BUILT_IN_FORMATIONS.map(name => [name.toLowerCase(), name]));
for (const [canonical, aliases] of [
  ['4–3', ['4–3 base', 'base 4–3']], ['3–4', ['3–4 base', 'base 3–4']],
  ['Nickel', ['镍币', '镍防守', '镍币防守']], ['Dime', ['十美分', '十美分防守']],
  ['Flag 5 Zone', ['flag zone', '5v5 zone', '腰旗区域']],
  ['Flag 5 Man', ['flag man', '5v5 man', '腰旗盯人']],
]) for (const alias of aliases) names.set(alias, canonical);

const reject = (code, message) => { throw Object.assign(new Error(message), {code:'formation.' + code}); };
const plain = (value, max) => typeof value === 'string' && value.length <= max &&
  !!value.trim() && !/[\u0000-\u001f\u007f<>]/.test(value);
const unit = side => side === 'defense' ? 'defense' : 'offense';

export function normalizeFormationName(value) {
  if (!plain(value, 100)) return '';
  let name = value.normalize('NFKC').trim().replace(/\s+/g, ' ')
    .replace(/\s*[\u2010-\u2015\u2212-]\s*/g, '–');
  // The team's personnel sheets include both a count and a package name.
  // Retain explicit numbers and never discard an unrecognised modifier.
  name = name.replace(/^(\d+–\d+–5) nickel$/i, '$1').replace(/^(\d+–\d+–6) dime$/i, '$1');
  // Only unambiguous compact notation. In particular, "46" names a scheme.
  if (/^(?:34|43|\d{3})$/.test(name)) name = [...name].join('–');
  if (/^\d+(?:[ –]\d+){1,2}$/.test(name)) name = name.replaceAll(' ', '–');
  return names.get(name.toLowerCase()) || name;
}

function presetsFor(side, count) {
  if (!['offense','defense','special'].includes(side) || !LEAGUE_SIZES.includes(count))
    reject('format', 'Choose a supported side and players-per-side count.');
  if (side === 'defense' && reduced.has(count)) return [...reduced.get(count)];
  return formationOptions(side, count);
}

function savedTemplates(formations) {
  const index = new Map();
  for (const template of Array.isArray(formations) ? formations : []) {
    if (!plain(template?.id,100) || template.id !== template.id.trim()) continue;
    index.set(template.id, index.has(template.id) ? null : template);
  }
  return index;
}

function savedPlayers(template, side, count) {
  if (!template || template.book !== side || (template.league != null && template.league !== count) ||
    !plain(template.name,100) || !Array.isArray(template.players)) return null;
  const selected = template.players.filter(p => p?.side === unit(side));
  if (selected.length !== count) return null;
  try { return layoutPlayers(selected, side, count, true); }
  catch (error) {
    if (error.code?.startsWith('formation.')) return null;
    throw error;
  }
}

export function formationCatalog({side = 'defense', count = 11, formations = []} = {}) {
  const presets = presetsFor(side, count);
  const saved = [...savedTemplates(formations).values()].filter(item => savedPlayers(item, side, count))
    .map(({id,name}) => ({id,name}));
  const grouping = count === 5 ? 'Rusher-underneath-deep counts, e.g. 1-2-2. Alignment only.'
    : 'DL-LB-DB, or DL-LB with DB inferred. Use all three counts to disambiguate reduced formats.';
  return {side, count, presets, saved, ...(side === 'defense' ? {grouping} : {})};
}

const coordinate = value => Number.isFinite(value) && value >= 0 && value <= 100;
function layoutPlayers(points, side, count, saved) {
  if (!Array.isArray(points) || points.length !== count)
    reject('count', 'Supply exactly ' + count + ' markers on the selected side.');
  const players = [];
  for (const point of points) {
    if (!point || !plain(point.label,10) || !coordinate(point.x) || !coordinate(point.y) ||
      (!saved && Object.keys(point).some(key => !['label','x','y'].includes(key))))
      reject('alignment', 'Each slot needs only a label (1–10 characters) and numeric x, y in 0–100.');

    // Saved templates can contain opponents, private assignments and old IDs.
    // Only accept the target unit’s geometry, labels and display style.
    const marker = formationMarker(point.label.trim(), point.x, point.y, unit(side));
    // Saved diagrams can intentionally have tight spacing, but not stacked markers.
    if (players.some(p => saved ? Math.hypot(p.x - point.x, p.y - point.y) < .01 : overlaps(marker,p)))
      reject('overlap', 'Markers overlap. Separate their x or y positions by at least five board units.');
    if (saved && typeof point.color === 'string' && /^#[0-9a-f]{6}$/i.test(point.color)) marker.color = point.color;
    if (saved && ['circle','square','triangle'].includes(point.shape)) marker.shape = point.shape;
    players.push(marker);
  }
  return players;
}

// Center each row. Leave at least one 54 px hit area between markers even
// with twelve in one row. Corners stay wide and safeties stay deep.
function row(size, y, width, label) {
  return Array.from({length:size}, (_, i) => {
    const x = size === 1 ? 50 : 50 + width * (i / (size - 1) - .5);
    return formationMarker(label(i), Math.round(x * 100) / 100, y, 'defense');
  });
}

function groupedPlayers([line, backers, backs], count) {
  if (count === 5) return [
    ...row(line, 49, 44, () => 'R'),
    ...row(backers, 57, 62, i => backers === 1 ? 'DB' : i === 0 ? 'LCB' : i === backers - 1 ? 'RCB' : 'DB'),
    ...row(backs, 31, 50, i => backs === 1 ? 'S' : i === 0 ? 'SS' : i === backs - 1 ? 'FS' : 'DB'),
  ];
  // A fully spelled-out preset uses exactly the same spots as its short name.
  // The historical Dime template lists a nickel back before its lone LB.
  if (count >= 11) for (const [preset,[dl,lb]] of fronts) {
    if (line !== dl || backers !== lb) continue;
    const players = formationMarkers(preset, count, 'defense');
    if (preset === 'Dime') [players[4],players[5]] = [players[5],players[4]];
    return players;
  }
  const deep = backs === 1 ? 1 : Math.min(2, Math.max(0, backs - 2));
  const extra = Math.max(0, backs - 4);
  return [
    ...row(line, 57, Math.min(64, Math.max(18, (line - 1) * 10)), i => {
      if (i === (line - 1) / 2) return 'NT';
      return i === 0 || i === line - 1 ? 'DE' : 'DT';
    }),
    ...row(backers, 46, Math.min(64, (backers - 1) * 14), i => {
      if (i === (backers - 1) / 2) return 'MLB';
      return backers > 2 && (i === 0 || i === backers - 1) ? 'OLB' : 'ILB';
    }),
    ...row(Math.min(2, backs - deep), 52, 72, () => 'CB'),
    ...(extra === 1 ? [formationMarker('NB', 75, 38, 'defense')] :
      row(extra, 38, 52, i => i === extra - 1 ? 'NB' : 'DB')),
    ...row(deep, 29, 30, i => i === deep - 1 ? 'FS' : 'SS'),
  ];
}

function groupedFormation(name, count) {
  if (!/^(?:0|[1-9]\d?)(?:–(?:0|[1-9]\d?)){1,2}$/.test(name))
    reject('name', 'Unknown alignment. Choose an existing preset, numeric groups, a saved formationId or explicit alignment slots.');
  const groups = name.split('–').map(Number);
  if (groups.length === 2) {
    if (count === 5 || fronts.has(name))
      reject('format', 'Use three explicit counts for this format or a listed preset.');
    groups.push(count - groups[0] - groups[1]);
  }
  if (groups[2] < 0 || groups[0] + groups[1] + groups[2] !== count)
    reject('count', 'Formation groups must total ' + count + ' players.');
  const players = groupedPlayers(groups, count);
  return {name, source:'grouped', players, ...(count === 5 ? {} : {groups})};
}

// Measure the actual marker bodies in the 964 × 760 field, not their larger
// selection rings. A 30 px rounded square consists of an 18 px square plus a
// 6 px radius. Newly generated slots are either squares or 17 px circles.
function overlaps(marker, other) {
  const x = Math.abs(marker.x - other.x) * 9.64;
  const y = (marker.y - other.y) * 7.6;
  const inset = marker.shape === 'square' ? 9 : 0;
  const radius = marker.shape === 'square' ? 6 : 17;
  if (other.shape === 'triangle') {
    // A user-drawn opponent can be a triangle with tip (0,-20) and base
    // (±21,15). Compare with the nearer edge after subtracting the square.
    const dx = Math.max(0, x - inset), dy = y + inset + 20;
    if (dy >= 35) return Math.hypot(Math.max(0, dx - 21), Math.max(0, y - inset - 15)) < radius;
    if (35 * dx <= 21 * dy) return true;
    const t = Math.max(0, Math.min(1, (dx * 21 + dy * 35) / (21 ** 2 + 35 ** 2)));
    return Math.hypot(dx - t * 21, dy - t * 35) < radius;
  }
  const span = inset + (other.shape === 'square' ? 9 : 0);
  const gap = Math.hypot(Math.max(0, x - span), Math.max(0, Math.abs(y) - span));
  return gap < radius + (other.shape === 'square' ? 6 : 17);
}

function placeGenerated(layout, opponents) {
  const {players} = layout;
  const side = players[0].side;
  const other = opponents.filter(p => p.side !== side);
  const blocked = slots => slots.some(p => other.some(q => overlaps(p,q)));
  if (!other.length || !blocked(players)) return layout;
  // Move the whole unit, never individual slots or existing opponents. Keep
  // the offensive line on the LOS. Prefer depth, then the smallest lateral move.
  const direction = side === 'defense' ? -1 : players.some(p => p.y === SCRIMMAGE_Y) ? 0 : 1;
  const offsets = [];
  const depth = Math.min(...players.map(p => direction < 0 ? p.y : 100 - p.y));
  if (direction) for (let step = 1; step <= depth; step++) offsets.push([0,step * direction]);
  const left = Math.min(...players.map(p => p.x)), right = Math.min(...players.map(p => 100 - p.x));
  for (let step = 1; step <= Math.max(left,right); step++) {
    if (step <= left) offsets.push([-step,0]);
    if (step <= right) offsets.push([step,0]);
  }
  for (const [x,y] of offsets) {
    const shifted = players.map(p => ({...p, x:p.x+x, y:p.y+y}));
    if (!blocked(shifted)) return {...layout, players:shifted, offset:{x,y}};
  }
  reject('overlap', 'No room for the whole formation. Move the overlapping opponents or provide explicit slots.');
}

/** Resolve one source into identity-free geometry. No board writes, ID generation
 * or fallback to a different side, formation or league take place here. */
export function compileFormation(spec, {side = 'defense', count = 11, formations = [], opponents = []} = {}) {
  const presets = presetsFor(side, count);
  if (['formation','formationId','alignment'].filter(key => spec?.[key] !== undefined).length !== 1)
    reject('format', 'Choose exactly one of formation, formationId or alignment.');
  if (spec.formationId !== undefined) {
    const template = savedTemplates(formations).get(spec.formationId);
    const players = savedPlayers(template, side, count);
    if (!players) reject('saved', 'Choose a saved formationId for the selected side and team size.');
    return {name:template.name, source:'saved', players};
  }
  if (spec.alignment !== undefined) {
    const alignment = spec.alignment;
    if (!plain(alignment?.name,100) || Object.keys(alignment).some(key => !['name','players'].includes(key)))
      reject('alignment', 'Supply an alignment with a short name and a players array.');
    return {name:alignment.name.trim(), source:'custom', players:layoutPlayers(alignment.players, side, count, false)};
  }
  // These two old offense presets have flag equivalents. Only apply this
  // compatibility rule to built-ins, never to a saved name or unknown offense.
  const requested = normalizeFormationName(spec.formation);
  const name = side === 'offense' && count === 5 && ['Gun Trips','Gun Doubles'].includes(requested)
    ? resolveFormation(requested,side,count) : requested;
  if (!presets.includes(name) || (side === 'defense' && reduced.has(count))) {
    if (side === 'defense') return placeGenerated(groupedFormation(name, count), opponents);
    reject('name', 'Choose a built-in preset on this side, an existing saved formationId or explicit alignment slots.');
  }
  const [line, backers] = fronts.get(name) || [];
  return placeGenerated({name, source:'preset', players:formationMarkers(name, count, unit(side)),
    ...(line ? {groups:[line,backers,count - line - backers]} : {})}, opponents);
}
