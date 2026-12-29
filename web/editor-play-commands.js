import { syncAssignments, syncCoverage, updatedBlockPoints } from './defense-impact.js';
import { z } from './vendor/assistant-zod.js';
import { COLORS, clone, mirrorPlayInPlace, motionFollowerPoints, movePlayer, setBallHolder, snapToMotionEnd, uid } from './model.js';
import { spaceMaddenLine } from './madden-model.js';
import { linkRosterPlayer, personnelAssignments } from './board-personnel.js';
import { LEAGUE_SIZES, getPlayLeague } from './game-formats.js';
import { formationVariants, formationMode } from './formation-commands.js';
import { applyUnitFormation, defaultOpponentLayout } from './defense-formation.js';
import { movePlayerGroup, removePlayerGroup } from './player-group.js';

const id = z.string().min(1).max(100);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const coordinate = z.number().min(0).max(100);
const point = z.strictObject({ x: coordinate, y: coordinate });
const playerIds = z.array(id).min(1).max(40).refine(values=>new Set(values).size===values.length,'Choose each player only once.');
const points = z.array(point).min(2).max(200);
const side = z.enum(['offense', 'defense']);
const shape = z.enum(['circle', 'square', 'triangle']);
const routeKind = z.enum(['route', 'block', 'motion', 'pass']);
const count = z.union(LEAGUE_SIZES.map(value => z.literal(value)));
const playerFields = { label: z.string().max(10), name: z.string().max(80), x: coordinate, y: coordinate, side, color, shape, rosterId: z.string().max(100) };
const routeFields = { kind: routeKind, color, smooth: z.boolean(), endCap: z.enum(['arrow', 'bar', 'dot']), optional: z.boolean(), delay: z.number().min(0).max(10), duration: z.number().min(.2).max(10), points,
  blockTargets:z.array(id.nullable()).min(1).max(199).describe('For an existing block, one opponent ID or null per leg. Keep null for free movement. Set separately from geometry or kind changes.') };
const zoneFields = { x: coordinate, y: coordinate, rx: z.number().min(1).max(50), ry: z.number().min(1).max(50), color, label: z.string().max(80) };
const annotationFields = { x: coordinate, y: coordinate, text: z.string().max(200) };
const patch = fields => z.strictObject(fields).partial().refine(value => Object.keys(value).length > 0, 'An update must include at least one field.');
const bindings = {
  player_add:['add-player'],player_update:['player:props','field:drag-player'],object_remove:['delete-selection'],players_move:['field:drag-players','selection-nudge'],players_remove:['delete-selection'],
  route_add:['field:draw-route'],route_update:['route:props','field:drag-point'],zone_add:['field:draw-zone'],zone_update:['zone:props','field:drag-zone'],
  annotation_add:['create-text'],annotation_update:['annotation:props','field:drag-annotation'],ball_update:['ball:props'],play_update:['play:props','favorite'],
  play_mirror:['mirror'],formation_apply:['apply-formation'],opponents_set:['opponents'],line_space:['space-madden-line'],personnel_apply:['apply-personnel'],
};
const command = (id, schema, description, destructive = false) => ({ id, schema, description, destructive, undoable: true,uiBindings:bindings[id] || [] });

/** The executable play commands are shared by manual controls and the board assistant. */
export const EDITOR_PLAY_COMMANDS = [
  command('player_add', z.strictObject({ kind: z.literal('player_add'), ...z.strictObject(playerFields).partial().shape, side, as: id.optional() }), 'Add one player marker, optionally linked to an existing roster player.'),
  command('player_update', z.strictObject({ kind: z.literal('player_update'), playerId: id, patch: patch(playerFields) }), 'Update a player. Moving coordinates translates attached routes; a manual name change clears the roster link.'),
  command('players_move', z.strictObject({kind:z.literal('players_move'),playerIds,dx:z.number().min(-100).max(100),dy:z.number().min(-100).max(100)}), 'Move a real group by one shared delta in board units (2 board units = 1 yard). Attached routes and motion links move together. The whole group stops at the nearest field edge; relative spacing is preserved.'),
  command('players_remove', z.strictObject({kind:z.literal('players_remove'),playerIds}), 'Remove a real group and its routes in one transaction. Cleans ball and blocking references and retains at least one player.', true),
  command('object_remove', z.strictObject({ kind: z.literal('object_remove'), objectType: z.enum(['player', 'route', 'zone', 'annotation']), objectId: id }), 'Remove an object, clean its references, and retain a valid ball carrier.', true),
  command('route_add', z.strictObject({ kind: z.literal('route_add'), playerId: id, routeKind, points, color: color.optional(), smooth: z.boolean().optional(), endCap: routeFields.endCap.optional(), optional: z.boolean().optional(), delay: routeFields.delay.optional(), duration: routeFields.duration.optional(), as: id.optional() }), 'Draw a complete route, block, motion or pass path. Points include the starting point at its owner or active motion endpoint.'),
  command('route_update', z.strictObject({ kind: z.literal('route_update'), routeId: id, patch: patch(routeFields) }), 'Update route geometry, timing or styling. Points include the start; linked motion routes remain coherent.'),
  command('zone_add', z.strictObject({ kind: z.literal('zone_add'), x: coordinate, y: coordinate, rx: zoneFields.rx, ry: zoneFields.ry, color: color.optional(), label: zoneFields.label.optional(), as: id.optional() }), 'Add a custom coverage ellipse with explicit geometry and label.'),
  command('zone_update', z.strictObject({ kind: z.literal('zone_update'), zoneId: id, patch: patch(zoneFields) }), 'Update an existing coverage ellipse.'),
  command('annotation_add', z.strictObject({ kind: z.literal('annotation_add'), ...annotationFields, as: id.optional() }), 'Add text at explicit board coordinates.'),
  command('annotation_update', z.strictObject({ kind: z.literal('annotation_update'), annotationId: id, patch: patch(annotationFields) }), 'Update text or the position of an existing annotation.'),
  command('ball_update', z.strictObject({ kind: z.literal('ball_update'), patch: patch({ holderId: z.string().max(100), receiverId: z.string().max(100), passAt: z.number().min(0).max(10), arriveAt: z.number().min(.1).max(15) }) }), 'Set the ball carrier, receiver or pass timing. An empty holder clears possession and receiver. Set a holder before assigning a receiver.'),
  command('play_update', z.strictObject({ kind: z.literal('play_update'), patch: patch({ title: z.string().max(120), category: z.string().max(60), personnel: z.string().max(80), notes: z.string().max(10000), favorite: z.boolean() }) }), 'Update play details, coach notes or favorite status.'),
  command('play_mirror', z.strictObject({ kind: z.literal('play_mirror') }), 'Mirror players, routes, zones and annotations horizontally.'),
  command('formation_apply', z.union(formationVariants('formation_apply',{count:count.optional()})), 'Replace the current side only. Choose a compatible preset, numeric defense, saved ID or custom layout. Clears replaced assignments. Never use to add the opposing unit.', true),
  command('opponents_set', z.union([
    z.strictObject({ kind:z.literal('opponents_set'), enabled:z.boolean(), count:count.optional() }),
    ...formationVariants('opponents_set', {enabled:z.literal(true), count:count.optional(), mode:formationMode.optional()}),
  ]), 'Add a specific opposing formation. Omit the layout only to toggle generic opponents. Existing opponents stay unless reset is explicitly requested.', true),
  command('line_space', z.strictObject({ kind: z.literal('line_space') }), 'Use the existing safe spacing adjustment for an editable Madden offensive line.'),
  command('personnel_apply', z.strictObject({ kind: z.literal('personnel_apply'), groupId: id }), 'Apply matching starters from an existing depth-chart group without moving role markers.'),
];
export const EditorPlayOperationSchema = z.union(EDITOR_PLAY_COMMANDS.map(item => item.schema));
const byKind = new Map(EDITOR_PLAY_COMMANDS.map(item => [item.id, item]));
const fail = message => { throw new Error(message); };
const find = (items, value, name) => items.find(item => item.id === value) || fail(`${name} not found on this play.`);
const has = (value, key) => Object.hasOwn(value, key);
const close = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= .01;

function translateRoute(route, anchor) {
  const first = route.points[0];
  const translated = motionFollowerPoints(route.kind, route.points, anchor);
  if (translated.some(point => point.x < 0 || point.x > 100 || point.y < 0 || point.y > 100)) fail('Moving the route would put a waypoint outside the field.');
  route.points = translated;
  if (first.x !== anchor.x || first.y !== anchor.y) delete route.intent;
}

function motionFollowers(play, before) {
  if (before.kind !== 'motion' || before.optional) return [];
  const end = before.points.at(-1);
  return play.routes.filter(route => route.id !== before.id && route.playerId === before.playerId &&
    route.kind !== 'motion' && (close(route.points[0], end) ||
      (route.kind === 'block' && !route.optional && close(route.points[0], before.points[0]))));
}

function relinkMotion(play, before, after) {
  if (before.kind !== 'motion' || before.optional) return;
  const owner = find(play.players, before.playerId, 'Player');
  const remainsActive = after?.kind === 'motion' && !after.optional;
  const anchor = remainsActive ? after.points.at(-1) : owner;
  const oldFinish = before.delay + before.duration, newFinish = remainsActive ? after.delay + after.duration : 0;
  for (const route of motionFollowers(play, before)) {
    translateRoute(route, anchor);
    route.delay = Math.max(0, route.delay - oldFinish) + newFinish;
  }
}

// Work against a detached gesture preview. The command validates the complete
// translation at release, including any follower that would cross a boundary.
export function prepareWaypointMove(play, routeId, index) {
  const route = find(play.routes, routeId, 'Route');
  const followers = index === route.points.length - 1 ? motionFollowers(play, route) : [];
  const origins = followers.map(follower => ({ follower, points: follower.points }));
  delete route.intent;
  delete route.blockTargets;
  delete route.lostContacts;
  delete route.stagedBlock;
  return {
    routeIds: [route.id, ...followers.map(follower => follower.id)],
    move(at) {
      route.points[index] = at;
      for (const { follower, points } of origins) follower.points = motionFollowerPoints(follower.kind, points, at);
      syncCoverage(play);
    }
  };
}

function removePlayers(play, ids) {
  return removePlayerGroup(play,[...ids]);
}

function bindRoster(play, marker, patch, roster) {
  if (has(patch, 'rosterId')) {
    const player = patch.rosterId ? roster.find(player => player.id === patch.rosterId) || fail('Roster player not found.') : undefined;
    if (player && has(patch, 'name') && patch.name !== player.name) fail('Player name conflicts with the selected roster player.');
    linkRosterPlayer(marker, player);
    if (!player && has(patch, 'name')) marker.name = patch.name;
  } else if (has(patch, 'name')) delete marker.rosterId;
  if (marker.rosterId && play.players.some(other => other.id !== marker.id && other.side === marker.side && other.rosterId === marker.rosterId)) fail('This roster player is already assigned to another marker on the same side.');
}

const isMovement = kind => kind === 'route' || kind === 'motion';

// These are the routes the coach would replace by selecting this movement as main.
export function competingMainRoutes(play, {playerId, kind, id}) {
  if (!isMovement(kind)) return [];
  return play.routes.filter(route => route.id !== id && route.playerId === playerId && !route.optional && isMovement(route.kind));
}

function applyRoutePurpose(play, route) {
  if (route.optional) return;
  for (const other of competingMainRoutes(play, route)) {
    const before = clone(other);
    other.optional = true;
    relinkMotion(play, before, other);
  }
}

// Blocks and motion coexist. A hand-drawn block starts at the marker
// before the editor knows whether motion is active. Keep its contact points
// and start it at release, including when a coach activates an alternative.
function syncMotionLinks(play, route, before, retiming = false) {
  if (route.optional || route.kind === 'pass') return;
  const own = path => path.playerId === route.playerId && !path.optional;
  const motion = route.kind === 'motion' ? route : play.routes.find(path => own(path) && path.kind === 'motion');
  if (!motion) return;
  // A later exchange in this same group must see the same start time as
  // a separately saved and reloaded route.
  if (route.kind === 'route') {
    if (close(route.points[0],motion.points.at(-1))) route.delay = snapToMotionEnd(route.delay,motion);
    return;
  }
  const blocks = route.kind === 'block' ? [route] : play.routes.filter(path => own(path) && path.kind === 'block');
  const owner = find(play.players, route.playerId, 'Player');
  const anchor = motion.points.at(-1), release = motion.delay + motion.duration;
  const addingMotion = route.kind === 'motion' && (before?.kind !== 'motion' || before.optional);
  for (const block of blocks) {
    if (!close(block.points[0], owner) && !close(block.points[0], anchor))
      fail('Start a block at its owner or the end of pre-snap motion.');
    const delay = addingMotion ? release + block.delay : snapToMotionEnd(block.delay, motion);
    if (retiming && delay < release) fail('A block cannot start before pre-snap motion ends.');
    if (Math.max(delay, release) > 10) fail('The motion would delay a following assignment beyond 10 seconds.');
    block.points = motionFollowerPoints(block.kind, block.points, anchor);
    block.delay = Math.max(delay, release);
  }
}

function updateRoute(play, route, fields) {
  const before = clone(route);
  if (has(fields,'blockTargets')) {
    if (route.kind !== 'block' || has(fields,'points') || has(fields,'kind') ||
        fields.blockTargets.length !== route.points.length-1)
      fail('Choose one target or free waypoint for each leg of an existing block without changing the path.');
    const owner = find(play.players,route.playerId,'Player');
    const opponents = new Map(play.players.filter(p => p.side !== owner.side).map(p => [p.id,p]));
    const targets = fields.blockTargets.filter(Boolean);
    if (targets.some(id => !opponents.has(id)) || new Set(targets).size !== targets.length)
      fail('Choose distinct opposing players for the block targets.');
    route.points = updatedBlockPoints(route,fields.blockTargets,id => opponents.get(id));
    if (route.lostContacts) {
      route.lostContacts = route.lostContacts.filter(({index}) => fields.blockTargets[index] === null);
      if (!route.lostContacts.length) delete route.lostContacts;
    }
  }
  Object.assign(route, clone(fields));
  if (has(fields, 'points') || before.kind !== route.kind) {
    delete route.intent; delete route.blockTargets; delete route.lostContacts; delete route.stagedBlock;
  }
  if (before.kind !== route.kind && route.kind === 'block' && !has(fields, 'endCap')) route.endCap = 'bar';
  relinkMotion(play, before, route);
  if (has(fields, 'optional') || has(fields, 'kind')) applyRoutePurpose(play, route);
  syncMotionLinks(play, route, before, has(fields, 'delay'));
}

/** Mutates a caller-owned draft; callers clone before execution and validate the complete group. */
export function runEditorPlayCommand(play, input, { idFactory = uid, roster = [], formations = [], depthChart } = {}) {
  const entry = byKind.get(input?.kind);
  if (!entry) return null;
  const op = entry.schema.parse(input);
  if (play.reference && op.kind !== 'play_update') fail('A reference diagram has no editable player coordinates.');
  const result = { handled: true };
  if (op.kind === 'player_add') {
    if (play.players.length >= 40) fail('Player limit reached.');
    const marker = { id: idFactory(), side: op.side, label: op.label ?? (op.side === 'defense' ? 'DB' : 'WR'), name: op.name ?? '', x: op.x ?? 25, y: op.y ?? (op.side === 'defense' ? 45 : 75), color: op.color ?? COLORS[op.side], shape: op.shape ?? (op.side === 'defense' ? 'square' : 'circle') };
    bindRoster(play, marker, op, roster);
    play.players.push(marker); result.createdId = marker.id;
  } else if (op.kind === 'player_update') {
    const marker = find(play.players, op.playerId, 'Player');
    const previous = op.patch.side && op.patch.side !== marker.side
      ? play.players.map(p => p === marker ? {...p} : p) : null;
    if (has(op.patch, 'x') || has(op.patch, 'y')) movePlayer(play, marker.id, op.patch.x ?? marker.x, op.patch.y ?? marker.y);
    const fields = { ...op.patch };
    delete fields.x; delete fields.y; delete fields.rosterId;
    const sameName = fields.name === marker.name;
    Object.assign(marker, fields);
    const rosterPatch = { ...op.patch };
    if (!has(op.patch, 'rosterId') && sameName) delete rosterPatch.name;
    bindRoster(play, marker, rosterPatch, roster);
    if (previous) syncAssignments(play,previous);
  } else if(op.kind==='players_move') {
    Object.assign(result,movePlayerGroup(play,op.playerIds,op.dx,op.dy));
  } else if(op.kind==='players_remove') {
    Object.assign(result,removePlayerGroup(play,op.playerIds));
  } else if (op.kind === 'object_remove') {
    const key = { player: 'players', route: 'routes', zone: 'zones', annotation: 'annotations' }[op.objectType];
    const object = find(play[key], op.objectId, op.objectType);
    if (op.objectType === 'player') removePlayers(play, new Set([object.id]));
    else { if (op.objectType === 'route') relinkMotion(play, object, null); play[key] = play[key].filter(item => item.id !== object.id); }
  } else if (op.kind === 'route_add') {
    if (play.routes.length >= 100) fail('Route limit reached.');
    const owner = find(play.players, op.playerId, 'Player');
    const route = { id: idFactory(), playerId: owner.id, kind: op.routeKind, points: clone(op.points), color: op.color ?? (op.routeKind === 'pass' ? COLORS.pass : owner.color), smooth: op.smooth ?? false, endCap: op.endCap ?? (op.routeKind === 'block' ? 'bar' : 'arrow'), optional: op.optional ?? false, delay: op.delay ?? 0, duration: op.duration ?? (op.routeKind === 'block' ? 2 : 4) };
    applyRoutePurpose(play, route);
    syncMotionLinks(play, route);
    play.routes.push(route); result.createdId = route.id;
  } else if (op.kind === 'route_update') updateRoute(play, find(play.routes, op.routeId, 'Route'), op.patch);
  else if (op.kind === 'zone_add') {
    if (play.zones.length >= 60) fail('Zone limit reached.');
    const zone = { id: idFactory(), x: op.x, y: op.y, rx: op.rx, ry: op.ry, color: op.color ?? COLORS.zone, label: op.label ?? '' };
    play.zones.push(zone); result.createdId = zone.id;
  } else if (op.kind === 'zone_update') {
    const zone = find(play.zones, op.zoneId, 'Zone');
    // The coach has customized this area. Treat it as independent artwork.
    if (Object.keys(op.patch).some(key => op.patch[key] !== zone[key])) delete zone.coverageRouteId;
    Object.assign(zone, op.patch);
  }
  else if (op.kind === 'annotation_add') {
    if (play.annotations.length >= 100) fail('Annotation limit reached.');
    const annotation = { id: idFactory(), x: op.x, y: op.y, text: op.text };
    play.annotations.push(annotation); result.createdId = annotation.id;
  } else if (op.kind === 'annotation_update') Object.assign(find(play.annotations, op.annotationId, 'Annotation'), op.patch);
  else if (op.kind === 'ball_update') {
    if (op.patch.holderId) find(play.players, op.patch.holderId, 'Player');
    if (op.patch.receiverId) find(play.players, op.patch.receiverId, 'Player');
    if (op.patch.receiverId && !(op.patch.holderId ?? play.ball.holderId)) fail('Choose a ball carrier before assigning a receiver.');
    Object.assign(play.ball, op.patch);
    if (op.patch.holderId !== undefined) setBallHolder(play, op.patch.holderId, true);
    if (play.ball.receiverId === play.ball.holderId) play.ball.receiverId = '';
    if (play.ball.arriveAt <= play.ball.passAt) fail('Pass arrival must follow release.');
  } else if (op.kind === 'play_update') Object.assign(play, op.patch);
  else if (op.kind === 'play_mirror') mirrorPlayInPlace(play);
  else if (op.kind === 'formation_apply') {
    const custom = op.formationId && formations.find(item => item.id === op.formationId);
    if (op.formationId && !custom) fail('Saved formation not found.');
    const count = op.count ?? getPlayLeague(custom, getPlayLeague(play));
    result.layout = applyUnitFormation(play, op, {home:true, side:play.book, count, formations, reset:true, idFactory});
  } else if (op.kind === 'opponents_set') {
    const side = play.book === 'defense' ? 'offense' : 'defense';
    const existing = play.players.filter(player => player.side === side);
    if (!op.enabled && existing.length) removePlayers(play, new Set(existing.map(player => player.id)));
    const explicit = op.formation != null || op.formationId != null || op.alignment != null;
    if (op.enabled && (!existing.length || explicit)) {
      const count = op.count ?? getPlayLeague(play);
      const spec = explicit ? op : {formation:defaultOpponentLayout(side, count)};
      result.layout = applyUnitFormation(play, spec, {side, count, formations, reset:op.mode === 'reset', idFactory});
    }
  } else if (op.kind === 'line_space') {
    const spaced = spaceMaddenLine(play);
    if (!spaced.changed && spaced.reason !== 'already-spaced') fail('This offensive line cannot be safely spaced automatically.');
  } else if (op.kind === 'personnel_apply') {
    const group = depthChart?.groups?.find(group => group.id === op.groupId) || fail('Depth-chart group not found.');
    if (group.unit !== play.book) fail('The depth-chart group belongs to another playbook.');
    const matches = personnelAssignments(play, group, roster);
    if (!matches.length) fail('No uniquely matching starter assignments are available for this play.');
    for (const { marker, player } of matches) linkRosterPlayer(marker, player);
  }
  syncCoverage(play);
  return result;
}

const labels = {
  player_add: ['添加球员', 'Add player'], player_update: ['修改球员', 'Update player'], object_remove: ['删除对象', 'Remove object'],
  players_move:['整组移动球员','Move player group'],players_remove:['整组删除球员','Remove player group'],
  route_add: ['绘制路线', 'Draw route'], route_update: ['修改路线', 'Update route'], zone_add: ['添加区域', 'Add zone'], zone_update: ['修改区域', 'Update zone'],
  annotation_add: ['添加文字', 'Add annotation'], annotation_update: ['修改文字', 'Update annotation'], ball_update: ['修改球权与传球', 'Update ball'],
  play_update: ['修改战术信息', 'Update play'], play_mirror: ['镜像战术', 'Mirror play'], formation_apply: ['替换阵型', 'Replace formation'],
  opponents_set: ['设置对手阵容', 'Set opponents'], line_space: ['调整锋线间距', 'Space offensive line'], personnel_apply: ['应用首发人员', 'Apply starters'],
};
const fieldLabels = {
  label:['位置名称','Role'],name:['姓名','Name'],side:['攻防方','Side'],color:['颜色','Color'],shape:['图形','Shape'],x:['横向位置','Horizontal position'],y:['纵向位置','Vertical position'],
  kind:['路线类型','Line type'],smooth:['平滑曲线','Smooth curve'],endCap:['终点形状','End cap'],optional:['备选路线','Optional route'],delay:['启动延迟','Delay'],duration:['持续时间','Duration'],
  blockTargets:['阻挡分段','Block legs'],points:['路线节点','Waypoints'],rx:['横向半径','Horizontal radius'],ry:['纵向半径','Vertical radius'],text:['文字','Text'],title:['战术名称','Title'],category:['分类','Category'],
  personnel:['人员组','Personnel'],notes:['教练说明','Coach notes'],favorite:['收藏','Favorite'],passAt:['出手时间','Throw time'],arriveAt:['接球时间','Arrival time'],
};
export function describeEditorPlayCommand(op, locale = 'zh') {
  const index = locale === 'en' ? 1 : 0, label = labels[op?.kind]?.[index];
  if (!label) return null;
  const details = [];
  for (const [key,value] of Object.entries(op.patch || {})) {
    if (!fieldLabels[key]) continue;
    const shown = Array.isArray(value) ? value.length : typeof value === 'boolean' ? (index ? (value ? 'on' : 'off') : (value ? '开启' : '关闭')) : String(value).slice(0,300);
    details.push(`${fieldLabels[key][index]}: ${shown}`);
  }
  if (['player_add','zone_add'].includes(op.kind)) details.push(op.name || op.label || op.side);
  if (op.kind === 'annotation_add') details.push(op.text);
  if (op.kind === 'formation_apply') details.push(op.formation || (index ? 'Saved formation' : '已存阵型'));
  if (op.kind === 'opponents_set') details.push(index ? (op.enabled ? 'show opponents' : 'remove opponents') : (op.enabled ? '显示对手' : '移除对手'));
  if (op.kind === 'route_add') details.push(op.routeKind, `${op.points.length} ${index ? 'waypoints' : '个节点'}`);
  if(['players_move','players_remove'].includes(op.kind))details.push(`${op.playerIds.length} ${index?'players':'名球员'}`);
  if(op.kind==='players_move')details.push(`ΔX ${op.dx}, ΔY ${op.dy}`);
  return [label,...details.filter(Boolean)].join(' · ');
}
