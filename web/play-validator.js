import { createAnimationSampler } from './model.js';
import { routeDepthYards, UNITS_PER_YARD_X } from './field-metrics.js';
import { getPlayLeague } from './game-formats.js';
import { closestApproach } from './assistant-review.js';
import { coverageRoutes, blockLosses } from './defense-impact.js';

const label = p => p.label.replace(/[\r\n|*]/g,' ').trim();
const round = n => Number(n.toFixed(2));
const finish = r => r.delay + r.duration;

// Use the animation's actual receiving position, not a route's last waypoint.
// The arrival is an authored event, never a prediction of a completed catch.
export function passEvidence(play,locale,sampler = createAnimationSampler(play)) {
  const {holderId,receiverId,passAt,arriveAt} = play.ball;
  const holder = play.players.find(p=>p.id===holderId);
  const receiver = play.players.find(p=>p.id===receiverId);
  if (!holder || !receiver || holder===receiver) return;
  const en = locale==='en', name = label(receiver);
  const mine = play.routes.filter(r=>!r.optional && r.playerId===receiverId);
  const path = mine.find(r=>r.kind==='route'), motion = mine.find(r=>r.kind==='motion');
  const flight = play.routes.findLast(r=>!r.optional && r.kind==='pass' && r.playerId===holderId);
  const target = sampler.playerAt(receiver,arriveAt);
  const d = round(routeDepthYards(target.y)), x = round((target.x-50)/UNITS_PER_YARD_X);
  const unit = getPlayLeague(play)===11 ? (en?' yd':' 码') : (en?' grid yd':' 图示码');
  const depth = !d ? (en?'at LOS':'争球线上') : en ? Math.abs(d)+unit+(d>0?' downfield':' behind LOS')
    : (d>0?'争球线前 ':'争球线后 ')+Math.abs(d)+unit;
  const lateral = !x ? (en?'center':'正中') : en ? Math.abs(x)+unit+(x>0?' right of center':' left of center')
    : (x>0?'中线右侧 ':'中线左侧 ')+Math.abs(x)+unit;
  const text = label(holder)+' → '+name+(en
    ? ' · release '+passAt+' s · arrival '+arriveAt+' s · target '+depth+', '+lateral
    : ' · '+passAt+' 秒出手 · '+arriveAt+' 秒到达 · 接球点在'+depth+'，'+lateral);
  const result = {text,target,playerIds:[holderId,receiverId],time:arriveAt,routeIds:[motion,path,flight].filter(Boolean).map(r=>r.id)};
  if (motion && arriveAt>=motion.delay && arriveAt<finish(motion)) {
    result.code = 'catch-in-motion';
    result.warning = en ? name+' is still in motion at arrival. Check the snap and release.' : '球到时 '+name+' 仍在预动，请核对开球和出手时机。';
  } else if (path && arriveAt<path.delay-1e-9) {
    const early = round(path.delay-arriveAt);
    result.code = 'catch-before-start';
    result.warning = en ? 'Ball arrives '+(early||'<0.01')+' s before '+name+' starts at '+round(path.delay)+' s.'
      : '球比 '+name+' 起跑早到 '+(early||'不到 0.01')+' 秒，主路线在 '+round(path.delay)+' 秒启动。';
    // Offer a draft only when the local pass command can address one player
    // and won't replace a coach's custom flight. Preserve the flight time.
    const arrival = round(path.delay + Math.min(1,path.duration/2));
    const release = round(arrival - (arriveAt-passAt));
    if (release>=0 && release<=10 && arrival>release && arrival<=15 && (!flight || flight.points.length===2)
      && /^[a-z][a-z0-9-]{0,9}$/i.test(name) && play.players.filter(p=>label(p).toLowerCase()===name.toLowerCase()).length===1) {
      result.prompt = en ? 'Pass to '+name+', release at '+release+' s, arrive at '+arrival+' s'
        : '传给 '+name+'，'+release+' 秒出手、'+arrival+' 秒到达';
    }
  }
  if (motion && passAt<finish(motion)-1e-9 && arriveAt>=finish(motion)) {
    result.releaseWarning = en ? 'Release precedes the end of '+name+'’s motion. Check the snap.'
      : '出手时 '+name+' 的预动尚未结束，请核对开球时间。';
  }
  return result;
}

// Advisory checks run over a single final snapshot. A step that was reverted,
// reassigned or superseded must not leave behind a warning on another player.
export function validateTactics(play,{before,locale,effects=[],snapshots=[]}={}) {
  const en = locale==='en', issues = [];
  if (!play || play.reference) return {issues,unavailable:true};
  const size = getPlayLeague(play), calibrated = size===11;
  const sampler = createAnimationSampler(play), pass = passEvidence(play,locale,sampler);
  const players = new Map(play.players.map(p=>[p.id,p])), paths = play.routes.filter(r=>!r.optional && r.kind!=='pass');
  function add(code,text,playerIds,routeIds=[],time=0,prompt) {
    issues.push({code,text,playerIds,routeIds,time,prompt:prompt || (en
      ? 'Review this on the preview and suggest an adjustment. '+text
      : '请根据预览核对这个问题，建议如何调整。'+text)});
  }
  if (pass?.warning) add(pass.code,pass.warning,pass.playerIds,pass.routeIds,pass.time,pass.prompt);
  if (pass?.releaseWarning) add('release-before-motion-end',pass.releaseWarning,pass.playerIds,pass.routeIds,play.ball.passAt);
  // Earlier turns may have introduced a target that the latest front removed.
  // Keep each lost contact once, ignoring free landmarks and repaired stages.
  const losses = new Map();
  function remember({routeId,index,label}) {
    if (!losses.has(routeId)) losses.set(routeId,new Map());
    losses.get(routeId).set(index,{label});
  }
  for (const base of new Set([before,...snapshots].filter(Boolean)))
    blockLosses(base,play).lostContacts.forEach(remember);
  // A target may have been assigned and removed within one proposal, so
  // neither the original diagram nor any turn snapshot ever contained it.
  for (const effect of effects) effect.lostContacts?.forEach(remember);
  for (const route of paths.filter(r=>r.kind==='block')) {
    const owner = players.get(route.playerId);
    const contacts = losses.get(route.id) || new Map();
    route.blockTargets?.forEach((id,index)=>{if (id && !players.has(id)) contacts.set(index,null);});
    for (const [index,old] of contacts) {
      if (index>=route.points.length-1 || (old && route.blockTargets?.[index] !== null)) continue;
      const link = label(owner)+(old ? ' → '+label(old) : '');
      add('block-target',en ? link+' · stage '+(index+1)+' lost its blocking target.'
        : link+' · 第 '+(index+1)+' 段阻挡目标失联，请重新指定对位。',[owner.id],[route.id]);
      issues.at(-1).contact = index;
    }
  }
  const coverage = coverageRoutes(play), zones = new Set();
  for (const zone of play.zones) {
    if (!zone.coverageRouteId) continue;
    const route = coverage.get(zone.coverageRouteId), end = route?.points.at(-1);
    if (!route || zones.has(route.id) || zone.x!==end.x || zone.y!==end.y)
      add('coverage-link',en?'Verify the owner and landmark of this coverage area.':'请核对防区归属和落点。',route?[route.playerId]:[],route?[route.id]:[]);
    zones.add(zone.coverageRouteId);
  }
  const changed = new Map();
  for (const effect of effects) for (const id of effect.routeIds || []) {
    if (effect.kind!=='timing') changed.set(id,!effect.limitedRouteIds || effect.limitedRouteIds.includes(id) ? effect : null);
  }
  const runners = [];
  for (const player of play.players) {
    const own = paths.filter(r=>r.playerId===player.id), name = label(player);
    const primary = own.filter(r=>r.kind==='route' || r.kind==='block'), motions = own.filter(r=>r.kind==='motion');
    const route = primary.find(r=>r.kind==='route'), motion = motions[0];
    if (primary.length>1 || motions.length>1)
      add('multiple-assignments',en ? name+' has overlapping assignments. Confirm the primary path.' : name+' 有多条主任务或预动，请确认演练采用哪条。',[player.id],own.map(r=>r.id));
    if (motion && route) {
      const start = route.points[0], end = motion.points.at(-1);
      if (route.delay<finish(motion)-1e-9 || Math.hypot(start.x-end.x,start.y-end.y)>.01)
        add('motion-continuity',en ? name+' does not start the route at the end of motion.' : name+' 的预动和主路线在时序或位置上不连续。',[player.id],[motion.id,route.id],finish(motion));
    }
    for (const r of own) {
      const points = r.points, end = points.at(-1), pivot = points[1];
      if (points.some((p,i)=>i && p.x===points[i-1].x && p.y===points[i-1].y) ||
          (r.intent?.concept==='slant' && (end.y>=pivot.y || end.x===pivot.x))) {
        add('shape',en ? name+' has a collapsed segment or a flat/backward slant.' : name+' 的路线有重合点，或斜插段没有向前推进。',[player.id],[r.id],finish(r));
      } else if (changed.get(r.id)?.clippedAtBoundary || changed.get(r.id)?.adapted) {
        add('boundary',en ? name+' was adjusted at the field boundary. Check the final break.' : name+' 的路线受球场边界限制，请确认实际折点。',[player.id],[r.id],finish(r));
      }
    }
    const active = [motion,route].filter(Boolean);
    if (active.length) runners.push({player,routeIds:active.map(r=>r.id),end:Math.max(...active.map(finish))});
  }
  for (const side of ['offense','defense']) {
    const unit = play.players.filter(p=>p.side===side);
    if (!unit.length) continue;
    const title = side==='offense' ? (en?'Offense':'进攻') : (en?'Defense':'防守');
    if (unit.length!==size) add('personnel',title+' '+unit.length+'/'+size+(en?' · check personnel or confirm a partial diagram.':' 人，请确认是否只画了部分阵容。'),unit.map(p=>p.id));
    const seen = new Map();
    for (const p of unit) {
      const key = p.x+','+p.y, other = seen.get(key);
      if (other) add('alignment',label(other)+' / '+label(p)+(en?' start in the same spot.':' 起始站位重合。'),[other.id,p.id]);
      seen.set(key,p);
    }
    const close = closestApproach(sampler,runners.filter(r=>r.player.side===side),null,calibrated);
    if (!close || close.gap>=(calibrated ? .5 : 1)) continue;
    const {a,b,time,gap} = close;
    if (time===0 && gap===0) continue;
    const pair = label(a.player)+' / '+label(b.player), distance = round(gap)+(calibrated ? (en?' yd':' 码') : (en?'% of diagram width':'% 图宽'));
    add('spacing',en ? pair+' are '+distance+' apart at '+time+' s. Check the intended spacing.'
      : pair+' 在 '+time+' 秒时相距 '+distance+'，请确认是否有意交叉。',[a.player.id,b.player.id],[...a.routeIds,...b.routeIds],time);
  }
  return {pass,issues};
}
