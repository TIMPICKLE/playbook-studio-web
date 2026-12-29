import { createAnimationSampler } from './model.js';
import { routeDepthYards, UNITS_PER_YARD_Y } from './field-metrics.js';
import { getPlayLeague } from './game-formats.js';
import { project } from './field.js';

// Measurements use the same diagram grid and motion model as the editor.
// Neither a close approach nor a drawn throw establishes a real game outcome.
const GRID_X = 1.875;
// Only the 11-player field is calibrated. On other formats, compare spacing
// in a top-down drawing using the width of the pitch as the unit.
const origin = project({x:0,y:0}), corner = project({x:100,y:100});
const aspect = (corner.y-origin.y)/(corner.x-origin.x);
const distance = (a,b,calibrated) => calibrated
  ? Math.hypot((a.x-b.x)/GRID_X,(a.y-b.y)/UNITS_PER_YARD_Y)
  : Math.hypot(a.x-b.x,(a.y-b.y)*aspect);
const end = route => route.delay + route.duration;
const point = p => Number.isFinite(p.x) && Number.isFinite(p.y);
const number = n => Number(n.toFixed(1)).toFixed(1);

export function closestApproach(sampler, runners, single, calibrated) {
  const pairs = [];
  for (let i=0; i<runners.length; i++) {
    const a = runners[i];
    for (const b of runners.slice(i+1)) {
      if (single && a.player !== single && b.player !== single) continue;
      pairs.push([a,b]);
    }
  }
  if (!pairs.length) return null;
  // Evaluate both players at the same instant. Sample the end even if a
  // fractional duration falls between grid points, and reuse positions per tick.
  const finish = Math.max(...runners.map(r=>r.end));
  let best;
  for (let tick=0; tick<=Math.ceil(finish*10); tick++) {
    const time = Math.min(tick/10,finish);
    const positions = new Map(runners.map(r=>[r,sampler.playerAt(r.player,time)]));
    for (const [a,b] of pairs) {
      if (time > Math.max(a.end,b.end)) continue;
      const gap = distance(positions.get(a),positions.get(b),calibrated);
      if (!best || gap < best.gap) best = {a,b,time,gap};
    }
  }
  return best;
}

export function assistantReview({play, selectedPlayerIds = [], staged = false},locale) {
  const calibrated = getPlayLeague(play)===11;
  const english = locale === 'en', say = (en,zh) => english ? en : zh;
  const seconds = n => number(n) + say(' s',' 秒');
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
  const names = p => {
    const label = p.label || say('Player','球员');
    if (players.filter(other=>other.label===p.label).length<2 && p.label) return label;
    const position = players.filter(other=>other.label===p.label).sort((a,b)=>a.x-b.x).indexOf(p)+1;
    return say(`${label} (#${position} from left)`,`${label}（左起第 ${position} 名）`);
  };
  const routes = (play.routes || []).filter(r=>!r.optional && r.points?.length>1 && r.points.every(point)
    && Number.isFinite(r.delay) && r.duration>0 && end(r)<=20);
  const sampler = createAnimationSampler({...play,routes});
  const paths = group.map(player=>{
    const mine = routes.filter(r=>r.playerId===player.id && r.kind!=='pass');
    const motion = mine.find(r=>r.kind==='motion');
    const route = mine.find(r=>r.kind==='route') || mine.find(r=>r.kind==='block');
    const active = [motion,route].filter(Boolean);
    return {player,route,motion,routeIds:active.map(r=>r.id),
      start:active[0]?.delay || 0,end:Math.max(0,...active.map(end))};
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
