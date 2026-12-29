import { blockContacts, blockRouteAtPositions, coverageRoutes } from './defense-impact.js';
export { blockRouteAtPositions };
import { sampledRoute } from './field-metrics.js';
export { cubicSegments, sampledRoute } from './field-metrics.js';
import { array, choice, fail, id, text, uid, unique } from './model-values.js';
import { appendDepthGroups, defaultDepthChart, validateDepthChart } from './depth-model.js';
import { BUILT_IN_FORMATIONS, DEFENSE_FORMATIONS, LEAGUE_SIZES, defaultCategoryFor, defaultPersonnelFor, resolveFormation } from './game-formats.js';
export { uid };

export const VERSION = 1;
export const STORAGE_KEY = 'playbook-studio:v1';
export const BOOKS = { offense: '进攻', defense: '防守', special: '特勤' };
export const COLORS = { offense: '#ffdc42', defense: '#c4a5f5', route: '#ffdc42', pass: '#ffd166', zone: '#88bfff' };
export const clone = value => JSON.parse(JSON.stringify(value));
export const clamp = (n, min = 0, max = 100) => Math.max(min, Math.min(max, n));
export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const colorOK = value => /^#[0-9a-f]{6}$/i.test(value);

export const formationMarker = (label, x, y, side = 'offense') => ({ label, x, y, side, name: '', color: COLORS[side], shape: side === 'defense' ? 'square' : 'circle' });
export const FORMATIONS = BUILT_IN_FORMATIONS;

const flag5Points = {
  'Flag 5 Spread': [['C', 50, 67], ['QB', 50, 79], ['X', 16, 67], ['Y', 34, 70], ['Z', 84, 67]],
  'Flag 5 Trips': [['C', 50, 67], ['QB', 50, 79], ['X', 68, 67], ['Y', 77, 72], ['Z', 88, 67]],
  'Flag 5 Bunch': [['C', 50, 67], ['QB', 50, 79], ['X', 70, 69], ['Y', 77, 74], ['Z', 84, 69]],
  'Flag 5 Zone': [['R', 50, 49], ['LCB', 20, 49], ['RCB', 80, 49], ['S', 38, 31], ['DB', 64, 31]],
  'Flag 5 Man': [['R', 50, 49], ['LCB', 18, 57], ['RCB', 82, 57], ['S', 36, 55], ['DB', 64, 55]],
};

export function formationPlayers(formation = 'Gun Trips', count = 11, side) {
  return formationMarkers(formation, count, side).map(marker => ({ id: uid(), ...marker }));
}

// Preset geometry has no identity. The editor or a preview transaction assigns
// fresh IDs only after choosing which side and layout to place.
export function formationMarkers(formation = 'Gun Trips', count = 11, side) {
  // Low-level callers may create partial diagrams; selectable league formats
  // remain the explicit shared list used by workspace and command validation.
  if (!Number.isInteger(count) || count < 1 || count > 12) fail('不支持的人数制');
  const defense = side === 'defense' || DEFENSE_FORMATIONS.includes(formation);
  formation = resolveFormation(formation, defense ? 'defense' : 'offense', count);
  if (count === 5) {
    const points = flag5Points[formation] || flag5Points[defense ? 'Flag 5 Zone' : 'Flag 5 Spread'];
    return points.map(p => formationMarker(...p, defense ? 'defense' : 'offense'));
  }
  let points;
  if (defense) {
    points = formation === '3–4'
      ? [['LE', 40, 57], ['NT', 50, 57], ['RE', 60, 57], ['OLB', 29, 53], ['MLB', 44, 48], ['MLB', 56, 48], ['OLB', 71, 53], ['CB', 15, 52], ['CB', 86, 52], ['SS', 37, 34], ['FS', 64, 29]]
      : [['DE', 34, 57], ['DT', 45, 57], ['DT', 56, 57], ['DE', 67, 57], ['W', 36, 46], ['M', 51, 46], ['S', 65, 46], ['CB', 14, 53], ['CB', 86, 53], ['SS', 35, 31], ['FS', 66, 29]];
    if (formation === 'Nickel') points[6] = ['NB', 75, 45];
    if (formation === 'Dime') { points[4] = ['NB', 28, 47]; points[5] = ['M', 50, 46]; points[6] = ['DB', 74, 47]; points[9] = ['SS', 36, 30]; points[10] = ['FS', 64, 30]; }
  } else {
    points = [['LT', 40, 67], ['LG', 45, 67], ['C', 50, 67], ['RG', 55, 67], ['RT', 60, 67], ['QB', 50, 77], ['RB', 60, 79], ['X', 13, 67], ['Y', 72, 70], ['Z', 87, 67], ['H', 80, 73]];
    if (formation === 'Gun Doubles') { points[8] = ['Y', 26, 70]; points[10] = ['H', 73, 70]; }
    if (formation === 'Gun Empty') { points[6] = ['RB', 22, 70]; points[7] = ['X', 11, 67]; points[8] = ['Y', 33, 70]; points[9] = ['Z', 89, 67]; points[10] = ['H', 75, 70]; }
    if (formation === 'I Formation') { points[5] = ['QB', 50, 71]; points[6] = ['RB', 50, 85]; points[8] = ['TE', 66, 67]; points[10] = ['FB', 50, 78]; }
    if (formation === 'Singleback') { points[5] = ['QB', 50, 71]; points[6] = ['RB', 50, 83]; points[8] = ['TE', 66, 67]; points[10] = ['H', 25, 70]; }
    if (formation === 'Pistol') { points[5] = ['QB', 50, 75]; points[6] = ['RB', 50, 83]; points[8] = ['TE', 66, 67]; points[10] = ['H', 26, 70]; }
    if (formation === 'Field Goal') { points[5] = ['H', 50, 80]; points[6] = ['K', 62, 88]; points[7] = ['LE', 27, 67]; points[8] = ['TE', 67, 67]; points[9] = ['RE', 73, 67]; points[10] = ['TE', 33, 67]; }
    if (formation === 'Punt') {
      points = [['LT', 40, 67], ['LG', 45, 67], ['C', 50, 67], ['RG', 55, 67], ['RT', 60, 67], ['P', 50, 88], ['PP', 55, 76], ['X', 12, 67], ['LW', 34, 69], ['Z', 88, 67], ['RW', 66, 69]];
    }
    if (formation === 'Kickoff') {
      points = [['L2', 24, 72], ['L4', 41, 72], ['L5', 46, 72], ['R5', 54, 72], ['R4', 59, 72], ['K', 50, 82], ['R2', 76, 72], ['L1', 14, 72], ['L3', 33, 72], ['R1', 86, 72], ['R3', 67, 72]];
    }
    if (formation === 'Kick Return') {
      points = [['LT', 32, 52], ['LG', 41, 52], ['C', 50, 52], ['RG', 59, 52], ['RT', 68, 52], ['LR', 42, 88], ['RR', 58, 88], ['LE', 18, 55], ['LUB', 42, 70], ['RE', 82, 55], ['RUB', 58, 70]];
    }
  }
  // In reduced-player leagues, retain skill positions rather than only linemen.
  const order = defense ? [0, 1, 3, 5, 7, 8, 9, 10, 2, 4, 6] : [2, 5, 6, 7, 9, 8, 10, 0, 4, 1, 3];
  const chosen = count < 11 ? order.slice(0, count).map(i => points[i]) : points;
  const result = chosen.map(p => formationMarker(...p, defense ? 'defense' : 'offense'));
  if (count === 12) {
    // In Gun Empty the split back occupies the usual W slot. Stagger W
    // between RB and Y so all three remain visible and individually selectable.
    const extra = defense ? formationMarker('DB', 50, 22, 'defense')
      : formation === 'Gun Empty' ? formationMarker('W', 27.5, 75) : formationMarker('W', 20, 72);
    result.push(extra);
  }
  return result;
}

export function defaultBallHolder(players) {
  for (const role of ['QB', 'RB', 'H', 'P', 'K', 'LR', 'KR']) {
    const match = players.find(player => player.side === 'offense' && player.label === role);
    if (match) return match.id;
  }
  return players.find(player => player.side === 'offense')?.id ?? '';
}

export function setBallHolder(play, holderId, explicit = false) {
  const { ball } = play;
  ball.holderId = holderId;
  delete ball.unconfirmedHolderId;
  delete ball.holderConfirmed;
  if (explicit && play.players.some(player => player.id === holderId && player.side === 'defense')) {
    ball.holderConfirmed = true;
  }
  if (!holderId || holderId === ball.receiverId) ball.receiverId = '';
}

export function makePlay({ title = '新战术', formation = 'Gun Trips', book = 'offense', count = 11, category } = {}) {
  formation = resolveFormation(formation, book, count);
  const players = formationPlayers(formation, count, book === 'defense' ? 'defense' : 'offense');
  const resolvedCategory = typeof category === 'string' && category.trim() ? category.trim().slice(0, 60) : defaultCategoryFor(book, formation, 'zh-CN');
  const personnel = defaultPersonnelFor(book, formation, count, 'zh-CN');
  return { id: uid(), title, book, formation, ...(LEAGUE_SIZES.includes(count) ? { league: count } : {}), category: resolvedCategory, personnel, notes: '', favorite: false, players, routes: [], zones: [], annotations: [], ball: { holderId: defaultBallHolder(players), receiverId: '', passAt: 2, arriveAt: 3 }, createdAt: new Date().toISOString() };
}

export function addRoute(play, label, waypoints, kind = 'route', options = {}) {
  const p = play.players.find(p => p.label === label);
  if (!p) return;
  play.routes.push({ id: uid(), playerId: p.id, points: [{ x: p.x, y: p.y }, ...waypoints.map(([x, y]) => ({ x, y }))], kind, color: kind === 'pass' ? COLORS.pass : p.color, smooth: false, endCap: kind === 'block' ? 'bar' : 'arrow', delay: 0, duration: kind === 'block' ? 2 : 4, optional: false, ...options });
}

function starterDefenses() {
  const cover3 = makePlay({ title: 'Cover 3 · 三深区', formation: '4–3', book: 'defense' });
  cover3.favorite = true;
  for (const [label, x, y] of [['CB', 14, 27], ['FS', 50, 20], ['SS', 80, 27], ['W', 25, 49], ['M', 48, 46], ['S', 72, 49]]) {
    const p = cover3.players.find(p => p.label === label && !cover3.routes.some(r => r.playerId === p.id));
    if (p) { cover3.routes.push({ id: uid(), playerId: p.id, points: [{ x: p.x, y: p.y }, { x, y }], kind: 'route', color: '#88bfff', smooth: false, endCap: 'arrow', delay: 0, duration: 3, optional: false }); cover3.zones.push({ id: uid(), coverageRouteId:cover3.routes.at(-1).id, x, y, rx: label === 'CB' || label === 'FS' || label === 'SS' ? 16 : 12, ry: 12, color: '#88bfff', label: label === 'CB' || label === 'FS' || label === 'SS' ? 'DEEP ⅓' : 'UNDER' }); }
  }
  cover3.notes = '三名防守者负责纵深，各守三分之一；下层覆盖者保护短传区域。示例区域仅作教学示意。';
  const blitz = makePlay({ title: 'Nickel Blitz · 槽位冲传', formation: 'Nickel', book: 'defense' }); blitz.category = '冲传';
  addRoute(blitz, 'NB', [[68, 64], [53, 77]], 'route', { color: '#ffd166', duration: 3 });
  for (const label of ['DE', 'DT', 'M']) { const p = blitz.players.find(p => p.label === label); addRoute(blitz, label, [[p.x, 75]], 'route', { duration: 3 }); }
  return [cover3, blitz];
}

function defenseDiagramKey(play) {
  const order = new Map(play.players.map((player, index) => [player.id, index]));
  return JSON.stringify([
    play.formation, play.players.map(p => [p.label, p.side, p.x, p.y]),
    (play.routes || []).map(r => [order.get(r.playerId), r.kind, r.optional, r.smooth, r.delay, r.duration,
      r.points.map(p => [p.x, p.y])]),
    (play.zones || []).map(z => [z.x, z.y, z.rx, z.ry, z.label]),
    (play.annotations || []).map(a => [a.x, a.y, a.text]),
  ]);
}

let starterDefenseKeys;
export function normalizePlayBall(play) {
  const { holderId, passAt, arriveAt, holderConfirmed, unconfirmedHolderId } = play.ball;
  const receiverId = play.ball.receiverId || '';
  const ball = { holderId, receiverId, passAt, arriveAt };
  if (holderId && holderConfirmed === true) return { ...ball, holderConfirmed: true };
  if (!holderId && unconfirmedHolderId && play.players.some(p => p.id === unconfirmedHolderId)) {
    return { ...ball, unconfirmedHolderId };
  }
  // Old Cover 3 and Nickel Blitz seeds pointed to the first DE as a fallback.
  // Match their actual geometry before marking the old ID for coach confirmation.
  if (holderId && !receiverId && passAt === 2 && arriveAt === 3 && play.book === 'defense'
      && holderId === play.players[0]?.id && play.players.length === 11 && play.players.every(p => p.side === 'defense')) {
    starterDefenseKeys ??= new Set(starterDefenses().map(defenseDiagramKey));
    if (starterDefenseKeys.has(defenseDiagramKey(play))) return { ...ball, holderId: '', unconfirmedHolderId: holderId };
  }
  return ball;
}

export function starterWorkspace({ demoDepth = false } = {}) {
  const mesh = makePlay({ title: 'Mesh · 浅交叉', formation: 'Gun Trips' });
  mesh.notes = 'Y 与 H 在防守前方交叉，保持 4–6 码深度，避免相撞。\nQB：先读 Y，再看 RB 的外摆；X 拉深牵制安全卫。\n这是一组教学示例，需根据球队能力调整时序。';
  mesh.favorite = true;
  addRoute(mesh, 'X', [[13, 18]]);
  addRoute(mesh, 'Y', [[66, 58], [30, 58]], 'route', { color: '#ffd166', delay: .2, duration: 4.2 });
  addRoute(mesh, 'H', [[68, 52], [24, 52]], 'route', { duration: 4.5 });
  addRoute(mesh, 'Z', [[87, 39], [74, 27]]);
  addRoute(mesh, 'RB', [[66, 73], [91, 60]], 'route', { smooth: true, duration: 3 });
  ['LT', 'LG', 'C', 'RG', 'RT'].forEach(label => { const p = mesh.players.find(p => p.label === label); addRoute(mesh, label, [[p.x, 61]], 'block'); });
  mesh.ball.receiverId = mesh.players.find(p => p.label === 'Y').id;
  const verticals = makePlay({ title: 'Four Verticals · 四纵深', formation: 'Gun Doubles' });
  for (const label of ['X', 'Y', 'Z', 'H']) { const p = verticals.players.find(p => p.label === label); addRoute(verticals, label, [[p.x, 16]], 'route', { duration: 4.8 }); }
  addRoute(verticals, 'RB', [[61, 62], [82, 58]], 'route', { smooth: true });
  verticals.notes = '外侧接球手纵向拉伸防线，内侧走 seam。观察单高位/双高位安全卫，再决定落点。';
  const flood = makePlay({ title: 'Flood · 右侧三层', formation: 'Gun Trips' });
  addRoute(flood, 'Z', [[87, 17]]); addRoute(flood, 'Y', [[72, 44], [94, 44]]); addRoute(flood, 'RB', [[65, 73], [92, 63]], 'route', { smooth: true }); addRoute(flood, 'X', [[13, 35], [60, 35]]);
  flood.notes = '右侧形成深、中、短三层落点。QB 按深到浅阅读同一侧覆盖。';
  const slants = makePlay({ title: 'Slants · 快速斜插', formation: 'Gun Doubles' });
  addRoute(slants, 'X', [[13, 59], [37, 35]]); addRoute(slants, 'Z', [[87, 59], [62, 35]]); addRoute(slants, 'H', [[73, 53], [85, 48]]); addRoute(slants, 'Y', [[26, 53], [40, 48]]);
  const zone = makePlay({ title: 'Inside Zone · 内侧区域跑', formation: 'Singleback' });
  zone.category = '跑球'; addRoute(zone, 'RB', [[50, 72], [57, 55], [57, 35]], 'route', { smooth: true });
  for (const label of ['LT', 'LG', 'C', 'RG', 'RT']) { const p = zone.players.find(p => p.label === label); addRoute(zone, label, [[p.x + 3, 58]], 'block'); }
  zone.ball.holderId = zone.players.find(p => p.label === 'RB').id;
  const [cover3, blitz] = starterDefenses();
  const goal = makePlay({ title: 'Field Goal · 射门保护', formation: 'Field Goal', book: 'special' }); goal.category = '射门'; goal.personnel = 'Field Goal Unit';
  addRoute(goal, 'K', [[53, 80]], 'route', { duration: 2 }); goal.ball.holderId = goal.players.find(p => p.label === 'H').id;
  const roster = [{ id: uid(), name: 'TIM', number: '12', position: 'QB' }, { id: uid(), name: 'Alex', number: '10', position: 'WR' }, { id: uid(), name: 'Chris', number: '22', position: 'RB' }];
  const depthChart = defaultDepthChart();
  if (demoDepth) {
    for (const [number, name, position] of [
      ['8', 'Casey', 'QB'], ['85', 'Morgan', 'TE'], ['16', 'Drew', 'WR/K'], ['11', 'Jules', 'WR'],
      ['72', 'Lane', 'LT'], ['66', 'Reese', 'LG'], ['53', 'Robin', 'C'], ['64', 'Blair', 'RG'], ['77', 'Quinn', 'RT']
    ]) roster.push({ id: uid(), number, name, position });
    const spread = {
      QB: ['12', '8'], X: ['10'], H: ['22'], Y: ['85'], F: ['16'], Z: ['11'],
      LT: ['72'], LG: ['66'], C: ['53'], RG: ['64'], RT: ['77']
    };
    const lineups = {
      spread,
      bunch: { ...spread, F: ['85'], Y: ['16'] },
      kickoff: { L1: ['10'], 'L2 Contain': ['22'], K: ['16'], 'R2 Contain': ['85'], R1: ['11'] }
    };
    const ids = new Map(roster.map(player => [player.number, player.id]));
    for (const group of depthChart.groups) {
      const lineup = lineups[group.id];
      if (!lineup) continue;
      for (const slot of group.slots) {
        slot.playerIds = (lineup[slot.label] || []).map(number => ids.get(number));
      }
    }
  }
  return { team: { name: '我的球队', subtitle: '2026 赛季', accent: '#9aa3ad' }, plays: [mesh, verticals, flood, slants, zone, cover3, blitz, goal], roster, depthChart, formations: [], settings: { league: 11, fieldTheme: 'dark', showGrid: true, showNames: false } };
}

export function mirrorPlay(play) {
  return mirrorPlayInPlace(clone(play));
}

// Command groups already own a detached draft. Only coordinates change,
// so any assignment being tracked within the group keeps its identity.
export function mirrorPlayInPlace(p) {
  p.players.forEach(v => { v.x = 100 - v.x; });
  p.routes.forEach(r => r.points.forEach(v => { v.x = 100 - v.x; }));
  p.zones.forEach(v => { v.x = 100 - v.x; });
  p.annotations.forEach(v => { v.x = 100 - v.x; });
  return p;
}

// Keep the fallback for a moving opponent at the last visible contact.
// Restoring the drag origin must also restore the exact saved waypoints.
export function prepareBlockTargetMove(play, selected) {
  const linked = play.routes.filter(r => r.kind === 'block' && r.blockTargets?.some(id => selected.has(id)))
    .map(route => ({route, points:route.points.slice()}));
  if (!linked.length) return;
  const players = new Map(play.players.map(p => [p.id,p]));
  return (moved = true) => {
    for (const {route,points} of linked) {
      const side = players.get(route.playerId)?.side;
      const opponent = id => players.get(id)?.side !== side ? players.get(id) : null;
      const next = moved ? blockRouteAtPositions(route,opponent).points : points;
      route.blockTargets.forEach((id,i) => {
        if (selected.has(id)) route.points[i+1] = next[i+1];
      });
    }
  };
}

// All offsets are relative to the same starting position, including after a
// drag reverses at the field edge. The caller owns the play being translated.
export function preparePlayerTranslation(play, ids) {
  const selected = new Set(ids);
  const players = play.players.filter(player => selected.has(player.id));
  const routes = play.routes.filter(route => selected.has(route.playerId));
  const paths = new Set(routes.map(r => r.id));
  const zones = (play.zones || []).filter(z => paths.has(z.coverageRouteId));
  const followTargets = prepareBlockTargetMove(play,selected);
  const movingPoints = routes.flatMap(route => route.points.filter((_,i) => !i || !route.blockTargets?.[i-1]));
  const origins = [...players, ...zones, ...movingPoints].map(point => ({ point, x: point.x, y: point.y }));
  const left = -Math.min(...origins.map(p => p.x)), right = 100 - Math.max(...origins.map(p => p.x));
  const top = -Math.min(...origins.map(p => p.y)), bottom = 100 - Math.max(...origins.map(p => p.y));
  const intents = routes.filter(route => route.intent).map(route => ({ route, intent: route.intent }));
  return (dx, dy) => {
    const x = clamp(dx, left, right), y = clamp(dy, top, bottom);
    for (const origin of origins) {
      origin.point.x = origin.x + x;
      origin.point.y = origin.y + y;
    }
    followTargets?.(Boolean(x || y));
    for (const entry of intents) {
      if (x || y) delete entry.route.intent;
      else entry.route.intent = entry.intent;
    }
    return { x, y };
  };
}

export function movePlayer(play, id, x, y) {
  const player = play.players.find(p => p.id === id);
  if (player) preparePlayerTranslation(play, [id])(x - player.x, y - player.y);
}

function measurePath(points) {
  // A normalized field is wider than it is tall on screen. Account for scale.
  const lengths = points.slice(1).map((p, i) => Math.hypot((p.x - points[i].x) * 9.64, (p.y - points[i].y) * 7.6));
  return { lengths, total: lengths.reduce((a, b) => a + b, 0) };
}
export function pointAlong(points, ratio, measurement) {
  if (!points.length) return { x: 50, y: 50 };
  if (points.length === 1) return { ...points[0] };
  if (ratio <= 0) return { ...points[0] };
  if (ratio >= 1) return { ...points.at(-1) };
  const { lengths, total } = measurement || measurePath(points);
  if (!total) return { ...points[0] };
  let distance = clamp(ratio, 0, 1) * total;
  for (let i = 0; i < lengths.length; i++) {
    if (distance <= lengths[i] || i === lengths.length - 1) {
      const t = lengths[i] ? distance / lengths[i] : 0;
      return { x: points[i].x + (points[i + 1].x - points[i].x) * t, y: points[i].y + (points[i + 1].y - points[i].y) * t };
    }
    distance -= lengths[i];
  }
  return { ...points.at(-1) };
}
// A climb block uses each editable waypoint as a contact, with a short hold
// before releasing to the next defender. Ordinary block routes keep their timing.
export function blockContact(route, time) {
  if (!route.stagedBlock || route.kind !== 'block') return null;
  const count = route.points.length - 1;
  const elapsed = (time - route.delay) / route.duration;
  const phase = clamp(elapsed, 0, 1) * count;
  const index = Math.min(count - 1, Math.floor(phase));
  const travel = .72;
  const fraction = clamp((phase - index) / travel, 0, 1);
  const contactAge = (elapsed * count - index - travel) * route.duration / count;
  const impact = contactAge < 0 ? 0 : Math.max(0, 1 - contactAge / .55);
  return { index, fraction, impact };
}

// Resolve contacts against the defender's current position while retaining the
// stored waypoints as a fallback for old plays or a removed target.
export function dynamicBlockRoute(play, route, time, visiting = new Set(), cache) {
  if (route.kind !== 'block' || !route.blockTargets?.length) return route;
  return blockRouteAtPositions(route, id => {
    const target = play.players.find(player => player.id === id);
    return target && !visiting.has(id) ? animatedPlayer(play, target, time, visiting, cache) : null;
  });
}

// A route scheduled at 0.3 s may follow a motion starting at 0.1 s and
// lasting 0.2 s. Use exactly the same instant at the transition.
export function snapToMotionEnd(delay, motion) {
  if (!motion) return delay;
  const end = motion.delay + motion.duration;
  return Number.isFinite(end) && end <= 10 && Math.abs(delay - end) < 1e-9 ? end : delay;
}

// Running routes carry their displacement. A block names contacts on the
// field, so changing the end of pre-snap motion moves only its anchor.
export function motionFollowerPoints(kind, points, anchor) {
  if (kind === 'block') return [{x:anchor.x,y:anchor.y}, ...points.slice(1)];
  const dx = anchor.x - points[0].x, dy = anchor.y - points[0].y;
  return points.map(point => ({ x: point.x + dx, y: point.y + dy }));
}

function movementRouteAt(routes, time) {
  const active = routes.find(r => r.kind === 'motion' && time < r.delay + r.duration);
  if (active) return active;
  const next = routes.find(r => r.kind === 'route') || routes.find(r => r.kind === 'block') || routes[0];
  if (next?.kind !== 'block') return next;
  // Earlier diagrams can have a block drawn from the original marker.
  // Keep them playable without rewriting an imported play during playback.
  const motion = routes.find(r => r.kind === 'motion');
  if (!motion) return next;
  const start = motion.points.at(-1), end = motion.delay + motion.duration;
  if (next.delay >= end && next.points[0].x === start.x && next.points[0].y === start.y) return next;
  return {...next, delay:Math.max(next.delay,end), points:motionFollowerPoints(next.kind,next.points,start)};
}

function fixedPath(cache, route) {
  let path = cache.paths.get(route);
  if (!path) {
    const samples = sampledRoute(route);
    path = { samples, measurement: measurePath(samples) };
    cache.paths.set(route, path);
  }
  return path;
}

// Invert pointAlong using the same sampled curve and scaled segment lengths.
// The positions are linear between these times, including pauses before a
// release. Dynamic contacts and discontinuous legacy paths need live samples.
function movementFrames(cache, player) {
  const routes = cache.routes.get(player.id) || [];
  const first = movementRouteAt(routes,0);
  if (!first) return [{time:0,x:player.x,y:player.y}];
  if (routes.filter(r=>r.kind==='motion').length>1) return null;
  const last = movementRouteAt(routes,Infinity);
  const origin = first.points[0], frames = [{time:0,x:origin.x,y:origin.y}];
  for (const route of first===last ? [first] : [first,last]) {
    const previous = frames.at(-1), start = route.points[0];
    if (route.stagedBlock || route.blockTargets?.some(Boolean) ||
      route.delay<previous.time || start.x!==previous.x || start.y!==previous.y) return null;
    if (route.delay>previous.time) frames.push({time:route.delay,x:start.x,y:start.y});
    const {samples,measurement:{lengths,total}} = fixedPath(cache,route);
    let distance = 0;
    for (let i=0;i<lengths.length;i++) {
      distance += lengths[i];
      const ratio = total ? distance/total : 1;
      const time = route.delay + ratio*route.duration;
      if (time>frames[frames.length-1].time) frames.push({time,x:samples[i+1].x,y:samples[i+1].y});
    }
  }
  return frames;
}

export function animatedPlayer(play, player, time, visiting = new Set(), cache) {
  if (visiting.has(player.id)) return { x: player.x, y: player.y };
  const next = new Set(visiting);
  next.add(player.id);
  const routes = cache ? cache.routes.get(player.id) || [] : play.routes.filter(r => r.playerId === player.id && !r.optional && r.kind !== 'pass');
  const route = movementRouteAt(routes, time);
  if (!route) return { x: player.x, y: player.y };
  if (time <= route.delay) return { ...route.points[0] };
  const currentRoute = dynamicBlockRoute(play, route, time, next, cache);
  const contact = blockContact(currentRoute, time);
  // Only stored paths have fixed geometry. A block that follows a defender
  // must be sampled again at the requested instant.
  const measured = cache && currentRoute === route ? fixedPath(cache, route) : null;
  const samples = measured?.samples || sampledRoute(currentRoute);
  if (contact) {
    const segments = (samples.length - 1) / (route.points.length - 1);
    const start = contact.index * segments;
    return pointAlong(samples.slice(start, start + segments + 1), contact.fraction);
  }
  return pointAlong(samples, (time - route.delay) / route.duration, measured?.measurement);
}
// Older plays can have several pass lines. Only the last active one is
// flown. Use the same selection when the coach retimes or retargets it.
export function activePassRoute(play) {
  return play.routes.findLast(r => r.kind === 'pass' && r.playerId === play.ball.holderId && !r.optional && r.points.length > 1);
}

// Keep the drawn pass's bends while anchoring release/catch to the actual players.
export function reanchorPassPoints(points, a, b) {
  const first = points[0], last = points.at(-1);
  return points.map((p,i) => {
    if (i === 0) return {x:a.x,y:a.y};
    if (i === points.length-1) return {x:b.x,y:b.y};
    const t = i / (points.length - 1);
    return { x: p.x + (a.x-first.x)*(1-t) + (b.x-last.x)*t, y: p.y + (a.y-first.y)*(1-t) + (b.y-last.y)*t };
  });
}

// Shared by the flight animation and the rehearsal path in both visual modes.
export function passFlightRoute(play, cache) {
  const holder = play.players.find(p => p.id === play.ball.holderId);
  const receiver = play.players.find(p => p.id === play.ball.receiverId);
  if (!holder || !receiver) return null;
  const route = activePassRoute(play);
  if (!route) return null;
  const a = animatedPlayer(play, holder, play.ball.passAt, undefined, cache);
  const b = animatedPlayer(play, receiver, play.ball.arriveAt, undefined, cache);
  return {...route,points:reanchorPassPoints(route.points,a,b)};
}
export function animatedBall(play, time, cache) {
  const holder = play.players.find(p => p.id === play.ball.holderId);
  if (!holder) return null;
  const receiver = play.players.find(p => p.id === play.ball.receiverId);
  if (!receiver || time <= play.ball.passAt) return animatedPlayer(play, holder, time, undefined, cache);
  if (time >= play.ball.arriveAt) return animatedPlayer(play, receiver, time, undefined, cache);
  const t = (time - play.ball.passAt) / (play.ball.arriveAt - play.ball.passAt);
  let flight = cache?.flight;
  if (!flight) {
    const route = passFlightRoute(play, cache);
    if (route) {
      const samples = sampledRoute(route);
      flight = { samples, measurement: cache ? measurePath(samples) : undefined };
    } else {
      flight = {
        a: animatedPlayer(play, holder, play.ball.passAt, undefined, cache),
        b: animatedPlayer(play, receiver, play.ball.arriveAt, undefined, cache),
      };
    }
    if (cache) cache.flight = flight;
  }
  if (flight.samples) return pointAlong(flight.samples, t, flight.measurement);
  const { a, b } = flight;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

// A sampler is owned by one immutable revision. Mutable editor callers use
// the eager functions above, including during uncommitted route manipulation.
export function createAnimationSampler(play) {
  const routes = new Map();
  for (const route of play.routes) {
    if (route.optional || route.kind === 'pass') continue;
    if (!routes.has(route.playerId)) routes.set(route.playerId, []);
    routes.get(route.playerId).push(route);
  }
  const cache = { routes, paths: new WeakMap(), flight: null };
  // Opening the lecture prepares the paths used before and after motion so
  // their first sample cannot stall the first moving frame. Extra historical
  // alternatives remain lazy and follow the same route selection rule.
  for (const candidates of routes.values()) {
    const active = new Set([movementRouteAt(candidates, 0), movementRouteAt(candidates, Infinity)]);
    for (const route of active) if (!route.blockTargets?.length) fixedPath(cache, route);
  }
  return {
    hasPlayerRoute: id => routes.has(id),
    movementFrames: player => movementFrames(cache,player),
    playerAt: (player, time) => animatedPlayer(play, player, time, undefined, cache),
    ballAt: time => animatedBall(play, time, cache),
  };
}
// A legacy block may still have a zero delay even when motion precedes it.
export function scheduledRouteEnd(route, motionEnd = 0) {
  const start = route.kind === 'block' ? Math.max(route.delay,motionEnd) : route.delay;
  return start + route.duration;
}
export function animationLength(play) {
  const releases = new Map();
  for (const route of play.routes) if (!route.optional && route.kind === 'motion')
    releases.set(route.playerId, route.delay + route.duration);
  let end = Math.max(6, play.ball.arriveAt);
  for (const route of play.routes) {
    if (route.optional) continue;
    end = Math.max(end,scheduledRouteEnd(route,releases.get(route.playerId)));
  }
  return end;
}

export function encodeWorkspace(data) { return JSON.stringify({ format: 'playbook-studio', version: VERSION, exportedAt: new Date().toISOString(), data }, null, 2); }

// A diagram can travel between teams. Keep the names shown on the markers,
// without adding another team's roster, formations or depth groups on import.
export function encodeSinglePlay({team, settings}, play) {
  const copy = clone(play);
  for (const marker of copy.players) delete marker.rosterId;
  return encodeWorkspace({team, settings, plays:[copy], roster:[], formations:[], depthChart:{groups:[]}});
}
const num = (v, min, max, name) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fail(`${name}超出范围`);
const col = v => colorOK(v) ? v : fail('颜色格式不正确');
export function validatePlayers(value) {
  return unique(array(value, 40, '球员').map(p => ({ id: id(p.id), label: text(p.label, 10, '位置名称'), ...(p.rosterId == null || p.rosterId === '' ? {} : { rosterId: id(p.rosterId) }), name: text(p.name ?? '', 80, '姓名'), x: num(p.x, 0, 100, '横坐标'), y: num(p.y, 0, 100, '纵坐标'), side: choice(p.side, ['offense', 'defense'], '球队'), color: col(p.color), shape: choice(p.shape, ['circle', 'square', 'triangle'], '图形') })), '球员');
}
export function validatePlay(p) {
  const diagramSource = p.diagramSource == null ? null : { ...validateReference(p.diagramSource), traceVersion: choice(p.diagramSource.traceVersion, [1], '识别版本') };
  const reference = p.reference == null ? null : validateReference(p.reference);
  if (reference && diagramSource) fail('战术不能同时为原图和可编辑版本');
  const players = validatePlayers(p.players); if (!players.length && !reference) fail('战术至少需要一个球员');
  if (reference && (players.length || p.routes?.length || p.zones?.length || p.annotations?.length)) fail('原图战术不能包含未经验证的可编辑坐标');
  const playerIds = new Set(players.map(p => p.id));
  const playersById = new Map(players.map(player => [player.id,player]));
  const routes = unique(array(p.routes, 100, '路线').map(r => {
    if (!playerIds.has(r.playerId)) fail('路线关联的球员不存在');
    const points = array(r.points, 200, '路线节点').map(v => ({ x: num(v.x, 0, 100, '节点横坐标'), y: num(v.y, 0, 100, '节点纵坐标') }));
    if (points.length < 2) fail('路线至少需要两个节点');
    const owner = playersById.get(r.playerId);
    const startsAtOwner = Math.hypot(points[0].x - owner.x, points[0].y - owner.y) <= .01;
    const motion = p.routes.find(m => m.playerId === r.playerId && m.kind === 'motion' && !m.optional && Array.isArray(m.points) && m.points.length > 1);
    const motionEnd = motion?.points.at(-1);
    const linked = r.kind !== 'motion' && motionEnd && Math.hypot(points[0].x - motionEnd.x, points[0].y - motionEnd.y) <= .01;
    const requestedDelay = num(r.delay, 0, 10, '启动延迟');
    const delay = linked ? snapToMotionEnd(requestedDelay,motion) : requestedDelay;
    const startsAfterMotion = linked && delay >= motion.delay + motion.duration;
    if (!startsAtOwner && !startsAfterMotion) fail('路线起点与球员位置不一致');
    let contacts;
    if (r.kind === 'block' && r.blockTargets != null) {
      const blockTargets = array(r.blockTargets, 199, '阻挡目标').map(target => target === null ? null : id(target));
      if (blockTargets.length !== points.length - 1 || blockTargets.includes(r.playerId)) fail('阻挡目标与路线不匹配');
      // Older exports can contain unavailable opponents. Preserve the
      // drawn path and expose each such leg for correction on the new board.
      const lostContacts = Array.isArray(r.lostContacts) ? r.lostContacts.slice(0,blockTargets.length)
        .filter(c => Number.isInteger(c?.index) && blockTargets[c.index]===null && typeof c.label==='string' && c.label.length<=10)
        .map(({index,label}) => ({index,label})) : [];
      contacts = blockContacts({playerId:r.playerId,blockTargets,lostContacts},playersById);
    }
    let intent;
    // Older editors could leave the run intent on a route converted to a different line type.
    if (r.kind === 'route' && r.intent != null) {
      intent = { concept: choice(r.intent.concept, ['slant','out','in','dig','curl','comeback','hitch','post','corner','go','fade','seam','flat','wheel','drag','screen'], '路线概念'), depthYards: num(r.intent.depthYards, .01, 40, '路线深度') };
      if (r.intent.breakTo != null) intent.breakTo = choice(r.intent.breakTo, ['inside', 'outside'], '路线折向');
    }
    return { id: id(r.id), playerId: r.playerId, points, kind: choice(r.kind, ['route', 'block', 'motion', 'pass'], '路线类型'), color: col(r.color), smooth: !!r.smooth, endCap: choice(r.endCap, ['arrow', 'bar', 'dot'], '路线终点'), delay, duration: num(r.duration, .2, 10, '路线时长'), optional: !!r.optional, ...(r.kind === 'block' && r.stagedBlock === true ? { stagedBlock: true } : {}), ...contacts, ...(intent ? { intent } : {}) };
  }), '路线');
  const coverage = coverageRoutes({players,routes});
  const zones = unique(array(p.zones, 60, '区域').map(z => {
    const zone = { id: id(z.id), x: num(z.x, 0, 100, '区域横坐标'), y: num(z.y, 0, 100, '区域纵坐标'), rx: num(z.rx, 1, 50, '区域半径'), ry: num(z.ry, 1, 50, '区域半径'), color: col(z.color), label: text(z.label, 80, '区域名称') };
    // Invalid or duplicate references must never make unrelated artwork
    // removable. Only trust a unique link at the actual coverage landmark.
    const end = coverage.get(z.coverageRouteId)?.points.at(-1);
    if (end && end.x === zone.x && end.y === zone.y) {
      zone.coverageRouteId = z.coverageRouteId;
      coverage.delete(z.coverageRouteId);
    }
    return zone;
  }), '区域');
  const annotations = unique(array(p.annotations, 100, '标注').map(a => ({ id: id(a.id), x: num(a.x, 0, 100, '标注横坐标'), y: num(a.y, 0, 100, '标注纵坐标'), text: text(a.text, 200, '标注内容') })), '标注');
  if (!p.ball || (p.ball.holderId !== '' && !playerIds.has(p.ball.holderId))
      || (p.ball.receiverId && (!p.ball.holderId || !playerIds.has(p.ball.receiverId)))
      || (reference && p.ball.receiverId !== '')) fail('持球人或接球人不存在');
  const passAt = num(p.ball.passAt, 0, 10, '传球时间'), arriveAt = num(p.ball.arriveAt, .1, 15, '接球时间');
  if (arriveAt <= passAt) fail('接球时间须晚于传球时间');
  return { id: id(p.id), title: text(p.title, 120, '战术名称'), book: choice(p.book, Object.keys(BOOKS), '战术本'), formation: text(p.formation, 100, '阵型'), ...(p.league === undefined ? {} : { league: choice(p.league, LEAGUE_SIZES, '人数') }), category: text(p.category, 60, '分类'), personnel: text(p.personnel, 80, '人员组'), notes: text(p.notes, 10000, '说明'), favorite: !!p.favorite, players, routes, zones, annotations, ball: normalizePlayBall(p), createdAt: text(p.createdAt || '', 100, '创建时间'), ...(reference ? { reference } : {}), ...(diagramSource ? { diagramSource } : {}) };
}
export function validateReference(r) {
  for (const key of ['provider', 'catalogId', 'team', 'game', 'sourceUrl', 'image']) text(r[key], 600, '战术来源');
  if (r.provider !== 'huddle.gg' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(r.team)) fail('战术来源无效');
  if (!new RegExp(`^${r.team}-[a-f0-9]{20}$`).test(r.catalogId)) fail('来源战术 ID 无效');
  if (!/^Madden \d{2}$/.test(r.game)) fail('游戏版本无效');
  if (!/^data\/huddle-art\/[a-f0-9]{20}\.jpg$/.test(r.image)) fail('原图路径无效');
  const version = r.game.split(' ')[1];
  if (!new RegExp(`^https://huddle\\.gg/${version}/playbooks/${r.team}-off/[a-z0-9-]+/[a-z0-9-]+/$`).test(r.sourceUrl)) fail('战术来源链接无效');
  return { provider: r.provider, catalogId: r.catalogId, team: r.team, game: r.game, sourceUrl: r.sourceUrl, image: r.image };
}
export function decodeWorkspace(raw) {
  if (typeof raw !== 'string' || raw.length > 5_000_000) fail('请导入 5 MB 以内的 JSON 文件');
  const parsed = JSON.parse(raw);
  if (parsed.format !== 'playbook-studio' || parsed.version !== VERSION || !parsed.data) fail('这不是支持的 Playbook Studio 战术本文件');
  const d = parsed.data;
  const plays = unique(array(d.plays, 500, '战术').map(validatePlay), '战术');
  if (!plays.length) fail('文件中没有战术');
  const team = { name: text(d.team.name, 80, '球队名称'), subtitle: text(d.team.subtitle, 80, '球队副标题'), accent: col(d.team.accent) };
  const roster = unique(array(d.roster, 200, '名单').map(r => ({ id: id(r.id), name: text(r.name, 80, '姓名'), number: text(r.number, 5, '号码'), position: text(r.position, 15, '位置') })), '名单');
  const formations = unique(array(d.formations, 100, '阵型模板').map(f => {
    const players = validatePlayers(f.players); if (!players.length) fail('阵型至少需要一个球员');
    return { id: id(f.id), name: text(f.name, 100, '模板名称'), book: choice(f.book, Object.keys(BOOKS), '模板类型'), ...(f.league === undefined ? {} : { league: choice(f.league, LEAGUE_SIZES, '人数') }), players };
  }), '模板');
  const settings = { league: choice(d.settings.league, LEAGUE_SIZES, '人数'), fieldTheme: choice(d.settings.fieldTheme, ['dark', 'light'], '球场主题'), showGrid: !!d.settings.showGrid, showNames: !!d.settings.showNames };
  const rosterById = new Map(roster.map(player => [player.id, player]));
  const depthChart = validateDepthChart(d.depthChart, rosterById, settings.league);
  // Earlier books stored only the name chosen from the player selector.
  const legacyNames = new Map();
  if (d.depthChart === undefined) {
    for (const player of roster) {
      if (player.name) legacyNames.set(player.name, legacyNames.has(player.name) ? null : player);
    }
  }
  for (const item of [...plays, ...formations]) {
    for (const marker of item.players) {
      const linked = marker.rosterId ? rosterById.get(marker.rosterId) : legacyNames.get(marker.name);
      if (linked) { marker.rosterId = linked.id; marker.name = linked.name; }
      else if (marker.rosterId) delete marker.rosterId;
    }
  }
  return { team, plays, roster, depthChart, formations, settings };
}

// Imported roster IDs must be remapped together with every lineup and diagram that uses them.
export function prepareWorkspaceAppend(current, imported) {
  const ids = new Map(imported.roster.map(player => [player.id, uid()]));
  const depthChart = appendDepthGroups(current.depthChart, imported.depthChart, ids);
  if (!depthChart) return null;
  const copyDiagram = item => {
    const copy = clone(item);
    copy.id = uid();
    for (const marker of copy.players) {
      if (marker.rosterId) marker.rosterId = ids.get(marker.rosterId);
    }
    return copy;
  };
  return {
    depthChart, plays: imported.plays.map(copyDiagram), formations: imported.formations.map(copyDiagram),
    roster: imported.roster.map(player => ({ ...player, id: ids.get(player.id) })),
  };
}

export class History {
  constructor(limit = 50) { this.limit = limit; this.past = []; this.future = []; }
  record(state) { this.past.push(clone(state)); if (this.past.length > this.limit) this.past.shift(); this.future = []; }
  undo(state) { if (!this.past.length) return null; this.future.push(clone(state)); return this.past.pop(); }
  redo(state) { if (!this.future.length) return null; this.past.push(clone(state)); return this.future.pop(); }
}
