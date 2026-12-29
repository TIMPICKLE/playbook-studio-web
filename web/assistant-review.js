import { createAnimationSampler, scheduledRouteEnd } from './model.js';
import { project, routeDepthYards, UNITS_PER_YARD_X, UNITS_PER_YARD_Y } from './field-metrics.js';
import { getPlayLeague } from './game-formats.js';
import { positionLabel } from './assistant-display.js';

// Measurements use the same diagram grid and motion model as the editor.
// Neither a close approach nor a drawn throw establishes a real game outcome.

// Only the 11-player field is calibrated. On other formats, compare spacing
// in a top-down drawing using the width of the pitch as the unit.
const origin = project({x:0,y:0}), corner = project({x:100,y:100});
const aspect = (corner.y-origin.y)/(corner.x-origin.x);
const pointInUnits = (p,calibrated) => calibrated
  ? {x:p.x/UNITS_PER_YARD_X, y:p.y/UNITS_PER_YARD_Y}
  : {x:p.x, y:p.y*aspect};
const end = route => route.delay + route.duration;
const point = p => Number.isFinite(p.x) && Number.isFinite(p.y);
const number = n => Number(n.toFixed(1)).toFixed(1);

// Keep tenths on the running clock and show finer precision on frozen frames.
export const rehearsalTimeLabel = n => Math.abs(n-Number(number(n)))<1e-9 ? number(n) : String(Number(n.toFixed(3)));

// Each runner keeps their own sequence of line segments. Even on a dense
// board, a bend adds work only for pairs involving that particular runner.
function reviewTrack(sampler, runner, finish, calibrated) {
  let frames = sampler.movementFrames?.(runner.player);
  const fixed = !!frames;
  if (!frames) {
    // A block can follow a moving opponent. Keep its timeline bounded and
    // verify any candidate against the actual positions before reporting it.
    const times = new Set([0,runner.end,finish]);
    for (let i=1;i<finish*10;i++) times.add(i/10);
    for (const path of [runner.motion,runner.route]) if (path) {
      times.add(path.delay);
      times.add(end(path));
    }
    frames = [...times].sort((a,b)=>a-b).map(time=>({time,...sampler.playerAt(runner.player,time)}));
  }
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of frames) {
    const {x,y} = pointInUnits(p,calibrated);
    p.x=x; p.y=y;
    left=Math.min(left,x); right=Math.max(right,x);
    top=Math.min(top,y); bottom=Math.max(bottom,y);
  }
  const last = frames.at(-1);
  if (last.time<finish) frames.push({time:finish,x:last.x,y:last.y});
  return {runner,frames,fixed,left,right,top,bottom};
}

export function closestApproach(sampler, runners, single, calibrated, {skipStartOverlap = false} = {}) {
  if (runners.length<2 || (single && !runners.some(r=>r.player===single))) return null;
  const finish = Math.max(...runners.map(r=>r.end));
  const tracks = runners.map(r=>reviewTrack(sampler,r,finish,calibrated));
  const at = (r,time) => pointInUnits(sampler.playerAt(r.player,time),calibrated);
  function distance(a,b,time) {
    const p = at(a,time), q = at(b,time);
    return Math.hypot(p.x-q.x,p.y-q.y);
  }
  let best, minimum = Infinity;
  function consider(a,b,time,squared,fixed) {
    if (squared>minimum) return;
    if (!fixed) squared = distance(a,b,time)**2;
    if (!best || squared<minimum || (squared===minimum && time<best.time)) {
      minimum=squared;
      best={a,b,time};
    }
  }
  for (let i=0;i<tracks.length;i++) for (const b of tracks.slice(i+1)) {
    const a = tracks[i];
    if (single && a.runner.player!==single && b.runner.player!==single) continue;
    const fixed = a.fixed && b.fixed;
    if (fixed) {
      const dx = Math.max(0,a.left-b.right,b.left-a.right);
      const dy = Math.max(0,a.top-b.bottom,b.top-a.bottom);
      if (dx*dx+dy*dy>minimum) continue;
    }
    const until = Math.max(a.runner.end,b.runner.end);
    let x = a.frames[0].x-b.frames[0].x, y = a.frames[0].y-b.frames[0].y;
    let separating = skipStartOverlap && x===0 && y===0;
    if (!separating) consider(a.runner,b.runner,0,x*x+y*y,fixed);
    // Walk the union of just these two trajectories. On each interval
    // their relative position is linear, so project the origin onto it.
    let ia=1, ib=1, start=0;
    while (start<until && (!best || minimum>0 || start<best.time)) {
      const p = a.frames[ia-1], q = a.frames[ia];
      const u = b.frames[ib-1], v = b.frames[ib];
      const time = Math.min(q.time,v.time,until);
      const ta = (time-p.time)/(q.time-p.time), tb = (time-u.time)/(v.time-u.time);
      const nextX = p.x+(q.x-p.x)*ta - (u.x+(v.x-u.x)*tb);
      const nextY = p.y+(q.y-p.y)*ta - (u.y+(v.y-u.y)*tb);
      if (separating) {
        separating = nextX*nextX+nextY*nextY < (calibrated ? .25 : 1);
      } else {
        const dx = nextX-x, dy = nextY-y, speed2 = dx*dx+dy*dy;
        const t = speed2 ? Math.max(0,Math.min(1,-(x*dx+y*dy)/speed2)) : 0;
        consider(a.runner,b.runner,start+(time-start)*t,(x+dx*t)**2+(y+dy*t)**2,fixed);
        if (!fixed && t!==1) consider(a.runner,b.runner,time,nextX*nextX+nextY*nextY,fixed);
      }
      if (time===q.time) ia++;
      if (time===v.time) ib++;
      start=time; x=nextX; y=nextY;
    }
  }
  if (!best) return null;
  const time = Number(best.time.toFixed(8));
  return {...best,time,gap:distance(best.a,best.b,time)};
}

export function assistantReview({play, selectedPlayerIds = [], staged = false},locale) {
  const calibrated = getPlayLeague(play)===11;
  const english = locale === 'en', say = (en,zh) => english ? en : zh;
  const seconds = n => rehearsalTimeLabel(n) + say(' s',' 秒');
  const yards = n => number(n) + say(' yd',' 码');
  const depth = p => {
    const value = routeDepthYards(p.y);
    if (Math.abs(value)<.05) return say('at the line','开球线上');
    if (!calibrated) return value<0 ? say('behind the line','开球线后') : say('downfield','开球线前');
    return value < 0 ? say(`${yards(-value)} behind the line`,`开球线后 ${yards(-value)}`)
      : say(`${yards(value)} downfield`,`开球线前 ${yards(value)}`);
  };
  const rows = [];
  if (!play || play.reference) return {rows,reason:'reference'};
  const players = (play.players || []).filter(point);
  const selected = players.filter(p=>selectedPlayerIds.includes(p.id));
  if (selected.length !== new Set(selectedPlayerIds).size) return {rows,reason:'missing'};
  const side = selected[0]?.side || (play.book === 'defense' ? 'defense' : 'offense');
  const group = selected.length>1 ? selected : players.filter(p=>p.side===side);
  if (!group.length) return {rows,reason:'empty'};
  const names = p => positionLabel(players,p,english);
  const routes = (play.routes || []).filter(r=>!r.optional && r.points?.length>1 && r.points.every(point)
    && Number.isFinite(r.delay) && r.duration>0 && end(r)<=20);
  const sampler = createAnimationSampler({...play,routes});
  const paths = group.map(player=>{
    const mine = routes.filter(r=>r.playerId===player.id && r.kind!=='pass');
    const motion = mine.find(r=>r.kind==='motion');
    const route = mine.find(r=>r.kind==='route') || mine.find(r=>r.kind==='block');
    const active = [motion,route].filter(Boolean), motionEnd = motion ? end(motion) : 0;
    return {player,route,motion,routeIds:active.map(r=>r.id),
      start:active[0]?.delay || 0,end:route ? Math.max(motionEnd,scheduledRouteEnd(route,motionEnd)) : motionEnd};
  });
  const source = staged ? say('Unapplied preview','待确认预览') : say('Current play','当前战术');
  function add(kind,title,text,time,people,routeIds,question,extra={}) {
    rows.push({kind,title,text,time,playerIds:people.map(p=>p.id),routeIds,
      prompt:say(`${source} · Local rehearsal. ${title}. ${text}. ${question} Check the diagram and flag what is unknown.`,
        `${source}的本地演练中，${title}，${text}。${question}请核对图面并说明仍需确认的信息。`),...extra});
  }
  // Without an explicit group, compare running routes on our side only. The
  // intentional proximity of blockers would otherwise dominate every review.
  const runners = selected.length>1 ? paths : paths.filter(p=>p.route?.kind==='route' || p.motion);
  const closest = closestApproach(sampler,runners,selected.length===1 ? selected[0] : null,calibrated);
  if (closest) {
    const {a,b,time} = closest, gap = Number(closest.gap.toFixed(1));
    const pair = `${names(a.player)} · ${names(b.player)}`;
    const unit = n => calibrated ? yards(n) : say(`${number(n)}% of diagram width`,`图宽的 ${number(n)}%`);
    const measurement = closest.gap>0 && gap===0 ? '< '+unit(.1) : unit(gap);
    add('spacing',say(`${pair} closest spacing`,`${pair} 最小间距`),
      say(`${measurement} at ${seconds(time)}`,`${seconds(time)} 时相距 ${measurement}`),time,
      [a.player,b.player],[...a.routeIds,...b.routeIds],
      say('Is this spacing intentional? What timing adjustment could we rehearse?',
        '这处间距可能有什么战术意图？训练时如何调整起跑时机来验证？'),calibrated?{yards:gap}:{widthPercent:gap});
  }
  const {holderId,receiverId,passAt,arriveAt} = play.ball || {};
  const holder = players.find(p=>p.id===holderId), receiver = players.find(p=>p.id===receiverId);
  if (holder && receiver && holder!==receiver && passAt>=0 && arriveAt>passAt && arriveAt<=15
    && (!selected.length || selected.some(p=>p===holder || p===receiver))) {
    const target = sampler.playerAt(receiver,arriveAt);
    const flight = routes.findLast(r=>r.kind==='pass' && r.playerId===holderId);
    const path = paths.find(r=>r.player===receiver);
    add('pass',say(`${names(holder)} → ${names(receiver)} planned pass`,`${names(holder)} → ${names(receiver)} 计划传球`),
      say(`Release ${seconds(passAt)} · arrival ${seconds(arriveAt)} · ${depth(target)}`,
        `${seconds(passAt)} 出手 · ${seconds(arriveAt)} 到达 · ${depth(target)}`),
      arriveAt,[holder,receiver],[...(path?.routeIds || []),...(flight ? [flight.id] : [])],
      say('Where should we check the release against the receiver’s break?','训练时应如何核对出手时机与接球手变向的配合？'));
  }
  const focus = selected.length ? paths.filter(p=>selected.includes(p.player))
    : [paths.find(p=>p.player===receiver) || runners[0] || paths.find(p=>p.routeIds.length) || paths[0]];
  for (const path of focus.slice(0,2)) {
    const {player,routeIds,start,end:finish} = path;
    if (routeIds.length) {
      const position = sampler.playerAt(player,finish);
      const movement = path.route?.kind==='block' ? say('block','阻挡') : path.route ? say('route','路线') : say('motion','预动');
      add('path',`${names(player)} · ${movement}`,
        say(`${seconds(start)} – ${seconds(finish)} · ends ${depth(position)}`,
          `${seconds(start)} 至 ${seconds(finish)} · 终点在${depth(position)}`),
        finish,[player],routeIds,say('What should this player watch for during the assignment?','这名球员在执行时应观察什么？'));
    } else {
      const position = sampler.playerAt(player,0);
      add('alignment',say(`${names(player)} alignment`,`${names(player)} 起始站位`),
        say(`${depth(position)} · no active movement`,`${depth(position)} · 未设有效跑动`),0,[player],[],
        say('Which assignment needs confirming before adding a route?','设计跑动前需要先确认哪些职责？'));
    }
  }
  return {rows};
}
