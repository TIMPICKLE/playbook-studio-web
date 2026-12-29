import test from 'node:test';
import assert from 'node:assert/strict';
import { makePlay, starterWorkspace, validatePlay } from '../web/model.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { proposalConflicts } from '../web/assistant-conflicts.js';
import { changeText } from '../web/assistant-display.js';
import { trialReport } from '../web/assistant-route-report.js';
import { validateTactics } from '../web/play-validator.js';
import { providerMessages } from '../web/locales/assistant-provider.js';
import { UNITS_PER_YARD_X, routeDepthYards } from '../web/field-metrics.js';

const flood = () => starterWorkspace().plays.find(p => p.title.startsWith('Flood'));
const player = (play,label) => play.players.find(p => p.label === label);
const path = (play,playerId,kind='route') => play.routes.find(r => r.playerId === playerId && r.kind === kind && !r.optional);
const named = (playerId,concept,depthYards=8) => ({kind:'route',playerId,concept,depthYards});
const jet = playerId => ({kind:'motion',type:'jet',toward:'left',playerId});
const move = (playerId,dxYards) => ({kind:'move_player',playerId,dxYards});
const near = (value,expected) => assert.ok(Math.abs(value-expected) < 1e-6, value+' ≠ '+expected);
const limited = ({play,effects}) => validateTactics(play,{effects}).issues
  .filter(issue => issue.code === 'boundary').flatMap(issue => issue.routeIds);

test('short slants break before the finish, on either side and on or off the line', () => {
  const play = flood();
  for (const label of ['X','Y']) {
    const receiver = player(play,label);
    for (const depth of [.5,2,3,4,5,8]) {
      const {effects:[effect]} = proposeEdit(play,[named(receiver.id,'slant',depth)]);
      const [start,pivot,end] = effect.routes[0].points;
      assert.ok(start.y > pivot.y && pivot.y > end.y);
      assert.equal(start.x,pivot.x);
      assert.equal(effect.breakTo,'inside');
      assert.equal(effect.endDepthYards,depth);
      assert.equal(effect.depthYards,depth);
      assert.equal(effect.clippedAtBoundary,false);
      near(routeDepthYards(pivot.y),Math.min(depth*.6,3));
      near(Math.abs(end.x-start.x)/UNITS_PER_YARD_X,Math.min(depth*1.2,6));
    }
    const full = proposeEdit(play,[named(receiver.id,'slant',40)]).effects[0];
    assert.equal(full.clippedAtBoundary,true);
    assert.equal(full.endDepthYards,33.5);
  }
});

test('slant depth survives an exchange and an impossible finish fails atomically', () => {
  const play = flood(), x = player(play,'X').id, y = player(play,'Y').id;
  const exchanged = proposeEdit(play,[named(y,'slant',2),{kind:'route_exchange',mode:'swap',playerId:y,otherPlayerId:x}]);
  const [start,pivot,end] = path(exchanged.play,x).points;
  assert.ok(start.y > pivot.y && pivot.y > end.y && end.x > pivot.x);
  near(routeDepthYards(end.y),2);
  const saved = structuredClone(play);
  assert.throws(() => proposeEdit(play,[{...move(y,0),dyYards:6},named(y,'slant',2)]),{code:'assignment.slantDepth'});
  assert.deepEqual(play,saved);
  assert.match(providerMessages.en.operationErrors['assignment.slantDepth'],/slant/);
  assert.match(providerMessages['zh-CN'].operationErrors['assignment.slantDepth'],/终点/);
});

test('moving Flood Y distinguishes an ordinary shift, a shortened cut and an erased cut', () => {
  const play = flood(), y = player(play,'Y').id, saved = structuredClone(play);
  const free = proposeEdit(play,[move(y,1)]).effects[0];
  assert.ok(!free.clippedAtBoundary);
  near(free.routes[0].end.x-free.routes[0].start.x,22);
  for (const locale of ['en','zh-CN']) {
    const proposal = proposeEdit(play,[move(y,6)],{locale});
    const {effects:[effect],summary} = proposal;
    assert.equal(effect.clippedAtBoundary,true);
    assert.equal(effect.adapted,true);
    assert.ok(!effect.positionLimited);
    assert.deepEqual(effect.adjustments,[{routeId:path(play,y).id,axis:'x',beforeYards:11.73,afterYards:8.93}]);
    assert.deepEqual(effect.routes[0].end,{x:100,y:44});
    assert.match(changeText(summary),locale === 'en' ? /6 yd right.*boundary.*11\.73 → 8\.93 yd/ : /向右 6 码.*边界.*11\.73 → 8\.93 码/);
    assert.doesNotMatch(changeText(summary),/ · x /);
    assert.match(trialReport(proposal,{locale}),locale === 'en' ? /Y.*Shortened/ : /Y.*缩短/);
  }
  assert.throws(() => proposeEdit(play,[move(y,15)]),{code:'assignment.moveBoundary'});
  assert.deepEqual(play,saved);
  assert.match(providerMessages.en.operationErrors['assignment.moveBoundary'],/boundary/);
  assert.match(providerMessages['zh-CN'].operationErrors['assignment.moveBoundary'],/边界/);
});

test('a straight route along a sideline stays valid and reports only the limited marker', () => {
  const play = flood(), z = player(play,'Z').id;
  const {effects:[effect]} = proposeEdit(play,[move(z,10)]);
  assert.equal(effect.positionLimited,true);
  assert.ok(!effect.clippedAtBoundary);
  assert.equal(effect.routes[0].start.x,100);
  assert.equal(effect.routes[0].end.x,100);
  assert.match(changeText(effect.text),/站位已停在球场边界/);
});

test('a multi-cut drawing is fitted by axis, preserving bends on both boundaries', () => {
  const play = flood(), x = player(play,'X').id;
  const drawing = {kind:'route',playerId:x,points:[{x:6,y:20},{x:2,y:10},{x:1,y:5}]};
  const {effects:[,effect]} = proposeEdit(play,[drawing,{...move(x,-5),dyYards:15}]);
  assert.deepEqual(effect.adjustments.map(item=>item.axis),['x','y']);
  const [a,b,c,d] = effect.routes[0].points;
  assert.ok(a.x>b.x && b.x>c.x && c.x>d.x && a.y>b.y && b.y>c.y && c.y>d.y);
  near(d.x,0);
  near(d.y,0);
  near((b.x-a.x)/(d.x-a.x),7/12);
  near((b.y-a.y)/(d.y-a.y),47/62);
});

test('a shortened motion carries the following route even when it comes last in storage', () => {
  const play = flood(), y = player(play,'Y').id;
  const next = proposeEdit(play,[jet(y),named(y,'dig'),move(y,-25)]);
  const motion = path(next.play,y,'motion'), route = path(next.play,y);
  assert.ok(next.play.routes.indexOf(motion)>next.play.routes.indexOf(route));
  assert.equal(motion.points.at(-1).x,0);
  assert.deepEqual(route.points[0],motion.points.at(-1));
  assert.equal(route.delay,motion.duration);
  assert.equal(next.effects.at(-1).adjustments[0].routeId,motion.id);
  assert.deepEqual(next.effects.at(-1).limitedRouteIds,[motion.id]);
  assert.deepEqual(limited(next),[motion.id]);
  near(route.points.at(-1).x,8*UNITS_PER_YARD_X);
  validatePlay(next.play);
});

test('boundary review identifies only the affected swap destination for drawn and named cuts', () => {
  const play = flood(), y = player(play,'Y').id, z = player(play,'Z').id;
  for (const setup of [[],[named(y,'out')]]) {
    const swapped = proposeEdit(play,[...setup,{kind:'route_exchange',mode:'swap',playerId:y,otherPlayerId:z}]);
    const id = path(swapped.play,z).id;
    assert.deepEqual(swapped.effects.at(-1).limitedRouteIds,[id]);
    assert.deepEqual(limited(swapped),[id]);
  }
});

test('a jet near the sideline retains a lateral segment and names the affected path', () => {
  const play = makePlay({formation:'Gun Trips'}), receiver = player(play,'Y');
  receiver.x = 4;
  const result = proposeEdit(play,[named(receiver.id,'dig'),jet(receiver.id)]);
  const motion = path(result.play,receiver.id,'motion');
  const [start,bend,end] = motion.points;
  assert.ok(start.x>bend.x && bend.x>end.x && end.x===0);
  assert.deepEqual(result.effects.at(-1).limitedRouteIds,[motion.id]);
  assert.deepEqual(limited(result),[motion.id]);
  receiver.x = 0;
  assert.throws(() => proposeEdit(play,[jet(receiver.id)]),{code:'assignment.motionBoundary'});
});

test('repeating identical motion can re-render a stale follower without losing the motion measurement', () => {
  const play = flood(), y = player(play,'Y').id;
  const current = proposeEdit(play,[jet(y),named(y,'dig')]).play;
  const stale = structuredClone(current);
  path(stale,y).points.at(-1).x -= 30;
  const refreshed = proposeEdit(stale,[jet(y)]);
  assert.deepEqual(refreshed.play,current);
  assert.equal(refreshed.effects[0].routes.find(r=>r.kind==='motion').duration,2);
  assert.equal(refreshed.effects[0].routes.find(r=>r.kind==='route').breakTo,'inside');
});

test('a cross-center jet and a named dig produce the same inside break in either order', () => {
  const play = flood(), y = player(play,'Y').id;
  for (const locale of ['en','zh-CN']) {
    const first = proposeEdit(play,[jet(y),named(y,'dig')],{locale});
    const last = proposeEdit(play,[named(y,'dig'),jet(y)],{locale});
    const route = path(last.play,y), motion = path(last.play,y,'motion');
    assert.deepEqual(route,path(first.play,y));
    assert.deepEqual(route.points[0],motion.points.at(-1));
    assert.equal(route.points[1].y,51);
    assert.equal(route.points[2].y,51);
    assert.ok(route.points[1].x<50 && route.points[2].x>route.points[1].x);
    assert.equal(route.delay,2);
    assert.equal(route.intent.concept,'dig');
    const follower = last.effects.at(-1).routes.find(r => r.kind==='route');
    assert.equal(trialReport(first,{locale}),trialReport(last,{locale}));
    assert.equal(follower.breakTo,'inside');
    assert.equal(follower.breakDepthYards,8);
    assert.match(changeText(last.effects.at(-1).text),locale === 'en' ? /Dig.*inside at 8 yd.*finish at 8 yd/ : /Dig.*8 码处内切.*终点 8 码/);
    const restored = proposeEdit(last.play,[{kind:'remove_route',playerId:y,routeId:motion.id}]);
    assert.deepEqual(path(restored.play,y),path(proposeEdit(play,[named(y,'dig')]).play,y));
  }
});

test('changing motion preserves extra wait, duration and the blocking contact', () => {
  const play = flood(), y = player(play,'Y').id;
  play.players.push({id:'dt',label:'DT',name:'',x:50,y:58,side:'defense',shape:'circle',color:'#c4a5f5'});
  const shift = {...jet(y),type:'shift'};
  const timed = proposeEdit(play,[named(y,'dig'),{kind:'timing',playerId:y,delay:.5,duration:3},jet(y),shift]);
  assert.equal(path(timed.play,y).delay,1.5);
  assert.equal(path(timed.play,y).duration,3);
  const block = proposeEdit(play,[{kind:'block',playerId:y,targetIds:['dt']}]);
  const changed = proposeEdit(block.play,[jet(y),move(y,-25)]);
  const followed = path(changed.play,y,'block');
  assert.deepEqual(followed.points[0],path(changed.play,y,'motion').points.at(-1));
  assert.deepEqual(followed.points.slice(1),path(block.play,y,'block').points.slice(1));
  assert.deepEqual(followed.blockTargets,['dt']);
});

test('a pending jet that redraws a named inside break depends on the center', () => {
  const play = flood(), y = player(play,'Y').id;
  const before = proposeEdit(play,[named(y,'dig')]).play;
  const changed = structuredClone(before);
  player(changed,'C').x = 40;
  const operations = [jet(y)];
  assert.equal(proposalConflicts(before,changed,operations,proposeEdit(before,operations)),true);
  const unrelated = structuredClone(before);
  player(unrelated,'LG').x = 42;
  assert.equal(proposalConflicts(before,unrelated,operations,proposeEdit(before,operations)),false);
});

test('Flood Y jet right can replace the original drawing with an 8-yard dig in the same group', () => {
  const play = flood(), y = player(play,'Y').id, x = player(play,'X').id;
  const motion = {...jet(y),toward:'right'};
  const drawing = path(play,y);
  drawing.delay = .5;
  const original = structuredClone(play);
  for (const locale of ['en','zh-CN']) {
    const result = proposeEdit(play,[motion,named(y,'dig')],{locale});
    const route = path(result.play,y), jetPath = path(result.play,y,'motion');
    assert.equal(route.id,drawing.id);
    assert.equal(route.delay,2.5);
    assert.deepEqual(route.points[0],jetPath.points.at(-1));
    assert.equal(route.points[0].x,100);
    assert.equal(route.points[1].y,51);
    assert.ok(route.points.at(-1).x < route.points[1].x);
    assert.equal(result.effects[1].breakTo,'inside');
    assert.deepEqual(result.effects[0].limitedRouteIds,[jetPath.id]);
    assert.deepEqual(limited(result),[jetPath.id]);
    assert.match(changeText(result.summary),locale === 'en' ? /Dig.*inside at 8 yd/ : /Dig.*8 码处内切/);
    const report = trialReport(result,{locale});
    assert.match(report,locale === 'en' ? /motion right.*\n.*Dig.*left/ : /向右预动.*\n.*Dig.*向左/);
  }
  for (const group of [[motion],[motion,named(x,'dig')],[motion,{kind:'timing',playerId:y,delay:3,duration:4},named(y,'dig')]])
    assert.throws(()=>proposeEdit(play,group),{code:'assignment.moveBoundary'});
  assert.deepEqual(play,original);
});

test('a shift fits a retained hand drawing without flattening its cut or moving an optional path', () => {
  const play = flood(), y = player(play,'Y').id, route = path(play,y);
  const optional = {...structuredClone(route),optional:true,id:'alternate'};
  play.routes.push(optional);
  const motion = {...jet(y),toward:'right',type:'shift'};
  for (const locale of ['en','zh-CN']) {
    const result = proposeEdit(play,[motion],{locale});
    const [start,bend,end] = path(result.play,y).points;
    assert.deepEqual(start,path(result.play,y,'motion').points.at(-1));
    assert.equal(bend.x,start.x);
    assert.equal(bend.y,44);
    assert.ok(end.x>bend.x && end.x===100);
    assert.deepEqual(result.effects[0].limitedRouteIds,[route.id]);
    assert.match(result.summary,locale === 'en' ? /field boundary/ : /球场边界/);
    assert.deepEqual(result.play.routes.find(r=>r.id===optional.id),optional);
    assert.throws(()=>proposeEdit(play,[{...motion,type:'jet'},{...named(y,'dig'),routeId:optional.id}]),
      {code:'assignment.moveBoundary'});
  }
});
