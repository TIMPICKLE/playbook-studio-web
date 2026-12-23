import { formatFilmTime } from './coach-film-model.js';
import { routeDepthYards } from './field-metrics.js';
import { getPlayLeague } from './game-formats.js';

// The requested depth can be a break depth, clipped by the field or irrelevant
// for a screen. Use the drawn endpoint and identify the line of scrimmage.
function routeFinish(route,en) {
  const depth=Number(routeDepthYards(route.points.at(-1).y).toFixed(1));
  const yards=Math.abs(depth);
  if (!depth) return en?'Ends on the line':'图上终点在开球线';
  if (depth<0) return en?`Ends ${yards} yd behind the line`:`图上终点在开球线后 ${yards} 码`;
  return en?`Ends ${yards} yd downfield`:`图上终点在开球线前 ${yards} 码`;
}

// Shared snapshots deliberately omit the roster. Distinguish repeated roles
// by their starting alignment, never by their order during playback.
export function positionLabels(players, locale) {
  const groups = new Map();
  for (const player of players) {
    const label = player.label.trim() || (locale === 'en' ? 'Player' : '球员');
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(player);
  }
  const labels = new Map();
  for (const [label, peers] of groups) {
    peers.sort((a,b) => a.x - b.x || a.y - b.y);
    const split = peers.length === 2 && peers[0].x < 50 && peers[1].x > 50;
    const sides = locale === 'en' ? ['L','R'] : ['左','右'];
    peers.forEach((p,i) => labels.set(p.id, peers.length === 1 ? label : `${label} ${split ? sides[i] : i + 1}`));
  }
  return labels;
}

export function practiceGuide(play, timeline, labels, selected, locale) {
  const en = locale === 'en';
  const {holderId, receiverId, passAt, arriveAt} = play.ball;
  const details = [];
  const moments = new Map();
  function add(at, label) {
    if (!timeline.hasMotion) return;
    // A route ending at .1 + .2 and the catch at .3 are one teaching stop.
    // Add ball events last so seeking uses the authored ball time.
    const seconds = formatFilmTime(at,true);
    const previous = moments.get(seconds);
    moments.set(seconds,{at,seconds,label:previous ? `${previous.label} · ${label}` : label});
  }

  if (selected) {
    details.push(labels.get(selected));
    if (selected === holderId) details.push(en ? 'Ball carrier' : '持球');
    if (timeline.canPass && selected === receiverId) details.push(en ? 'Receiver' : '接球目标');
    const drawn = play.routes.filter(r => r.playerId === selected);
    const primary = drawn.filter(r => !r.optional && r.kind !== 'pass');
    // Follow animatedPlayer's motion → route (or block) precedence. The
    // separate ball clock, not any drawn pass line, controls release/arrival.
    const move = primary.find(r => r.kind === 'route') || primary.find(r => r.kind === 'block');
    let afterMotion = 0;
    for (const route of primary.filter(r => r.kind === 'motion')) {
      const until = route.delay + route.duration;
      if (until <= afterMotion) continue;
      const motion = en ? 'Motion' : '移位';
      details.push(motion);
      add(Math.max(afterMotion,route.delay),motion);
      add(until,en ? 'Set' : '移位结束');
      afterMotion = until;
    }
    if (move) {
      const block = move.kind === 'block';
      const action = block ? (en ? 'Block' : '阻挡') : (en ? 'Route' : '跑动');
      const {intent} = move;
      const end = move.delay + move.duration;
      if (end > afterMotion) {
        details.push(intent && !block ? intent.concept : action);
        if (intent && !block && getPlayLeague(play)===11) details.push(routeFinish(move,en));
        add(Math.max(move.delay,afterMotion),block ? action : (en ? 'Start route' : '起跑'));
        add(end,block ? (en ? 'Block ends' : '阻挡结束') : (en ? 'Finish' : '路线终点'));
      }
    }
    if (drawn.some(r => r.optional)) details.push(en ? 'Option shown' : '有备选路线');
    if (details.length === 1) details.push(en ? 'No movement marked' : '图中未标明跑动');
  } else {
    details.push(timeline.hasMotion ? (en ? 'Key moments' : '关键时刻') : (en ? 'Static alignment' : '静态站位'));
  }

  const teamFrames = moments.size === 0;
  if (teamFrames) add(0,en ? 'Start' : '站位');
  if (timeline.canPass) {
    add(passAt,`${labels.get(holderId)} ${en ? 'release' : '出手'}`);
    add(arriveAt,`${labels.get(receiverId)} ${en ? 'catch' : '接球'}`);
  }
  if (teamFrames) add(timeline.duration,en ? 'End' : '结束');
  return {
    summary:details.join(' · '),
    moments:[...moments.values()].sort((a,b) => a.at-b.at)
  };
}
