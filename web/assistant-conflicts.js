import { routeCenterX } from './assistant-operations.js';
import { routeBreak } from './assistant-schema.js';
import { getPlayLeague, isFlag5Play } from './game-formats.js';
import { proposeEdit } from './assistant-proposal.js';
import { canonical } from './assistant-json.js';

const TYPES = ['players','routes','zones','annotations'];
const isLayout = op => ['defense_formation','formation_apply','opponents_set'].includes(op.kind);

// A diagram marker can stay byte-for-byte identical while the coach changes
// its assigned player's name, number or position in the shared roster.
export function rosterDependencies(play, operations, roster = []) {
  const ids = new Set(operations.flatMap(op=>[op.playerId,op.otherPlayerId,op.nearId,op.receiverId,
    op.patch?.holderId,op.patch?.receiverId,...(op.patch?.blockTargets || []),...(op.playerIds || []),...(op.targetIds || [])]).filter(Boolean));
  const people = new Map(roster.map(person=>[person.id,person]));
  return canonical(play.players.filter(p=>ids.has(p.id) && p.rosterId).map(({rosterId})=>{
    const person = people.get(rosterId);
    return [rosterId,person?.name,person?.number,person?.position];
  }).sort(([a],[b])=>a.localeCompare(b)));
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

// Proposals may be regenerated after unrelated edits. Objects read or changed by
// the proposal remain dependencies, including a block target's live assignment.
export function proposalConflicts(before, current, operations, proposal, options = {}) {
  if (before.id !== current.id || before.book !== current.book || !equal(before.reference, current.reference)) return true;
  if (options.previousRoster && rosterDependencies(before,operations,options.previousRoster)!==rosterDependencies(current,operations,options.roster)) return true;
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
  if (operations.some(isLayout)) {
    const changesHome = operations.some(op => op.kind === 'formation_apply' ||
      (op.kind === 'defense_formation' && before.book === 'defense'));
    if (changesHome && (before.formation !== current.formation || before.personnel !== current.personnel)) return true;

    // A command earlier in the group can change which unit exists and whether
    // annotations, zones or linked routes will be cleared. Protect the actual
    // removals, without blocking unrelated edits to the retained unit.
    let replayed;
    try { replayed = options.replayed ?? proposeEdit(current,operations,options); }
    catch { return true; }
    if (!equal(placements(proposal),placements(replayed))) return true;
    if (TYPES.some(type => !equal(onlyIn(before,proposal.play,type),onlyIn(current,replayed.play,type)))) return true;
  }

  // A leading "$" is also legal in imported IDs. Only skip ephemeral aliases
  // that were never entities on the board when the proposal was planned.
  const boardIds = new Set(TYPES.flatMap(type=>before[type].map(item=>item.id)));
  const external = id => id && (!id.startsWith('$') || boardIds.has(id));
  const players = new Set();
  const routes = new Set();
  let usesBall = false;
  const removed = new Set(onlyIn(before,proposal.play,'players').map(p => p.id));
  if (removed.size) {
    const affectedRoutes = play => play.routes.filter(route => removed.has(route.playerId) || route.blockTargets?.some(id => removed.has(id)));
    if (!equal(affectedRoutes(before),affectedRoutes(current))) return true;
    usesBall = [before.ball,current.ball].some(ball =>
      [ball.holderId,ball.receiverId,ball.unconfirmedHolderId].some(id => removed.has(id)));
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
      if (operation.objectType === 'player') players.add(operation.objectId);
      if (operation.objectType === 'route') routes.add(operation.objectId);
    }
    const references = [operation.playerId, operation.otherPlayerId, operation.nearId, operation.receiverId,
      operation.patch?.holderId, operation.patch?.receiverId, ...(operation.patch?.blockTargets || []), ...(operation.playerIds || []), ...(operation.targetIds || [])];
    for (const id of references) if (external(id)) players.add(id);
    for (const id of [operation.routeId, operation.otherRouteId]) if (external(id)) routes.add(id);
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
  for (const route of proposal.play.routes) {
    if (!proposal.routeIds.includes(route.id)) continue;
    for (const id of route.blockTargets || []) if (id && before.players.some(player => player.id === id)) players.add(id);
  }
  // Promoting an option, changing a motion or removing one can also retime
  // or relink the owner's other assignments, even when only routeId is set.
  for (const route of before.routes) if (routes.has(route.id)) players.add(route.playerId);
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
