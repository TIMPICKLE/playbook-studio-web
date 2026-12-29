import { routeCenterX } from './assistant-operations.js';
import { routeBreak } from './assistant-schema.js';
import { getPlayLeague, isFlag5Play } from './game-formats.js';
import { proposeEdit } from './assistant-proposal.js';
import { canonical } from './assistant-json.js';

const TYPES = ['players','routes','zones','annotations'];
const isLayout = op => ['defense_formation','formation_apply','opponents_set'].includes(op.kind);
const playerRefs = op => [op.playerId, op.otherPlayerId, op.nearId, op.receiverId, op.objectType === 'player' && op.objectId,
  op.patch?.holderId, op.patch?.receiverId, ...(op.patch?.blockTargets || []),
  ...(op.playerIds || []), ...(op.targetIds || [])];
const routeRefs = op => [op.routeId,op.otherRouteId,op.objectType === 'route' && op.objectId];

// Updating a block may name only its route ID. Both its owner and the
// actual opponents on either side of the change are still dependencies.
function pathPlayers(play, operations, proposal) {
  const paths = new Set([...operations.flatMap(routeRefs),...(proposal?.routeIds || [])]);
  const actors = new Set();
  for (const route of [...play.routes,...(proposal?.play.routes || [])]) {
    if (!paths.has(route.id)) continue;
    actors.add(route.playerId);
    for (const id of route.blockTargets || []) if (id) actors.add(id);
  }
  return actors;
}

// A diagram marker can stay byte-for-byte identical while the coach changes
// its assigned player's name, number or position in the shared roster.
export function rosterDependencies(play, operations, roster = [], proposal) {
  const ids = pathPlayers(play,operations,proposal);
  for (const id of operations.flatMap(playerRefs)) if (id) ids.add(id);
  for (const id of proposal?.playerIds || []) ids.add(id);
  for (const id of proposal?.removed?.players || []) ids.add(id);
  const assigned = new Set();
  for (const player of [...play.players,...(proposal?.play.players || [])])
    if (ids.has(player.id) && player.rosterId) assigned.add(player.rosterId);
  const people = new Map(roster.map(person=>[person.id,person]));
  return canonical([...assigned].sort().map(rosterId=>{
    const person = people.get(rosterId);
    return [rosterId,person?.name,person?.number,person?.position];
  }));
}

// An edited or reloaded marker can have the same fields in a different order.
function equal(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' ||
    Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every(key => Object.hasOwn(right,key) && equal(left[key],right[key]));
}

function onlyIn(left, right, type) {
  const known = new Set(right[type].map(item => item.id));
  return left[type].filter(item => !known.has(item.id));
}

// IDs are regenerated on unrelated edits. Compare the template's actual slots
// in creation order, including an unchanged ID whose saved geometry was edited.
function placements(proposal) {
  const players = new Map(proposal.play.players.map(({id,...slot}) => [id,slot]));
  return proposal.effects.filter(effect => effect.createdPlayerIds).map(effect => ({
    index:effect.index, side:effect.side, source:effect.source, name:effect.formation,
    count:effect.count, offset:effect.offset, bindings:effect.bindings,
    slots:effect.createdPlayerIds.map(id => players.get(id)),
  }));
}

// A lineman's closest opponent may change even if neither the lineman nor
// the old target moved. Compare the replayed choices by actual identity.
// New players use numeric slots so fresh proposal IDs do not cause conflicts.
function blockAssignments(base, proposal) {
  const keys = new Map(base.players.map(p=>[p.id,p.id]));
  let slot = 0;
  for (const player of proposal.play.players) if (!keys.has(player.id)) keys.set(player.id,slot++);
  const paths = new Set(proposal.routeIds);
  return proposal.play.routes.filter(route=>paths.has(route.id) && route.kind==='block')
    .map(route=>[keys.get(route.playerId),route.blockTargets?.map(id=>id===null ? null : keys.get(id))]);
}

// Proposals may be regenerated after unrelated edits. Objects read or changed by
// the proposal remain dependencies, including a block target's live assignment.
export function proposalConflicts(before, current, operations, proposal, options = {}) {
  if (before.id !== current.id || before.book !== current.book || !equal(before.reference, current.reference)) return true;
  if (options.previousRoster && rosterDependencies(before,operations,options.previousRoster,proposal)!==rosterDependencies(current,operations,options.roster,proposal)) return true;
  // Even an untouched opponent can have a different assignment when the play's
  // format changes. Formation replacement intentionally preserves those IDs.
  if (getPlayLeague(before) !== getPlayLeague(current) || isFlag5Play(before) !== isFlag5Play(current)) return true;
  // If another session already committed a generated object, do not add a
  // duplicate under a fresh ID. Check each kind in its own ID namespace.
  const aliases = new Set(operations.filter(op=>op.as).map(op=>'$'+op.as));
  if (TYPES.some(type => {
    const added = new Set(onlyIn(current,before,type).map(item => item.id));
    return added.size && (proposal.play[type].some(item => added.has(item.id)) ||
      [...added].some(id => aliases.has(id)));
  })) return true;
  const layout = operations.some(isLayout);
  const autoBlock = operations.some(op=>op.kind==='block' && op.scheme);
  let replayed;
  if (layout || autoBlock) {
    try { replayed = options.replayed ?? proposeEdit(current,operations,options); }
    catch { return true; }
  }
  if (autoBlock && !equal(blockAssignments(before,proposal),blockAssignments(current,replayed))) return true;
  if (layout) {
    const changesHome = operations.some(op => op.kind === 'formation_apply' ||
      (op.kind === 'defense_formation' && before.book === 'defense'));
    if (changesHome && (before.formation !== current.formation || before.personnel !== current.personnel)) return true;

    // A command earlier in the group can change which unit exists and whether
    // annotations, zones or linked routes will be cleared. Protect the actual
    // removals, without blocking unrelated edits to the retained unit.
    if (!equal(placements(proposal),placements(replayed))) return true;
    if (TYPES.some(type => !equal(onlyIn(before,proposal.play,type),onlyIn(current,replayed.play,type)))) return true;
  }

  // A leading "$" is also legal in imported IDs. Only skip ephemeral aliases
  // that were never entities on the board when the proposal was planned.
  const boardIds = new Set(TYPES.flatMap(type=>before[type].map(item=>item.id)));
  const external = id => id && (!id.startsWith('$') || boardIds.has(id));
  const affected = pathPlayers(before,operations,proposal);
  const players = new Set(before.players.filter(p=>affected.has(p.id)).map(p=>p.id));
  const routes = new Set();
  let usesBall = false;
  // A changed marker can also move or detach another player's contact.
  // Include paths added after preview, even if this proposal had no paths.
  const after = new Map(proposal.play.players.map(p=>[p.id,p]));
  const anchors = new Set(), departed = new Set();
  for (const player of before.players) {
    const next = after.get(player.id);
    if (!next || next.side !== player.side) {
      departed.add(player.id);
      anchors.add(player.id);
    } else if (next.x !== player.x || next.y !== player.y) anchors.add(player.id);
  }
  if (anchors.size) {
    const affectedRoutes = play => play.routes.filter(route => anchors.has(route.playerId) || route.blockTargets?.some(id => anchors.has(id)));
    if (!equal(affectedRoutes(before),affectedRoutes(current))) return true;
    usesBall = [before.ball,current.ball].some(ball =>
      [ball.holderId,ball.receiverId,ball.unconfirmedHolderId].some(id => departed.has(id)));
  }
  for (const operation of operations) {
    if (['play_mirror','line_space','personnel_apply'].includes(operation.kind) && !equal(before,current)) return true;
    if (operation.kind === 'play_update') for (const key of Object.keys(operation.patch)) if (!equal(before[key],current[key])) return true;
    if (operation.kind === 'ball_update') usesBall = true;
    for (const [field,type] of [['zoneId','zones'],['annotationId','annotations']]) {
      if (external(operation[field]) && !equal(before[type].find(item => item.id === operation[field]),current[type].find(item => item.id === operation[field]))) return true;
    }
    if (operation.kind === 'object_remove' && external(operation.objectId)) {
      const type={player:'players',route:'routes',zone:'zones',annotation:'annotations'}[operation.objectType];
      if (!equal(before[type].find(item => item.id === operation.objectId),current[type].find(item => item.id === operation.objectId))) return true;
    }
    for (const id of playerRefs(operation)) if (external(id)) players.add(id);
    for (const id of routeRefs(operation)) if (external(id)) routes.add(id);
    if (routeCenterX(before.players) !== routeCenterX(current.players)) {
      if (operation.kind === 'route_exchange') return true;
      if (operation.kind === 'route' && operation.concept && routeBreak(operation) !== 'straight') return true;
      const changesMotion = operation.kind === 'motion' || (operation.kind === 'remove_route' &&
        before.routes.some(route => route.id === operation.routeId && route.kind === 'motion'));
      if (changesMotion && before.routes.some(route => route.playerId === operation.playerId &&
          route.intent && routeBreak(route.intent) !== 'straight')) return true;
    }
    if (operation.kind === 'pass') {
      usesBall = true;
      // On a defensive board the quarterback can be introduced and given
      // possession in this very group. An empty ID is not a missing marker.
      if (before.ball.holderId) players.add(before.ball.holderId);
    }
  }
  for (const id of players) {
    const original = before.players.find(player => player.id === id);
    const latest = current.players.find(player => player.id === id);
    if (!original || !latest || !equal(original, latest)) return true;
    const owned = play => play.routes.filter(route => route.playerId === id);
    if (!equal(owned(before), owned(current))) return true;
    const paths = new Set(owned(before).map(route => route.id));
    const coverage = play => play.zones.filter(zone => paths.has(zone.coverageRouteId));
    if (!equal(coverage(before),coverage(current))) return true;
  }
  for (const id of routes) {
    if (!equal(before.routes.find(route => route.id === id), current.routes.find(route => route.id === id))) return true;
  }
  return usesBall && !equal(before.ball, current.ball);
}
