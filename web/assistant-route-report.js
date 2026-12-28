import { routeDepthYards, UNITS_PER_YARD_X } from './field-metrics.js';

// Measure the last lateral leg, including a wheel's turn before its vertical
// finish. Ignore duplicate points and do not infer a straight finish across
// a reversal or an arc in a hand-drawn path.
export function routeTurn(points) {
  const end = points.at(-1);
  const i = points.findLastIndex(point => Math.abs(point.x-end.x) >= .01);
  if (i < 0) return;
  const from = points[i], bend = points[i+1], dy = end.y-bend.y;
  const side = end.x < from.x ? 'left' : 'right';
  const straight = Math.abs(dy) >= .01 && points.slice(i+2).every((point,j) =>
    Math.abs(point.x-bend.x) < .01 && (point.y-points[i+j+1].y)*dy >= 0);
  return {side,fromX:from.x,...(straight && {then:dy < 0 ? 'upfield' : 'back'})};
}

export function describeTurn(turn, en) {
  const side = turn.side === 'left' ? (en ? 'left' : '向左') : (en ? 'right' : '向右');
  if (!turn.then) return side;
  if (en) return side + (turn.then === 'upfield' ? ', then straight upfield' : ', then straight back');
  return '先' + side + (turn.then === 'upfield' ? '，再向前直跑' : '，再向后直跑');
}

// One measurement convention for local reports, model context and verified tools.
export const routeFacts = (route,players) => {
  const owner = players.get(route.playerId);
  const start = route.points[0], end = route.points.at(-1), dy = end.y - start.y;
  const vertical = Math.abs(dy) > .01 && route.points.every((point,i) =>
    Math.abs(point.x - start.x) < .01 && (!i || (point.y - route.points[i-1].y) * dy >= 0));
  // An off-line receiver may run farther than the landmark's depth. Measure
  // each from the raw geometry before rounding, including after a swap.
  const initial = routeDepthYards(start.y);
  const round = value => Number(value.toFixed(2));
  const measure = offset => ({
    ...(route.points.length > 2 && {firstWaypoint:round(routeDepthYards(route.points[1].y) - offset)}),
    end:round(routeDepthYards(end.y) - offset),
  });
  const depthYards = {fromLOS:{start:round(initial),...measure(0)},fromStart:measure(initial)};
  // How far a player finishes from the center of the field is independent
  // of the direction of the cut or where the offensive C lines up.
  const lateral = round((end.x-50)/UNITS_PER_YARD_X);
  const finishFromFieldCenter = {side:lateral<0?'left':lateral>0?'right':'center',yards:Math.abs(lateral)};
  const turn = routeTurn(route.points);
  return {...route,playerLabel:owner?.label,depthYards,finishFromFieldCenter,...(vertical && {vertical:true}),
    ...(turn && {turn:{side:turn.side,...(turn.then && {then:turn.then})}})};
};

function pathSummary(route, facts, en, flag, trial) {
  const depth = facts.depthYards.fromLOS;
  const unit = flag ? (en ? ' grid yd' : ' 图示码') : (en ? ' yd' : ' 码');
  const at = n => n === 0 ? (en ? 'at the line' : '争球线处') : en
    ? Math.abs(n) + unit + (n < 0 ? ' behind the line' : ' beyond the line')
    : '争球线' + (n < 0 ? '后 ' : '前 ') + Math.abs(n) + unit;
  const concept = route.intent?.concept;
  const name = concept && concept[0].toUpperCase() + concept.slice(1);
  const straight = en ? 'Straight' : '直线';
  const title = route.kind === 'block' ? (en ? 'Block' : '阻挡')
    : facts.vertical ? straight : name || (en ? 'Route' : '跑动路线');
  const parts = [title];
  if (facts.vertical && name) {
    if (concept === 'go' || concept === 'seam') parts.push(name);
    else parts.push(en ? 'Labeled ' + name + ', but no turn is drawn' : '原标记为 ' + name + '，图上没有折向');
  }
  if (depth.firstWaypoint != null && !facts.vertical) {
    const offset = facts.depthYards.fromStart.firstWaypoint;
    const movement = offset > 0 ? (en ? 'upfield' : '前进') : (en ? 'back' : '后退');
    const fromStart = offset !== 0 && depth.start !== 0 && (en
      ? Math.abs(offset)+unit+' '+movement+' from the start' : '从起点'+movement+' '+Math.abs(offset)+unit);
    parts.push((en ? 'first waypoint ' : '首个节点在') + at(depth.firstWaypoint));
    if (fromStart) parts.push(fromStart);
  }
  if (facts.turn) parts.push(describeTurn(facts.turn,en));
  // Old diagrams can still carry a concept whose upfield leg was clipped.
  if (['wheel','post','corner'].includes(concept) && route.points.length === 3 &&
      route.points[1].y - route.points[2].y < .01)
    parts.push(en ? 'No upfield gain after the turn' : '折点后没有继续向前');
  if (trial) {
    const {side,yards} = facts.finishFromFieldCenter;
    const width = side==='center' ? (en?'on the field centerline':'场地中轴线上') : en
      ? yards+unit+' '+side+' of field center'
      : '场地中轴'+(side==='left'?'左侧 ':'右侧 ')+yards+unit;
    parts.push((en ? 'finish ' : '终点在') + width + (en ? ', ' : '，') + at(depth.end));
  } else parts.push((en ? 'finish ' : '终点在') + at(depth.end));
  if (facts.vertical && depth.start!==0) {
    const displacement = facts.depthYards.fromStart.end;
    parts.push(en ? Math.abs(displacement)+unit+(displacement>0?' upfield':' back')+' from the start'
      : '从起点'+(displacement>0?'前进 ':'后退 ')+Math.abs(displacement)+unit);
  }
  if (route.delay>0) parts.push(Number(route.delay.toFixed(3))+(en?' s start':' 秒启动'));
  return parts.join(' · ');
}

// Use only current or staged geometry. Multiple active assignments are shown
// together so the coach can distinguish them without exposing object IDs.
function measuredAssignments(play, players, {locale,flag,trial}) {
  const en = locale === 'en';
  const owners = new Map(play.players.map(player=>[player.id,player]));
  const lines = [], routeIds = [];
  for (const player of players) {
    const routes = play.routes.filter(r=>r.playerId === player.id && !r.optional && ['route','block'].includes(r.kind));
    const name = player.label.replace(/[\r\n|*]/g,' ').trim();
    if (!routes.length) {
      lines.push('- **' + name + '** · ' + (en ? 'No active route or block.' : '暂无主路线或阻挡任务。'));
      continue;
    }
    routes.forEach((route,index)=>{
      const label = name + (routes.length === 1 ? '' : ' (' + (index+1) + ')');
      lines.push('- **' + label + '** · ' + pathSummary(route,routeFacts(route,owners),en,flag,trial));
      routeIds.push(route.id);
    });
  }
  return {lines,routeIds};
}

export function routeReport(play, players, {locale,flag,staged}={}) {
  const {lines,routeIds} = measuredAssignments(play,players,{locale,flag});
  const playerIds = players.map(p=>p.id), en = locale === 'en';
  const title = staged ? (en ? 'Pending preview' : '待应用预览') : (en ? 'Current diagram' : '当前战术');
  return {kind:'answer',message:'### ' + title + '\n' + lines.join('\n'),playerIds,routeIds,highlights:[...playerIds,...routeIds]};
}

// A transfer can change the same assignment more than once. Measure the
// final diagram, not a succession of intermediate route descriptions.
export function trialReport(proposal, {locale,flag,staged}) {
  const {effects,play} = proposal, en = locale === 'en';
  const lines = [], targets = new Set();
  for (const effect of effects) {
    if (effect.formation || effect.kind==='zone') lines.push('- '+effect.text);
    if (['route','timing','route_exchange'].includes(effect.kind))
      for (const id of effect.playerIds) targets.add(id);
  }
  const players = play.players.filter(p=>targets.has(p.id));
  lines.push(...measuredAssignments(play,players,{locale,flag,trial:true}).lines);
  if (!lines.length) return;
  const limited = effects.filter(effect=>effect.adapted || effect.clippedAtBoundary);
  if (limited.length) {
    // A player who received an adjusted path in an intermediate step may
    // already have passed it on. Keep that note tied to the actual step.
    const steps = limited.map(effect=>{
      const labels = effect.limitedLabels || effect.playerLabels;
      const prefix = effects.length===1 ? '' : en ? 'Step '+(effect.index+1)+' ' : '第 '+(effect.index+1)+' 步 ';
      const unit = flag ? (en ? ' grid yd' : ' 图示码') : (en ? ' yd' : ' 码');
      const depth = !effect.depthLimited ? '' : en
        ? ' (requested '+effect.requestedDepthYards+unit+', actual '+effect.depthYards+unit+')'
        : '（请求 '+effect.requestedDepthYards+unit+'，实际 '+effect.depthYards+unit+'）';
      return prefix+labels.join(' / ').replace(/[\r\n|*]/g,' ').trim()+depth;
    });
    lines.push(steps.join(en ? ', ' : '、') + (en ? ' · Shortened to fit the field.' : ' · 受球场边界限制，路线已缩短。'));
  }
  const title = staged ? (en ? 'Simulation on the pending preview' : '基于待应用预览的试算')
    : (en ? 'Simulation on the current diagram' : '基于当前战术的试算');
  return '### '+title+(en ? ' · No changes made' : ' · 未改图')+'\n'+lines.join('\n');
}
