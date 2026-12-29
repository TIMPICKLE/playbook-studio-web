import test from 'node:test';
import assert from 'node:assert/strict';
import { animatedPlayer, createAnimationSampler, sampledRoute } from '../web/model.js';
import { assistantReview, closestApproach } from '../web/assistant-review.js';
import { validateTactics } from '../web/play-validator.js';
import { UNITS_PER_YARD_X, UNITS_PER_YARD_Y } from '../web/field-metrics.js';

function pair(points, other, {delay=0,duration=1,smooth=false}={}) {
  const players = [points,other].map(([p],i)=>({id:'p'+i,label:i?'Y':'X',side:'offense',...p}));
  const routes = [points,other].map((path,i)=>({
    id:'r'+i,playerId:players[i].id,kind:'route',delay,duration,points:path,smooth,
  }));
  return {players,routes,zones:[],ball:{},book:'offense'};
}
const warning = play => validateTactics(play,{locale:'en'}).issues.find(i=>i.code==='spacing');
const measure = play => assistantReview({play},'en').rows.find(i=>i.kind==='spacing');
function distance(play,time) {
  const [a,b] = play.players.map(p=>animatedPlayer(play,p,time));
  return Math.hypot((a.x-b.x)/UNITS_PER_YARD_X,(a.y-b.y)/UNITS_PER_YARD_Y);
}

test('a reversal inside a single tick is checked at its actual arrival time',()=>{
  const play = pair([{x:40,y:50},{x:41.1,y:50},{x:20.2,y:50}],[{x:41.05,y:49.95},{x:42.05,y:50.95}]);
  assert.ok(distance(play,0)>.5 && distance(play,.1)>.5);
  assert.ok(distance(play,.05)<1e-10);
  assert.equal(warning(play)?.time,.05);
  assert.equal(measure(play)?.time,.05);
  play.routes[1].points.forEach(p=>{p.y+=2;});
  assert.equal(warning(play),undefined);
});

test('a meeting on a short segment between two bends uses the same clock as rehearsal',()=>{
  const play = pair([{x:20,y:50},{x:24,y:50},{x:20,y:50},{x:40,y:50}],
    [{x:22,y:42},{x:22,y:62}],{duration:.7});
  // Make the crossing on the return leg, at 6/28 of a second-scaled path.
  play.routes[1].points = [{x:22,y:44},{x:22,y:72}];
  assert.ok(distance(play,.15)<1e-10);
  assert.equal(warning(play)?.time,.15);
  assert.equal(measure(play)?.time,.15);
});

test('sampled curves, pre-snap motion and holds retain their physical timestamps',()=>{
  const play = pair([{x:20,y:60},{x:40,y:41},{x:58,y:60},{x:70,y:33}],
    [{x:45,y:30},{x:48,y:60}],{delay:.53,duration:2.82,smooth:true});
  play.players[0].x=13;
  play.routes.push({id:'m',kind:'motion',playerId:'p0',points:[{x:13,y:60},{x:18,y:62},{x:20,y:60}],delay:.1,duration:.3,smooth:true});
  const sampler = createAnimationSampler(play), frames = sampler.movementFrames(play.players[0]);
  assert.ok(frames.length >= sampledRoute(play.routes[0]).length);
  assert.equal(frames[0].time,0);
  assert.ok(frames.some(p=>p.time===.1) && frames.some(p=>p.time===.4) && frames.some(p=>p.time===.53));
  for (const [i,frame] of frames.entries()) {
    if (i>0) assert.ok(frame.time>frames[i-1].time);
    const expected = animatedPlayer(play,play.players[0],frame.time);
    assert.ok(Math.hypot(frame.x-expected.x,frame.y-expected.y)<1e-8);
  }
});

test('forty dense curved paths reuse their own motion samples instead of resampling the whole field',()=>{
  const players = Array.from({length:40},(_,i)=>({id:'p'+i,x:5+i%4,y:3+i*2.3}));
  const routes = players.map(({id,x,y},i)=>({
    id:'r'+i,playerId:id,kind:'route',delay:i/200,duration:9-i/100,smooth:true,
    points:Array.from({length:200},(_,j)=>({x:x+80*j/200,y:y+Math.sin(j*.35+i)*.8})),
  }));
  const runners = players.map((player,i)=>({player,route:routes[i],end:routes[i].delay+routes[i].duration}));
  const sampler = createAnimationSampler({players,routes}), query = sampler.playerAt;
  let calls = 0;
  sampler.playerAt = (...args) => { calls++; return query(...args); };
  const result = closestApproach(sampler,runners,null,true);
  assert.ok(result.gap>0 && result.gap<1);
  assert.ok(calls<=2*players.length,'synchronized sampler calls = '+calls);
  const [a,b] = [result.a,result.b].map(r=>query(r.player,result.time));
  assert.ok(Math.abs(result.gap-Math.hypot((a.x-b.x)/UNITS_PER_YARD_X,(a.y-b.y)/UNITS_PER_YARD_Y))<1e-8);
});

test('a smooth encounter between authored landmarks has no chord approximation bias',()=>{
  const play = pair([{x:12,y:72},{x:44,y:22},{x:68,y:63},{x:88,y:30}],
    [{x:20,y:30},{x:20,y:50}],{smooth:true});
  const at = .375, target = animatedPlayer(play,play.players[0],at);
  const start = {x:target.x,y:target.y-20*at};
  Object.assign(play.players[1],start);
  play.routes[1].points=[start,{x:start.x,y:start.y+20}];
  assert.ok(distance(play,at)<1e-10);
  assert.equal(warning(play)?.time,at);
  assert.equal(measure(play)?.time,at);
});

test('a repeated waypoint and an initial shared spot do not hide a later return',()=>{
  const play = pair([{x:20,y:55},{x:20,y:55},{x:22,y:55},{x:20,y:55},{x:56,y:55}],
    [{x:20,y:55},{x:20,y:55}]);
  assert.equal(warning(play)?.time,.1);
  assert.equal(measure(play)?.time,0);
  const sampler = createAnimationSampler(play);
  for (const player of play.players) {
    const frames=sampler.movementFrames(player);
    assert.ok(frames.every((p,i)=>i===0 || p.time>frames[i-1].time));
  }
});

test('a legacy block delayed by its motion is reviewed at its real finish without editing it',()=>{
  const play = pair([{x:40,y:67},{x:40,y:61}],[{x:38,y:53},{x:36,y:43}],{duration:4});
  play.routes[0].kind='block';
  play.routes.push({id:'m',kind:'motion',playerId:'p0',points:[{x:40,y:67},{x:37,y:67}],delay:0,duration:4});
  const original = structuredClone(play);
  const before = assistantReview({play,selectedPlayerIds:['p0']},'en').rows.find(item=>item.kind==='path');
  assert.equal(before.time,8);
  assert.match(before.text,/8\.0 s.*3\.0 yd/);
  assert.deepEqual(play,original);
});

test('dynamic targets are checked against live positions and never mutate the rehearsal',()=>{
  const play = pair([{x:40,y:67},{x:40,y:61}],[{x:40,y:57},{x:65,y:48}],{duration:2});
  play.players[1].side='defense';
  Object.assign(play.routes[0],{kind:'block',blockTargets:['p1']});
  const original = structuredClone(play);
  const sampler = createAnimationSampler(play);
  assert.equal(sampler.movementFrames(play.players[0]),null);
  const row = assistantReview({play,selectedPlayerIds:['p0','p1']},'en').rows.find(item=>item.kind==='spacing');
  assert.equal(row.yards,Number(distance(play,row.time).toFixed(1)));
  assert.deepEqual(play,original);
});

test('a sparse play can still describe a selected player without a role label',()=>{
  const play=pair([{x:40,y:60},{x:42,y:54}],[{x:60,y:70},{x:66,y:58}]);
  delete play.players[0].label;
  for (const locale of ['en','zh-CN']) {
    const rows=assistantReview({play,selectedPlayerIds:['p0']},locale).rows;
    assert.ok(rows.find(r=>r.kind==='path').title.startsWith(locale==='en'?'Player':'球员'));
  }
});
