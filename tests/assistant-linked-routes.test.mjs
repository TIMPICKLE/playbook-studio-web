import test from 'node:test';
import assert from 'node:assert/strict';
import {
  animatedPlayer, animationLength, createAnimationSampler, makePlay, validatePlay,
} from '../web/model.js';
import { prepareWaypointMove, runEditorPlayCommand } from '../web/editor-play-commands.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { stageEdit, StagedEditConflict } from '../web/assistant-draft.js';
import { assertRequestedEdit } from '../web/assistant-decision.js';

const point = ({x,y}) => ({x,y});
const at = (play,id) => play.players.find(p=>p.id===id);
const active = (play,kind) => play.routes.find(r=>r.kind===kind && !r.optional);
const edit = (play,...operations) => proposeEdit(play,operations).play;
const patch = (id,fields) => ({kind:'route_update',routeId:id,patch:fields});
const erase = id => ({kind:'object_remove',objectType:'route',objectId:id});

function fixture() {
  const play = makePlay({formation:'Gun Doubles',count:11});
  const h = play.players.find(p=>p.label==='H');
  const draw = (routeKind,target,options={}) => ({kind:'route_add',routeKind,playerId:h.id,
    points:[point(h),target],...options});
  const motion = draw('motion',{x:58,y:h.y},{delay:.25,duration:1});
  const block = draw('block',{x:h.x,y:54},{duration:2,delay:0});
  return {play,h,draw,motion,block};
}

function checkJoin(play,id) {
  const actor = at(play,id), motion = active(play,'motion'), block = active(play,'block');
  const anchor = motion.points.at(-1), release = motion.delay+motion.duration;
  assert.deepEqual(block.points[0],anchor);
  assert.ok(block.delay>=release);
  const sampler = createAnimationSampler(play);
  for (const t of [release-1e-7,release,release+1e-7,block.delay,block.delay+block.duration]) {
    const live = animatedPlayer(play,actor,t);
    assert.deepEqual(sampler.playerAt(actor,t),live);
    if (t<=block.delay+1e-7) assert.ok(Math.hypot(live.x-anchor.x,live.y-anchor.y)<1e-4);
  }
  assert.deepEqual(validatePlay(JSON.parse(JSON.stringify(play))),play);
}

test('promoting an alternative conflicts with a redrawn or replaced primary, allowing unrelated edits', () => {
  const {play,h,draw} = fixture();
  const main = {kind:'route',playerId:h.id,concept:'dig',depthYards:6};
  const before = edit(play,main,draw('route',{x:60,y:38},{optional:true}));
  const option = before.routes.find(r=>r.optional);
  const steps = stageEdit(before,[{instruction:'Use the alternative',operations:[patch(option.id,{optional:false})]}]).steps;
  const redraw = {...main,concept:'post',depthYards:10};
  for (const operations of [[redraw],[erase(active(before,'route').id),redraw]]) {
    const current = edit(before,...operations), saved = structuredClone(current);
    assert.throws(()=>stageEdit(current,steps),StagedEditConflict);
    assert.deepEqual(current,saved);
  }
  const x = before.players.find(p=>p.label==='X');
  const other = edit(before,{...main,playerId:x.id});
  const rebased = stageEdit(other,steps).play;
  assert.equal(active(rebased,'route').id,option.id);
  assert.deepEqual(rebased.routes.find(r=>r.playerId===x.id),other.routes.find(r=>r.playerId===x.id));
});

test('a change to a motion follower conflicts even when only the motion ID was referenced', () => {
  const {play,h,motion} = fixture();
  const before = edit(play,motion,{kind:'route',playerId:h.id,concept:'dig',depthYards:6});
  const id = active(before,'motion').id;
  const manual = edit(before,{kind:'route',playerId:h.id,concept:'post',depthYards:8});
  for (const operation of [patch(id,{duration:3}),erase(id)]) {
    const draft = stageEdit(before,[{instruction:'Edit motion',operations:[operation]}]);
    assert.throws(()=>stageEdit(manual,draft.steps),StagedEditConflict);
    assert.equal(stageEdit({...before,title:'Renamed'},draft.steps).play.title,'Renamed');
  }
});

test('drawing a block after motion preserves the clicked contact and joins without a jump', () => {
  const {play,h,motion,block} = fixture();
  const byHand = structuredClone(play);
  for (const command of [motion,block]) runEditorPlayCommand(byHand,command);
  const result = validatePlay(byHand), path = active(result,'block');
  assert.equal(path.delay,1.25);
  assert.deepEqual(path.points.at(-1),block.points.at(-1));
  assert.deepEqual(block.points[0],point(h));
  checkJoin(result,h.id);
  const drawn = edit(play,motion,block);
  assert.deepEqual(active(drawn,'block').points,path.points);
  checkJoin(drawn,h.id);
  const explicit = edit(play,motion,{...block,points:[motion.points.at(-1),block.points.at(-1)],delay:2.75});
  assert.equal(active(explicit,'block').delay,2.75);
  checkJoin(explicit,h.id);
  assert.throws(()=>edit(play,motion,{...block,points:[{x:1,y:1},block.points[1]]}),/owner/);
  assert.throws(()=>edit(play,{...motion,duration:10},block),/10 seconds/);
});

test('editing motion by drag, retiming it, or removing it preserves a prior block and its extra wait', () => {
  const {play,h,motion,block} = fixture();
  const before = edit(play,{...block,delay:.4},motion);
  const mid = active(before,'motion').id, contact = block.points[1];
  assert.equal(active(before,'block').delay,1.65);
  checkJoin(before,h.id);
  const preview = structuredClone(before);
  const drag = prepareWaypointMove(preview,mid,1);
  drag.move({x:69,y:62});
  drag.move({x:63,y:65});
  const updated = edit(before,patch(mid,{points:active(preview,'motion').points,duration:2}));
  assert.deepEqual(active(updated,'block').points,active(preview,'block').points);
  assert.deepEqual(active(updated,'block').points[1],contact);
  assert.equal(active(updated,'block').delay,2.65);
  checkJoin(updated,h.id);
  for (const operation of [erase(mid),patch(mid,{optional:true}),{kind:'remove_route',playerId:h.id,routeId:mid}]) {
    const restored = active(edit(updated,operation),'block');
    assert.deepEqual(restored.points,block.points);
    assert.ok(Math.abs(restored.delay-.4)<1e-9);
  }
});

test('updating block geometry or activating an option uses the current motion endpoint', () => {
  const {play,h,motion,block} = fixture();
  const optional = edit(play,motion,{...block,optional:true});
  const bid = optional.routes.find(r=>r.kind==='block').id;
  assert.equal(active(optional,'block'),undefined);
  assert.deepEqual(optional.routes.find(r=>r.id===bid).points,block.points);
  const promoted = edit(optional,patch(bid,{optional:false}));
  checkJoin(promoted,h.id);
  const updated = edit(promoted,patch(bid,{points:[point(h),{x:82,y:56}],delay:2}));
  assert.deepEqual(active(updated,'block').points[1],{x:82,y:56});
  assert.equal(active(updated,'block').delay,2);
  checkJoin(updated,h.id);
  assert.throws(()=>edit(updated,patch(bid,{delay:1})),/motion/);
  const reactivated = edit(edit(updated,patch(active(updated,'motion').id,{optional:true})),
    patch(active(updated,'motion').id,{optional:false}));
  checkJoin(reactivated,h.id);
  assert.deepEqual(active(reactivated,'block'),active(updated,'block'));
});

test('AI motion and editor commands keep the same contact even when it is near a sideline', () => {
  const {play,h,block} = fixture();
  const contact = {x:99,y:50};
  const before = edit(play,{...block,points:[point(h),contact]});
  const shifted = edit(before,{kind:'motion',playerId:h.id,type:'shift',toward:'right'});
  assert.deepEqual(active(shifted,'block').points.at(-1),contact);
  checkJoin(shifted,h.id);
  const mid = active(shifted,'motion').id;
  const adjusted = edit(shifted,patch(mid,{points:[point(h),{x:90,y:74}]}));
  checkJoin(adjusted,h.id);
  assert.deepEqual(active(adjusted,'block').points.at(-1),contact);
  const restored = edit(adjusted,{kind:'remove_route',playerId:h.id,routeId:mid});
  assert.deepEqual(active(restored,'block').points,[point(h),contact]);
});

test('the exact decimal end of motion is accepted by validation, command execution and the submission gate', () => {
  const {play,h,motion} = fixture();
  const first = {kind:'route',playerId:h.id,concept:'dig',depthYards:8};
  const prior = edit(play,{...motion,delay:.1,duration:.2},first,
    {kind:'timing',playerId:h.id,delay:.8,duration:4});
  const operations = [first,{kind:'timing',playerId:h.id,delay:.3,duration:4}];
  const proposal = proposeEdit(prior,operations);
  assert.equal(active(proposal.play,'route').delay,.1+.2);
  const input = {instruction:'把 H 的路线改成 8 码 dig，提前半秒启动',board:{play:prior}};
  assert.doesNotThrow(()=>assertRequestedEdit(input,operations,proposal));
  const serialized = structuredClone(proposal.play);
  active(serialized,'route').delay = .3;
  assert.equal(active(validatePlay(serialized),'route').delay,.1+.2);
  active(serialized,'route').delay = .299;
  assert.throws(()=>validatePlay(serialized));
  assert.throws(()=>edit(prior,{...operations[1],delay:.299}),/motion/);
  const update = patch(active(prior,'route').id,{delay:.3});
  const copy = {kind:'route_exchange',mode:'copy',playerId:h.id,otherPlayerId:prior.players.find(p=>p.label==='X').id};
  const copied = board=>board.routes.find(r=>r.playerId===copy.otherPlayerId);
  const together = edit(prior,update,copy);
  const separate = edit(edit(prior,update),copy);
  assert.equal(copied(together).delay,0);
  assert.equal(copied(together).delay,copied(separate).delay);
});

test('retiming a linked block retains the defender reference and the requested contact', () => {
  const {play,h,motion} = fixture();
  const paired = edit(play,{kind:'defense_formation',mode:'add',formation:'3-4'});
  const target = paired.players.find(p=>p.label==='NT').id;
  const before = edit(paired,motion,{kind:'block',playerId:h.id,targetIds:[target]});
  const contact = active(before,'block').points.at(-1);
  const changed = edit(before,patch(active(before,'motion').id,{points:[point(h),{x:81,y:73}],duration:2}));
  const block = active(changed,'block');
  assert.deepEqual(block.blockTargets,[target]);
  assert.deepEqual(block.points.at(-1),contact);
  assert.equal(block.delay,2.25);
  checkJoin(changed,h.id);
});

test('legacy owner-anchored blocks play continuously without mutating the stored diagram', () => {
  const {play,h,motion,block} = fixture();
  const before = edit(play,{...motion,duration:4},{...block,duration:4});
  const path = active(before,'block');
  path.points[0] = point(h);
  path.delay = 0;
  const old = structuredClone(before), anchor = motion.points.at(-1);
  const sample = createAnimationSampler(before);
  assert.deepEqual(animatedPlayer(before,h,4.25),anchor);
  assert.deepEqual(sample.playerAt(h,4.25),anchor);
  assert.deepEqual(sample.playerAt(h,animationLength(before)),block.points.at(-1));
  assert.deepEqual(before,old);
});
