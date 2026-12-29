import { SCRIMMAGE_Y } from './field-metrics.js';

// Position labels describe personnel. A drawn crossing is separate evidence
// of pressure, even when a path crosses back before the end.
export function crossingDefenders(play) {
  const defenders = new Set(play.players.filter(p => p.side === 'defense').map(p => p.id));
  const ids = new Set();
  for (const route of play.routes) {
    if (route.kind !== 'route' || route.optional || !defenders.has(route.playerId)) continue;
    // Rehearsal takes the first active running path after pre-snap motion.
    defenders.delete(route.playerId);
    if (route.points[0].y <= SCRIMMAGE_Y && route.points.some(p => p.y > SCRIMMAGE_Y))
      ids.add(route.playerId);
  }
  return [...ids];
}

// Compare the actual retained assignments, not the number of removed
// defenders. Several linemen can block one defender and one path can have
// several targets. A genuinely reassigned stage needs no warning.
export function blockLosses(before, play) {
  const remaining = new Set(play.players.map(p => p.id));
  const removed = new Map(before.players.filter(p => !remaining.has(p.id)).map(p => [p.id,p.label]));
  const routes = new Map(play.routes.map(r => [r.id,r]));
  const lostBlockTargets = [], lostContacts = [];
  for (const route of before.routes) {
    if (route.kind !== 'block' || !route.blockTargets) continue;
    const next = routes.get(route.id);
    if (next?.kind !== 'block' || next.playerId !== route.playerId || !remaining.has(route.playerId)) continue;
    const start = lostContacts.length;
    route.blockTargets.forEach((id,index) => {
      if (id && removed.has(id) && next.blockTargets?.[index] === null)
        lostContacts.push({routeId:route.id,index,label:removed.get(id)});
    });
    const count = lostContacts.length-start;
    if (count) lostBlockTargets.push({playerId:route.playerId, routeId:route.id, count});
  }
  return {lostBlockTargets,lostContacts};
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
