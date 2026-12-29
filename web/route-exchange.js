import { canonical } from './assistant-json.js';
import { routeDepthYards } from './field-metrics.js';
import { routeUnit } from './game-formats.js';

// A choice carries a private snapshot of its routes, never an operation from
// model prose. Recompute all candidates before accepting a click on a draft.
export function chooseAssignment(operation, source, destination, {play,player,other,en,instruction,choice}) {
  const targets = destination.length ? destination : [null];
  const clarify = (english,chinese) => ({kind:'clarify',message:en?english:chinese});
  if (source.length * targets.length > 8) return clarify(
    'There are many paths. Specify one by its player, direction and depth.',
    '可选路线较多，请用球员、方向和深度说明要调整的路线。');
  const label = (owner,r,i) => {
    const type = r.kind === 'block' ? (en?'Block':'阻挡') : (en?'Route':'路线');
    const depth = Number(routeDepthYards(r.points.at(-1).y).toFixed(1));
    return owner.label + ' ' + type + ' ' + (i+1) + ' · ' + depth + ' ' + routeUnit(play,en);
  };
  const choices = [];
  for (const [i,from] of source.entries()) for (const [j,to] of targets.entries()) {
    const routeChoice = canonical([operation,from,to]);
    if (choice === routeChoice)
      return {kind:'edit',operations:[{...operation,routeId:from.id,...(to && {otherRouteId:to.id})}]};
    const parts = [];
    if (source.length>1) parts.push(label(player,from,i));
    if (destination.length>1) parts.push(label(other,to,j));
    choices.push({label:parts.join(' ↔ '),instruction,routeChoice,resolvedIds:[player.id,other.id]});
  }
  if (choice) return clarify('The paths changed. Please select again.','路线已发生变化，请重新选择。');
  return {...clarify('Which assignment should change? Depth is measured from the line. During overlapping routes, rehearsal follows the first active one.',
    '要调整哪条路线？码数为终点相对争球线的深度。若多条路线同时启动，演练会跟随第一条。'),choices};
}

// The assignment moves; the destination player's marker, identity, roster,
// motion, ball and pre-existing alternatives stay where they were.
function reject(code, message) {
  throw Object.assign(Error(message), {code:'assignment.' + code});
}

// An overlapping route can have a different role from the path followed
// during rehearsal. Require an explicit choice before editing either one.
export function primaryAssignment(play, playerId, routeId) {
  const options = play.routes.filter(route => route.playerId===playerId && ['route','block'].includes(route.kind) &&
    (routeId ? route.id === routeId : !route.optional));
  if (options.length > 1) reject('ambiguous', 'Multiple assignments. Specify which route or block ID belongs to each player.');
  return options[0];
}

function slot(play, playerId, routeId, {required = true} = {}) {
  const owner = play.players.find(p => p.id === playerId);
  if (!owner) reject('owner', 'Both players must exist on this diagram.');
  const route = primaryAssignment(play, playerId, routeId);
  if (!route && (required || routeId)) reject('missing', owner.label + ' has no matching route or block. To give a route to an unassigned player use copy or move.');
  const motions = play.routes.filter(r=>r.playerId===playerId && r.kind === 'motion' && !r.optional);
  if (motions.length > 1) reject('motion', 'Select a single active pre-snap motion before exchanging assignments.');
  return {owner, route, motion:motions[0]};
}

export const BREAK_TOLERANCE = .01;
const close = (a,b) => Math.hypot(a.x - b.x, a.y - b.y) <= BREAK_TOLERANCE;
const motionEnd = slot => slot.motion ? slot.motion.delay + slot.motion.duration : 0;
const outside = n => n < -1e-6 || n > 100.000001;
const bounded = n => Math.min(100,Math.max(0,n));

// Validate newly drawn or regenerated concepts only. Loading an old play
// or keeping its explicit landmarks must leave the original drawing intact.
export function checkClippedConcept(concept, requested, points) {
  const start = points[0];
  if (requested.some(p => Math.abs(p.x-start.x) >= BREAK_TOLERANCE) &&
      points.every(p => Math.abs(p.x-start.x) < BREAK_TOLERANCE))
    throw Object.assign(Error('The sideline would erase the lateral break. Move the player infield or choose an inside break.'),
      {code:'assignment.noBreak', concept});
  const last = points.at(-1), pivot = points.at(-2);
  const upfield = requested.at(-1).y < requested.at(-2).y;
  if (upfield && requested.at(-1).y < 0 && Math.abs(last.y-pivot.y) < BREAK_TOLERANCE)
    throw Object.assign(Error('There is no room to continue upfield at this depth. Move the break closer to the line.'),
      {code:'assignment.noDepth', concept});
}

// A translated or exchanged path uses one scale per axis, so interior bends
// keep their order even when several points would cross the same boundary.
// Named blocking contacts stay at their field landmarks.
export function fitRouteOffsets(route, anchor, {mirror = false, exact = false} = {}) {
  const origin = route.points[0];
  const offsets = route.points.slice(1).map((point,i) => route.blockTargets?.[i] ? null : {
    x:(point.x-origin.x)*(mirror ? -1 : 1), y:point.y-origin.y,
  });
  const fit = axis => offsets.reduce((factor,delta) => {
    if (exact || !delta?.[axis]) return factor;
    const room = delta[axis] > 0 ? 100 - anchor[axis] : anchor[axis];
    return Math.min(factor, room / Math.abs(delta[axis]));
  }, 1);
  const scaleX = fit('x'), scaleY = fit('y');
  const adapted = scaleX < .999999 || scaleY < .999999;
  const points = [anchor, ...offsets.map((delta,i) => delta
    ? {x:anchor.x + delta.x * scaleX, y:anchor.y + delta.y * scaleY}
    : route.points[i+1])];
  return {points,adapted};
}

function reanchor(from, to, {makeId, op, renderConcept, center}) {
  const {route} = from;
  const start = to.motion?.points.at(-1) || to.owner;
  const origin = route.points[0];
  const anchor = {x:start.x, y:start.y};
  const follows = from.motion && close(origin, from.motion.points.at(-1)) && route.delay >= motionEnd(from);
  const delay = route.delay - (follows ? motionEnd(from) : 0) + motionEnd(to);
  if (delay > 10) reject('delay', 'The destination motion would push the assignment past the 10-second start limit.');
  const result = {...route, id:to.route?.id ?? (op.mode === 'move' ? route.id : makeId()),
    playerId:to.owner.id, optional:to.route?.optional ?? route.optional, delay,
    color:route.color === from.owner.color ? to.owner.color : route.color};
  // Explicit concepts carry their measured break relative to the LOS, including
  // inside/outside on opposite sides. Hand-drawn runs carry their displacement.
  let points, adapted = false;
  if (op.geometry === 'landmarks') {
    points = [anchor, ...route.points.slice(1)];
    delete result.intent;
  } else if (route.intent && op.geometry !== 'relative' && Math.abs(anchor.x-center) >= BREAK_TOLERANCE) {
    points = renderConcept(route.intent,anchor);
  } else {
    const mirror = !op.geometry && route.kind === 'route' && Math.abs(anchor.x-center) >= BREAK_TOLERANCE && (anchor.x-center)*(origin.x-center) < 0;
    ({points,adapted} = fitRouteOffsets(route,anchor,{mirror,exact:op.geometry === 'relative'}));
    delete result.intent;
  }
  if (route.blockTargets?.includes(to.owner.id)) reject('target', 'A player cannot block their own marker.');
  const clipped = points.some(p => outside(p.x) || outside(p.y));
  if (clipped && op.geometry === 'relative')
    reject('boundary','A translated waypoint would be outside the field. Use landmarks or adjust the route.');
  result.points = points.map(({x,y}) => ({x:bounded(x),y:bounded(y)}));
  // A vertical stem can survive even when a lateral cut disappears at the
  // sideline. Do not present that different route as a successful exchange.
  if (!op.geometry && route.kind === 'route' && ['x','y'].some(axis =>
    route.points.some(p => Math.abs(p[axis]-origin[axis]) > BREAK_TOLERANCE) &&
    result.points.every(p => Math.abs(p[axis]-anchor[axis]) <= BREAK_TOLERANCE)))
    reject('boundary', 'The new alignment would erase a route break. Use landmarks or adjust the marker.');
  if (clipped && result.intent) checkClippedConcept(result.intent.concept,points,result.points);
  if (!result.points.some(point => !close(point,anchor)))
    reject('boundary', 'This exchange would collapse a route. Retain its field landmarks or adjust the route.');
  return {route:result, clipped, adapted};
}

export function exchangeRoutes(play, op, makeId, renderConcept, center = 50) {
  const swapping = op.mode === 'swap';
  const from = slot(play, op.playerId, op.routeId);
  const to = slot(play, op.otherPlayerId, op.otherRouteId, {required:swapping});
  if (from.owner.id === to.owner.id || from.owner.side !== to.owner.side)
    reject('different', 'Choose two different players on the same side.');
  if (!swapping && to.route && !op.otherRouteId)
    reject('occupied', 'The destination already has an assignment. Specify otherRouteId to replace it or swap both routes.');
  if (op.mode === 'copy' && !to.route && play.routes.length >= 100) reject('limit', 'Route limit reached.');
  const settings = {makeId, op, renderConcept, center};
  // Plan both transformations before writing either one, even on a private draft.
  const incoming = reanchor(from, to, settings);
  const outgoing = swapping ? reanchor(to, from, settings) : null;
  // Route IDs usually stay with the destination slot. Carry coverage with
  // the actual assignment, including an independent area for a copy.
  if (from.owner.side === 'defense' && play.zones?.some(z => z.coverageRouteId)) {
    play.zones = play.zones.flatMap(zone => {
      if (zone.coverageRouteId === from.route.id) {
        const incomingZone = {...zone,coverageRouteId:incoming.route.id};
        return op.mode === 'copy' ? [zone,{...incomingZone,id:makeId()}] : [incomingZone];
      }
      if (to.route && zone.coverageRouteId === to.route.id)
        return outgoing ? [{...zone,coverageRouteId:outgoing.route.id}] : [];
      return [zone];
    });
  }
  if (to.route) play.routes[play.routes.indexOf(to.route)] = incoming.route;
  else play.routes.push(incoming.route);
  if (outgoing) play.routes[play.routes.indexOf(from.route)] = outgoing.route;
  if (op.mode === 'move') play.routes.splice(play.routes.indexOf(from.route), 1);
  const limited = [incoming,outgoing].filter(path=>path?.adapted || path?.clipped);
  return {routeId:incoming.route.id, clippedAtBoundary:!!(incoming.clipped || outgoing?.clipped),
    adapted:!!(incoming.adapted || outgoing?.adapted),
    limitedPlayerIds:limited.map(path=>path.route.playerId), limitedRouteIds:limited.map(path=>path.route.id),
    replaced:!!to.route && !swapping};
}
