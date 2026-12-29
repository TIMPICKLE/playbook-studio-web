import { trackBlockLosses, syncCoverage } from './defense-impact.js';
import { canonical } from './assistant-json.js';
import { activePassRoute, motionFollowerPoints, prepareBlockTargetMove, reanchorPassPoints, snapToMotionEnd, uid, validatePlay } from './model.js';
import { parseBoardOperations, routeBreak } from './assistant-schema.js';
import { applyUnitFormation, defensiveCount } from './defense-formation.js';
import { bindOperation, createOperationAliases, registerOperationAliases } from './operation-bindings.js';
import { BREAK_TOLERANCE, checkClippedConcept, exchangeRoutes, fitRouteOffsets, primaryAssignment } from './route-exchange.js';
import { runEditorPlayCommand } from './editor-play-commands.js';
import { SCRIMMAGE_Y, UNITS_PER_YARD_X as YARDS_X, UNITS_PER_YARD_Y as YARDS_Y } from './field-metrics.js';
export { routeDepthYards } from './field-metrics.js';

const field = n => Math.max(0, Math.min(100, n));
const point = (x, y) => ({ x: field(x), y: field(y) });
const position = p => ({ x: p.x, y: p.y });
const fail = reason => { throw new Error(reason); };
const actorFor = (play, id) => play.players.find(p => p.id === id) || fail('Player not found on this play.');
const active = (play, id, kind) => play.routes.find(r => r.playerId === id && r.kind === kind && !r.optional);

export function routeCenterX(players) {
  const centers = players.filter(player => player.side === 'offense' && /^(c|center)$/i.test(player.label.trim()));
  return centers.length === 1 ? centers[0].x : 50;
}
export function measuredRouteBreak(originX, endX, centerX) {
  const dx = endX - originX, centerOffset = centerX - originX;
  if (Math.abs(dx) < BREAK_TOLERANCE) return 'straight';
  if (Math.abs(centerOffset) < BREAK_TOLERANCE) return dx < 0 ? 'left' : 'right';
  return dx * centerOffset > 0 ? 'inside' : 'outside';
}
function reanchorFollower(route, anchor, center) {
  // A recorded concept describes a depth from the line and a break relative
  // to the center. A jet across the formation can change both coordinates.
  if (route.kind === 'route' && route.intent) {
    const drawn = drawRoute(center, route.intent, position(anchor));
    route.points = drawn.points;
    return drawn.clippedAtBoundary;
  }
  const translated = motionFollowerPoints(route.kind, route.points, anchor);
  if (translated.some(p => p.x < 0 || p.x > 100 || p.y < 0 || p.y > 100)) {
    if (route.kind === 'route') return fitAssignment(route,anchor);
    fail('Moving the route would put a waypoint outside the field.');
  }
  route.points = translated;
  return false;
}

// A pure lateral alignment can still be exactly the requested named route.
// Compare the entire path against a fresh drawing. Never infer a concept
// from a hand drawing, a cropped segment, or merely the matching endpoint.
function matchesConcept(route, center) {
  const start = route.points[0];
  if (route.intent.breakTo && Math.abs(start.x-center)<BREAK_TOLERANCE) return false;
  try {
    const shape = routePoints(center,route.intent,start);
    return shape.length===route.points.length && shape.every((p,i)=>
      Math.hypot(p.x-route.points[i].x,p.y-route.points[i].y)<1e-6);
  } catch (error) {
    if (error.code==='assignment.slantDepth') return false;
    throw error;
  }
}

function fitAssignment(route, anchor, adjustments, center) {
  const {points, adapted} = fitRouteOffsets(route,position(anchor));
  if (adapted) {
    for (const axis of ['x','y']) {
      // Exclude fixed contacts. They do not move with the marker.
      const span = path => {
        const values = path.filter((_,i)=>!i || !route.blockTargets?.[i-1]).map(p=>p[axis]);
        return Math.max(...values) - Math.min(...values);
      };
      const before = span(route.points), after = span(points);
      if (before - after < 1e-6) continue;
      if (before >= BREAK_TOLERANCE && after < BREAK_TOLERANCE)
        throw Object.assign(Error('Moving to the boundary would erase a leg of the path. Move less or adjust the route.'),
          {code:'assignment.moveBoundary'});
      const units = axis === 'x' ? YARDS_X : YARDS_Y;
      adjustments?.push({routeId:route.id,axis,beforeYards:before/units,afterYards:after/units});
    }
  }
  route.points = points.map(p=>point(p.x,p.y));
  if (route.intent && (adapted || !matchesConcept(route,center))) delete route.intent;
  return adapted;
}

// Resolve the new motion endpoint first. The main assignment can precede
// its motion in the routes array, and a fitted motion may end earlier.
function moveAssignments(play, actor) {
  const paths = play.routes.filter(r => r.playerId === actor.id);
  const motion = paths.find(r => r.kind === 'motion' && !r.optional);
  const previousEnd = motion?.points.at(-1);
  const center = routeCenterX(play.players);
  const adjustments = [];
  if (motion) fitAssignment(motion,actor,adjustments);
  for (const route of paths) {
    if (route === motion) continue;
    const start = route.points[0];
    const linked = previousEnd && route.kind !== 'motion' &&
      snapToMotionEnd(route.delay,motion) >= motion.delay + motion.duration &&
      Math.hypot(start.x-previousEnd.x,start.y-previousEnd.y) <= BREAK_TOLERANCE;
    fitAssignment(route, linked ? motion.points.at(-1) : actor, adjustments, center);
  }
  return adjustments;
}
function selectedRoute(play, op, kinds = ['route', 'block']) {
  if (!op.routeId) return primaryAssignment(play, op.playerId);
  const route = play.routes.find(item => item.id === op.routeId);
  if (!route || route.playerId !== op.playerId || !kinds.includes(route.kind)) fail('The selected route does not belong to this player.');
  return route;
}
function upsert(play, route, old) {
  if (!old && play.routes.length >= 100) fail('Route limit reached.');
  if (old) play.routes[play.routes.indexOf(old)] = route;
  else play.routes.push(route);
}
function contact(from, target) {
  const dx = (from.x - target.x) * 9.64, dy = (from.y - target.y) * 7.6;
  const d = Math.hypot(dx, dy), ratio = d ? Math.min(28 / d, .5) : 0;
  return point(target.x + (from.x - target.x) * ratio, target.y + (from.y - target.y) * ratio);
}
function baseRoute(actor, old, kind, points, motion, makeId) {
  return { id: old?.id || makeId(), playerId: actor.id, kind, points, color: old?.color || actor.color,
    delay: Math.max(old?.delay || 0, motion ? motion.delay + motion.duration : 0),
    duration: old?.duration || 4, endCap: kind === 'block' ? 'bar' : 'arrow', smooth: false, optional: false };
}
function routePoints(centerX, op, start) {
  if (Array.isArray(op.points)) {
    return [start, ...op.points.map(position)];
  }
  const centerOffset = centerX - start.x;
  if (op.breakTo && Math.abs(centerOffset) < BREAK_TOLERANCE)
    fail('The route starts on the center line. Use waypoints to specify a left or right break.');
  const inside = centerOffset > 0 ? 1 : -1;
  const side = routeBreak(op) === 'outside' ? -inside : inside;
  const requestedDepth = SCRIMMAGE_Y - op.depthYards * YARDS_Y;
  const depth = field(requestedDepth);
  const breakPoint = { x: start.x, y: requestedDepth };
  // Keep the requested depth until both draws and exchanges can measure
  // clipping. A return leg starts at the deepest available field position.
  const end = (dx, dy) => ({ x: start.x + dx * YARDS_X, y: (dy > 0 ? depth : requestedDepth) + dy * YARDS_Y });
  switch (op.concept) {
    case 'go': case 'seam': return [start, breakPoint];
    case 'fade': return [start, end(side * 4, 0)];
    case 'slant': {
      // Slant depth is the finish. Scale the 3-yard stem and 6-yard width
      // of the 5-yard template together on a shorter available runway.
      const origin = Math.min(start.y, SCRIMMAGE_Y);
      const scale = Math.min(1, (origin - depth) / (5 * YARDS_Y));
      const pivot = {x:start.x, y:origin - 3 * scale * YARDS_Y};
      if (pivot.y - depth < BREAK_TOLERANCE)
        throw Object.assign(Error('Choose a slant finish farther upfield than the release point.'), {code:'assignment.slantDepth'});
      return [start, pivot, end(side * 6 * scale, 0)];
    }
    case 'out': case 'corner': return [start, breakPoint, end(side * 8, op.concept === 'corner' ? -5 : 0)];
    case 'in': case 'dig': case 'drag': return [start, breakPoint, end(side * 8, 0)];
    case 'post': return [start, breakPoint, end(side * 8, -7)];
    case 'curl': case 'hitch': case 'comeback': return [start, breakPoint, end(op.concept === 'comeback' ? side * 3 : 0, 2)];
    case 'flat': return [start, end(side * 8, 0)];
    case 'wheel': return [start, end(side * 6, 0), end(side * 6, -8)];
    case 'screen': return [start, { x: start.x + side * 4 * YARDS_X, y: start.y + 2 * YARDS_Y }];
  }
}
function drawRoute(center, op, start) {
  const requested = routePoints(center, op, start);
  const clippedAtBoundary = requested.some(({x, y}) => x < 0 || x > 100 || y < 0 || y > 100);
  const points = requested.map(({x, y}) => point(x, y));
  if (clippedAtBoundary && !op.points) checkClippedConcept(op.concept, requested, points);
  return {points,clippedAtBoundary};
}
function run(play, op, makeId, context) {
  const command = runEditorPlayCommand(play, op, {...context,idFactory:makeId});
  if (command) return command;
  if (op.kind === 'defense_formation') {
    const layout = applyUnitFormation(play, op, {side:'defense', reset:op.mode==='reset', count:defensiveCount(play, op),
      formations:context.formations, idFactory:makeId});
    return {layout};
  }
  if (op.kind === 'route_exchange') {
    const center = routeCenterX(play.players);
    return exchangeRoutes(play, op, makeId, (intent, start) => routePoints(center, intent, start), center);
  }
  if (op.kind === 'block' && Array.isArray(op.playerIds)) {
    if (new Set(op.playerIds).size !== op.playerIds.length) fail('Invalid blocking scheme.');
    const assigned = new Set();
    for (const id of op.playerIds) {
      const p = actorFor(play, id), dir = op.direction === 'left' ? -1 : 1;
      const defenders = play.players.filter(d => d.side !== p.side && !assigned.has(d.id));
      // The assignment uses the diagram geometry as a transparent approximation.
      // Zone favors the play side, gap favors the near inside gap, and pass
      // protection favors the defender directly across the line of scrimmage.
      const score = d => {
        const dx = d.x - p.x, dy = Math.abs(d.y - p.y);
        if (op.scheme === 'zone') return Math.hypot(dx - dir * 6, dy) + (dir * dx < 0 ? 12 : 0);
        if (op.scheme === 'gap') return Math.hypot(dx + dir * 3, dy) + (dir * dx > 0 ? 8 : 0);
        return Math.abs(dx) * 2 + dy;
      };
      defenders.sort((a, b) => score(a) - score(b));
      const target = defenders[0];
      if (target) {
        assigned.add(target.id);
        if (op.scheme === 'pass_pro') {
          const old = primaryAssignment(play, id), motion = active(play, id, 'motion');
          const start = motion ? position(motion.points.at(-1)) : position(p);
          const setback = point(start.x, start.y + 2 * YARDS_Y);
          const route = baseRoute(p, old, 'block', [start, setback, contact(setback, target)], motion, makeId);
          route.blockTargets = [null, target.id];
          upsert(play, route, old);
        } else run(play, { kind: 'block', playerId:id, targetIds:[target.id] }, makeId);
      } else {
        const old = primaryAssignment(play, id), motion = active(play, id, 'motion');
        const start = motion ? position(motion.points.at(-1)) : position(p);
        const forward = op.scheme === 'pass_pro' ? 1 : -1;
        const lateral = op.scheme === 'gap' ? -dir : op.scheme === 'pass_pro' ? 0 : dir;
        const route = baseRoute(p, old, 'block', [start, point(start.x + lateral * 2 * YARDS_X, start.y + forward * 2 * YARDS_Y)], motion, makeId);
        upsert(play, route, old);
      }
    }
    return;
  }
  const actor = op.kind === 'zone' && !op.playerId ? null : actorFor(play, op.playerId || op.nearId || op.receiverId);
  if (op.kind === 'route' || op.kind === 'block') {
    const motion = active(play, actor.id, 'motion'), old = selectedRoute(play, op);
    const start = motion ? position(motion.points.at(-1)) : position(actor);
    let points, targets, clippedAtBoundary = false;
    if (op.kind === 'route') {
      ({points,clippedAtBoundary} = drawRoute(routeCenterX(play.players),op,start));
    }
    else {
      const ids = op.targetIds;
      if (new Set(ids).size !== ids.length) fail('Invalid block targets.');
      targets = ids.map(id => actorFor(play, id));
      if (targets.some(p => p.side === actor.side)) fail('Block targets must be opponents.');
      points = [start];
      for (const target of targets) points.push(contact(points.at(-1), target));
    }
    const route = baseRoute(actor, old, op.kind, points, motion, makeId);
    if (op.kind === 'route' && !op.points) route.intent = { concept: op.concept, depthYards: op.depthYards, ...(op.breakTo ? { breakTo: op.breakTo } : {}) };
    if (targets) { route.blockTargets = targets.map(p => p.id); if (targets.length > 1) route.stagedBlock = true; }
    upsert(play, route, old);
    return { routeId: route.id, clippedAtBoundary };
  }
  if (op.kind === 'motion') {
    const old = op.routeId ? selectedRoute(play, op, ['motion']) : active(play, actor.id, 'motion');
    const dir = op.toward === 'left' ? -1 : 1;
    const targetX = actor.x + dir * (op.type === 'shift' ? 5 : 15) * YARDS_X;
    const start = position(actor);
    // Jet moves laterally, orbit arcs behind the formation, across crosses at
    // the player's current depth, and a shift is a short alignment change.
    const requested = op.type === 'orbit'
      ? [start, {x:actor.x + dir * 4 * YARDS_X, y:actor.y + 4 * YARDS_Y}, {x:targetX, y:actor.y + 2 * YARDS_Y}]
      : op.type === 'jet'
        ? [start, {x:actor.x + dir * 3 * YARDS_X, y:actor.y + 2 * YARDS_Y}, {x:targetX, y:actor.y + 2 * YARDS_Y}]
        : [start, {x:targetX, y:actor.y}];
    const fit = fitRouteOffsets({points:requested},start);
    const points = fit.points.map(p => point(p.x,p.y));
    if (Math.abs(points.at(-1).x - start.x) < BREAK_TOLERANCE ||
        (points.length > 2 && Math.abs(points[1].y - start.y) < BREAK_TOLERANCE))
      throw Object.assign(Error('The boundary would erase the motion. Change direction or move the player infield.'),
        {code:'assignment.motionBoundary'});
    const route = baseRoute(actor, old, 'motion', points, undefined, makeId); route.delay = 0; route.duration = op.type === 'shift' ? 1 : 2;
    upsert(play, route, old);
    const previousMotionEnd = old ? old.delay + old.duration : 0;
    const limitedRouteIds = fit.adapted ? [route.id] : [];
    for (const next of play.routes) {
      if (next.playerId !== actor.id || next.kind === 'motion') continue;
      const linked = old && snapToMotionEnd(next.delay,old) >= previousMotionEnd &&
        Math.hypot(next.points[0].x-old.points.at(-1).x, next.points[0].y-old.points.at(-1).y) <= .01;
      if (!linked && (next.optional || next.kind === 'pass')) continue;
      // The immediately following route owns the geometry. Keep a valid
      // start for timeline inspection and carry only the release and styling.
      if (next.id === context.replacedRouteId) {
        next.points[0] = position(points.at(-1));
        delete next.intent;
      } else if (reanchorFollower(next, points.at(-1), routeCenterX(play.players)))
        limitedRouteIds.push(next.id);
      next.delay = Math.max(0, next.delay - previousMotionEnd) + route.delay + route.duration;
      if (next.delay > 10) fail('The motion would delay a following assignment beyond 10 seconds.');
    }
    return {routeId:route.id, limitedRouteIds, clippedAtBoundary:limitedRouteIds.length>0};
  }
  if (op.kind === 'move_player') {
    let dx = op.dxYards ?? 0, dy = op.dyYards ?? 0;
    if (op.alignment) {
      const target = {wide: actor.x < 50 ? 12 : 88, slot: actor.x < 50 ? 27 : 73, tight: actor.x < 50 ? 35 : 65, off: actor.x}[op.alignment];
      dx = (target - actor.x) / YARDS_X; dy = op.alignment === 'off' ? -2 : 0;
    }
    const old = position(actor), x = actor.x + dx * YARDS_X, y = actor.y - dy * YARDS_Y;
    actor.x = field(x); actor.y = field(y);
    const positionLimited = Math.hypot(x - actor.x, y - actor.y) > 1e-6;
    if (actor.x === old.x && actor.y === old.y) return {positionLimited};
    const adjustments = moveAssignments(play,actor);
    prepareBlockTargetMove(play,new Set([actor.id]))?.();
    const limitedRouteIds = [...new Set(adjustments.map(item => item.routeId))];
    return {positionLimited, adjustments, limitedRouteIds, clippedAtBoundary:adjustments.length>0, adapted:adjustments.length>0};
  }
  if (op.kind === 'timing') {
    const r = selectedRoute(play, op, ['route', 'block', 'motion']); if (!r) fail('No active route.');
    if (r.kind === 'motion' && !r.optional) {
      const end = r.points.at(-1), previous = r.delay + r.duration;
      for (const path of play.routes) {
        if (path.playerId !== actor.id || path.kind === 'motion') continue;
        if (Math.hypot(path.points[0].x-end.x,path.points[0].y-end.y) > .01) continue;
        const delay = snapToMotionEnd(path.delay,r);
        if (delay < previous) continue;
        path.delay = delay - previous + op.delay + op.duration;
        if (path.delay > 10) fail('The motion would delay a following assignment beyond 10 seconds.');
      }
    }
    const motion = r.kind === 'motion' ? null : active(play, actor.id, 'motion');
    const end = motion?.points.at(-1);
    const follows = end && Math.hypot(r.points[0].x-end.x, r.points[0].y-end.y) <= .01;
    r.delay = follows ? snapToMotionEnd(op.delay, motion) : op.delay;
    if (follows && r.delay < motion.delay + motion.duration) fail('A route cannot start before pre-snap motion ends.');
    r.duration = op.duration;
    return { routeId: r.id };
  }
  if (op.kind === 'remove_route') {
    const r = selectedRoute(play, op, ['route', 'block', 'motion']);
    if (!r) fail('No active route.');
    play.routes.splice(play.routes.indexOf(r), 1);
    if (r.kind === 'motion') {
      const motionEnd = r.points.at(-1);
      const limitedRouteIds = [];
      for (const route of play.routes.filter(item => item.playerId === actor.id && item.kind !== 'motion')) {
        if (Math.hypot(route.points[0].x - motionEnd.x, route.points[0].y - motionEnd.y) > .01) continue;
        if (reanchorFollower(route, actor, routeCenterX(play.players))) limitedRouteIds.push(route.id);
        route.delay = Math.max(0, route.delay - r.delay - r.duration);
      }
      return {limitedRouteIds, clippedAtBoundary:limitedRouteIds.length>0};
    }
    return;
  }
  if (op.kind === 'annotate') { play.annotations.push({id:makeId(),x:field(actor.x + 3),y:field(actor.y - 3),text:op.text}); return; }
  if (op.kind === 'pass') {
    if (op.arriveAt <= op.throwAt) fail('Invalid pass timing.');
    const holder = actorFor(play,play.ball.holderId), old = activePassRoute(play);
    if (holder.id===actor.id)
      throw Object.assign(Error('Choose a receiver other than the ball holder.'),{code:'assignment.passSelf'});
    if (op.routeId && selectedRoute(play,{...op,playerId:holder.id},['pass']) !== old)
      throw Object.assign(Error('Choose the active rehearsal pass.'),{code:'assignment.passInactive'});
    const route = old || baseRoute(holder,null,'pass',[position(holder),position(actor)],undefined,makeId);
    if (old) {
      const motion = active(play,holder.id,'motion');
      const first = motion && snapToMotionEnd(op.throwAt,motion)<motion.delay+motion.duration ? holder : old.points[0];
      const last = play.ball.receiverId===actor.id ? old.points.at(-1) : actor;
      const points = reanchorPassPoints(old.points,first,last);
      if (points.some(p=>p.x < 0 || p.x > 100 || p.y < 0 || p.y > 100))
        throw Object.assign(Error('Retargeting the pass would put a bend outside the field.'),{code:'assignment.passBoundary'});
      route.points = points;
    }
    play.ball.receiverId = actor.id;
    play.ball.passAt = route.delay = op.throwAt;
    play.ball.arriveAt = op.arriveAt;
    route.duration = Math.max(.2, Math.min(10, op.arriveAt-op.throwAt));
    upsert(play,route,old);
    return {routeId:route.id};
  }
  if (op.kind === 'zone') {
    if (actor && actor.side!=='defense')
      throw Object.assign(Error('Assign coverage to a defender or leave the area unassigned.'),{code:'assignment.zoneOwner'});
    const presets = {deep_third:[16,12,'DEEP ⅓'],deep_half:[24,12,'DEEP ½'],flat:[12,8,'FLAT'],hook_curl:[12,10,'HOOK CURL'],curl_flat:[14,10,'CURL FLAT'],middle_hole:[12,10,'MIDDLE HOLE']};
    const [rx,ry,label] = presets[op.preset], deep = op.preset.startsWith('deep');
    const center = {x:op.side === 'left' ? 20 : op.side === 'right' ? 80 : 50,y:deep ? 28 : 49};
    const path = actor && run(play,{kind:'route',playerId:actor.id,points:[center]},makeId,context);
    const coverageRouteId = path?.routeId;
    const previous = coverageRouteId && play.zones.find(zone => zone.coverageRouteId === coverageRouteId);
    const area = {...center,rx,ry,label,color:'#88bfff'};
    const zoneId = previous?.id ?? makeId();
    if (previous) Object.assign(previous,area);
    else play.zones.push({id:zoneId,...area,...(coverageRouteId && {coverageRouteId})});
    return {...path, zoneId};
  }
  fail('Unsupported operation.');
}
export function buildOperations(play, operations, { idFactory = uid, roster = [], formations = [], depthChart, beforeStep } = {}) {
  operations = parseBoardOperations(operations);
  const copy = structuredClone(play), changed = new Set(), operationChanges = [], aliases = createOperationAliases(play); let routeId;
  const losses = trackBlockLosses(copy);
  for (const [index,original] of operations.entries()) {
    const op = bindOperation(original, aliases);
    if (beforeStep) beforeStep(structuredClone(copy),op);
    const before = Object.fromEntries(['players', 'routes', 'zones', 'annotations'].map(type =>
      [type, new Map(copy[type].map(item => [item.id, canonical(item)]))]));
    const following = operations[index+1];
    let replacedRouteId;
    if (op.kind === 'motion' && following?.kind === 'route' && following.playerId === original.playerId) {
      const replaced = selectedRoute(copy,bindOperation(following,aliases));
      if (replaced?.kind === 'route' && !replaced.optional) replacedRouteId = replaced.id;
    }
    const outcome = run(copy,op,idFactory,{roster,formations,depthChart,replacedRouteId});
    // Replacing an assignment may reuse its route ID. A new plain path
    // replaces the previous coverage responsibility even at the same spot.
    if (op.kind === 'route') copy.zones = copy.zones.filter(z => z.coverageRouteId !== outcome.routeId);
    if (!outcome?.handled) syncCoverage(copy);
    const bindings = registerOperationAliases(aliases, op, outcome);
    routeId = outcome?.routeId || routeId;
    const step = { operation:op, centerX:routeCenterX(copy.players), clippedAtBoundary:outcome?.clippedAtBoundary ?? false };
    if (outcome?.routeId) step.routeId = outcome.routeId;
    if (outcome?.zoneId) step.zone = structuredClone(copy.zones.find(z => z.id === outcome.zoneId));
    if (bindings) step.bindings = bindings;
    if (outcome?.replaced) step.replaced = true;
    if (outcome?.adapted) step.adapted = true;
    if (outcome?.positionLimited) step.positionLimited = true;
    if (outcome?.adjustments?.length) step.adjustments = outcome.adjustments;
    if (outcome?.limitedRouteIds?.length) step.limitedRouteIds = outcome.limitedRouteIds;
    if (outcome?.limitedPlayerIds?.length) step.limitedPlayerIds = outcome.limitedPlayerIds;
    if (outcome?.layout) {
      const {players, ...layout} = outcome.layout;
      step.layout = layout;
    }
    for (const type of ['players', 'routes', 'zones', 'annotations']) {
      step[type] = structuredClone(copy[type].filter(item => before[type].get(item.id) !== canonical(item)));
      step['removed' + type[0].toUpperCase() + type.slice(1)] = [...before[type].keys()].filter(id => !copy[type].some(item => item.id === id));
    }
    if (step.removedPlayers.length || (op.kind==='player_update' && op.patch.side)) {
      losses.observe(step);
      if (step.layout?.side === 'defense') step.independentZones = copy.zones.filter(z => !z.coverageRouteId).length;
    }
    for (const route of step.routes) changed.add(route.id);
    for (const id of step.removedRoutes) changed.add(id);
    step.previousPlayers = step.players.map(player => before.players.has(player.id) ? JSON.parse(before.players.get(player.id)) : null);
    // An idempotent move or timing request still has a measured result.
    if (op.kind === 'move_player' && !step.players.length) step.unchangedPlayer = JSON.parse(before.players.get(op.playerId));
    if (outcome?.routeId && !step.routes.some(route=>route.id===outcome.routeId) && ['route','motion','timing'].includes(op.kind))
      step.unchangedRoute = structuredClone(copy.routes.find(r => r.id === outcome.routeId));
    operationChanges.push(step);
  }
  // A later step in the same preview can explicitly restore a contact.
  losses.finish();
  return {play:validatePlay(copy),routeId,routeIds:[...changed],operationChanges};
}
