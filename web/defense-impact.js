import { SCRIMMAGE_Y, sampledRoute } from './field-metrics.js';

// Position labels describe personnel. A drawn crossing is separate evidence
// of pressure, even when a path crosses back before the end.
export function crossingDefenders(play) {
  const defenders = new Set(play.players.filter(p => p.side === 'defense').map(p => p.id));
  const ids = new Set();
  for (const route of play.routes) {
    if (route.kind !== 'route' || route.optional || !defenders.has(route.playerId)) continue;
    // Rehearsal takes the first active running path after pre-snap motion.
    defenders.delete(route.playerId);
    if (route.points[0].y <= SCRIMMAGE_Y && sampledRoute(route).some(p => p.y > SCRIMMAGE_Y))
      ids.add(route.playerId);
  }
  return [...ids];
}

// Use the same contact geometry for drawing, animated positions and edits.
export function blockRouteAtPositions(route, positionFor) {
  const points = [route.points[0]];
  for (let i = 0; i < route.points.length - 1; i++) {
    const defender = positionFor(route.blockTargets[i]);
    if (!defender) { points.push(route.points[i + 1]); continue; }
    const from = points.at(-1);
    const dx = (from.x - defender.x) * 9.64, dy = (from.y - defender.y) * 7.6;
    const distance = Math.hypot(dx, dy);
    const offset = distance ? Math.min(28 / distance, .5) : 0;
    points.push({ x: defender.x + (from.x - defender.x) * offset, y: defender.y + (from.y - defender.y) * offset });
  }
  return { ...route, points };
}

// A contact depends on the preceding leg as well as its own opponent.
// Resolve the entire old chain before detaching any leg. Only replace the
// changed endpoints, retaining the drawing if the old opponent is unknown.
export function updatedBlockPoints(route, targets, positionFor) {
  const old = route.blockTargets || [];
  const released = (id,i) => id && targets[i] === null;
  const assigned = (id,i) => id && id !== old[i];
  const points = route.points.slice();
  if (old.some(released)) {
    const visible = blockRouteAtPositions(route,positionFor);
    old.forEach((id,i) => { if (released(id,i)) points[i+1] = visible.points[i+1]; });
  }
  if (targets.some(assigned)) {
    const next = blockRouteAtPositions({...route,points,blockTargets:targets},positionFor);
    targets.forEach((id,i) => { if (assigned(id,i)) points[i+1] = next.points[i+1]; });
  }
  return points;
}

// A null can mean either an intentional free leg or a removed opponent.
// Record only the latter on the assignment itself. Keep the old role for
// display, never the old ID. A subsequent front may reuse a role or an ID.
export function blockContacts(route, players, previous = players) {
  const owner = players.get(route.playerId);
  const pending = new Map(route.lostContacts?.map(contact => [contact.index,contact]));
  const seen = new Set(), lostContacts = [];
  const blockTargets = route.blockTargets.map((id,index) => {
    if (id === null) {
      if (pending.has(index)) lostContacts.push(pending.get(index));
      return null;
    }
    const target = players.get(id);
    if (target && target.side !== owner.side && !seen.has(id)) {
      seen.add(id);
      return id;
    }
    lostContacts.push({index,label:previous.get(id)?.label ?? ''});
    return null;
  });
  return lostContacts.length ? {blockTargets,lostContacts} : {blockTargets};
}

// Removing a player, replacing a unit and changing sides share the same
// rules for remaining paths, including staged blocks and independent art.
export function syncAssignments(play, previousPlayers = play.players) {
  const players = new Map(play.players.map(p => [p.id,p]));
  const previous = previousPlayers === play.players ? players : new Map(previousPlayers.map(p => [p.id,p]));
  play.routes = play.routes.filter(route => players.has(route.playerId)).map(route => {
    if (!route.blockTargets) return route;
    const {lostContacts,...fields} = route;
    const contacts = blockContacts(route,players,previous);
    const owner = previous.get(route.playerId);
    const points = updatedBlockPoints(route,contacts.blockTargets,id => {
      const target = previous.get(id);
      return owner && target?.side !== owner.side ? target : null;
    });
    return {...fields,points,...contacts};
  });
  syncCoverage(play);
}

// Both reports visit each route once, with one row per leg and one count
// per retained assignment. Multiple linemen can share the same opponent.
function recordLoss(report, route, contact) {
  const totals = report.lostBlockTargets ??= [];
  const previous = totals.at(-1);
  if (previous?.routeId === route.id) previous.count++;
  else totals.push({playerId:route.playerId,routeId:route.id,count:1});
  (report.lostContacts ??= []).push({routeId:route.id,...contact});
}

// Each newly lost leg is an immutable descriptor. Follow it through a
// proposal even if an exchange reuses the destination route ID, a copy
// creates another route, or a later step explicitly replaces the path.
export function trackBlockLosses(play) {
  const sources = new Map();
  function observe(step) {
    for (const route of play.routes) for (const contact of route.lostContacts || [])
      if (!sources.has(contact)) sources.set(contact,step);
  }
  observe(null);
  function finish() {
    for (const route of play.routes) for (const contact of route.lostContacts || []) {
      const step = sources.get(contact);
      if (step) recordLoss(step,route,contact);
    }
  }
  return {observe,finish};
}

// A manual picker compares a single change to its retained assignments.
export function blockLosses(before, play) {
  const routes = new Map(before.routes.map(route=>[route.id,route]));
  const report = {lostBlockTargets:[],lostContacts:[]};
  for (const route of play.routes) {
    const prior = routes.get(route.id);
    if (prior?.playerId !== route.playerId) continue;
    for (const contact of route.lostContacts || [])
      if (prior.blockTargets?.[contact.index]) recordLoss(report,route,contact);
  }
  return report;
}

export function lostBlockTargets(before, play) {
  return blockLosses(before,play).lostBlockTargets;
}

export function coverageRoutes(play) {
  const defenders = new Set(play.players.filter(p => p.side === 'defense').map(p => p.id));
  return new Map(play.routes.filter(r => r.kind === 'route' && !r.optional && defenders.has(r.playerId)).map(r => [r.id,r]));
}

// Only explicit ownership is authoritative. A coach's independent drawing
// can have exactly the same name, color and location as a generated area.
export function syncCoverage(play) {
  if (!play.zones?.some(z => z.coverageRouteId)) return;
  const routes = coverageRoutes(play);
  play.zones = play.zones.filter(zone => {
    if (!zone.coverageRouteId) return true;
    const route = routes.get(zone.coverageRouteId);
    if (!route) return false;
    const {x,y} = route.points.at(-1);
    zone.x = x;
    zone.y = y;
    return true;
  });
}
