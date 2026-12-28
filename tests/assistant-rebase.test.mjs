import test from 'node:test';
import assert from 'node:assert/strict';
import {makePlay, validatePlay} from '../web/model.js';
import {applyUnitFormation} from '../web/formation-operations.js';
import {proposalConflicts} from '../web/assistant-conflicts.js';
import {stageEdit, StagedEditConflict} from '../web/assistant-draft.js';

const marker = (play,label) => play.players.find(p=>p.label===label);
const prepare = (play, operations, options) => stageEdit(play,[{instruction:'Preview',operations}],options);
const front = {kind:'defense_formation',mode:'add',formation:'3-4'};
const defended = () => {
  const play = makePlay();
  applyUnitFormation(play, front, {side:'defense'});
  return play;
};

function conflicts(staged, current, options) {
  const {before,operations,proposal} = staged.steps[0];
  assert.equal(proposalConflicts(before,current,operations,proposal,options),true);
  assert.throws(()=>stageEdit(current,staged.steps,options),StagedEditConflict);
}

test('a changed offset conflicts in either direction, while unrelated names and moves survive', () => {
  for (const operation of [front,{kind:'opponents_set',enabled:true,formation:'3-4-4'}]) {
    const play = makePlay();
    const first = prepare(play,[operation]);
    const unrelated = structuredClone(play);
    marker(unrelated,'QB').name = 'New starter';
    marker(unrelated,'X').x += 1;
    const kept = stageEdit(unrelated,first.steps);
    assert.deepEqual(kept.play.players.slice(0,11),unrelated.players);

    const moved = structuredClone(play);
    const {x,y} = marker(first.play,'NT');
    Object.assign(marker(moved,'X'),{x,y});
    conflicts(first,moved);
    const adjusted = prepare(moved,[operation]);
    assert.ok(adjusted.steps[0].proposal.effects[0].offset.y<0);
    conflicts(adjusted,play);
    marker(moved,'QB').name = 'Still compatible';
    assert.equal(marker(stageEdit(moved,adjusted.steps).play,'QB').name,'Still compatible');
  }
});

test('home formations keep unrelated opponents and notes, but protect every object they clear', () => {
  const play = defended();
  const operation = {kind:'formation_apply',formation:'Gun Doubles'};
  const first = prepare(play,[operation]);
  const retained = structuredClone(play);
  marker(retained,'NT').name = 'Other side';
  retained.annotations.push({id:'retained',text:'Keep',x:50,y:50});
  const fresh = stageEdit(retained,first.steps);
  assert.equal(marker(fresh.play,'NT').name,'Other side');
  assert.deepEqual(fresh.play.annotations,retained.annotations);
  const changed = structuredClone(play);
  marker(changed,'Y').name = 'Changed before replacement';
  conflicts(first,changed);
  const isolated = makePlay();
  const alone = prepare(isolated,[operation]);
  conflicts(alone,{...isolated,annotations:retained.annotations});
});

test('a combined replacement protects notes cleared only after opponents are removed', () => {
  const before = defended();
  const staged = prepare(before,[
    {kind:'opponents_set',enabled:false},
    {kind:'formation_apply',formation:'Gun Doubles'},
  ]);
  const note = {id:'new',text:'Preserve this note',x:40,y:42};
  conflicts(staged,{...before,annotations:[note]});
  const withNote = prepare({...before,annotations:[note]},staged.operations);
  conflicts(withNote,{...before,annotations:[{...note,text:'Updated'}]});
});

test('replay cannot duplicate board objects already committed by another session', () => {
  const before = makePlay();
  for (const op of [
    {kind:'player_add',side:'defense',label:'NB'},
    {kind:'route',playerId:marker(before,'Y').id,concept:'post',depthYards:10},
    {kind:'zone',preset:'deep_half',side:'left'},
    {kind:'annotation_add',text:'Do not duplicate',x:15,y:40},
  ]) {
    const pending = prepare(before,[op]);
    conflicts(pending,pending.play);
  }
});

test('a saved formation is checked by the applied slots, not template ID or private fields alone', () => {
  const play = makePlay();
  const saved = {id:'front',book:'defense',name:'Install',league:11,
    players:makePlay({book:'defense',formation:'3–4'}).players};
  for (const operation of [{kind:'defense_formation',mode:'add',formationId:saved.id},
    {kind:'opponents_set',enabled:true,formationId:saved.id,as:'saved'}]) {
    const first = prepare(play,[operation],{formations:[saved]});
    conflicts(first,play,{formations:[]});
    for (const mutate of [
      template=>{template.name='Revised';},
      template=>{template.players[0].x+=2;},
      template=>{template.players[2].label='DT';},
      template=>{template.players[0].color='#ffaa11';},
      template=>{template.players.reverse();},
    ]) {
      const changed = structuredClone(saved);
      mutate(changed);
      conflicts(first,play,{formations:[changed]});
    }
    const renamed = structuredClone(saved);
    Object.assign(renamed.players[0],{name:'Private',rosterId:'hidden',id:'new-slot-id'});
    const fresh = stageEdit(play,first.steps,{formations:[renamed]});
    assert.deepEqual(fresh.play,first.play);
  }
});

test('reset and removal protect pending possession and opposite-side blocks, including group removal', () => {
  const play = defended();
  play.ball.holderId = '';
  const nt = marker(play,'NT'), x = marker(play,'X');
  for (const op of [
    {...front,mode:'reset'}, {kind:'opponents_set',enabled:false},
    {kind:'object_remove',objectType:'player',objectId:nt.id}, {kind:'players_remove',playerIds:[nt.id]},
  ]) {
    const initial = prepare(play,[op]);
    const disputed = structuredClone(play);
    disputed.ball.unconfirmedHolderId = nt.id;
    conflicts(initial,disputed);
    conflicts(prepare(disputed,[op]),play);
    const block = prepare(play,[{kind:'block',playerId:x.id,targetIds:[nt.id]}]).play;
    conflicts(initial,block);
    const unrelated = structuredClone(play);
    unrelated.ball.unconfirmedHolderId = x.id;
    assert.equal(stageEdit(unrelated,initial.steps).play.ball.unconfirmedHolderId,x.id);
  }
});

test('a multi-turn rebase remaps generated references without rewriting instructions or literal text', () => {
  const play = makePlay();
  const first = prepare(play,[{...front,as:'front'},
    {kind:'zone',preset:'deep_half',side:'right',playerId:'$front.11'},
    {kind:'block',playerId:marker(play,'C').id,targetIds:['$front.2']}]);
  const fs = marker(first.play,'FS'), nt = marker(first.play,'NT');
  const route = first.play.routes.find(r=>r.playerId===fs.id);
  const zone = first.play.zones[0];
  const next = stageEdit(play,[...first.steps,{instruction:fs.id,operations:[
    {kind:'timing',playerId:fs.id,routeId:route.id,delay:1,duration:3},
    {kind:'annotate',nearId:fs.id,text:fs.id},
    {kind:'player_update',playerId:fs.id,patch:{name:nt.id}},
    {kind:'play_update',patch:{title:fs.id,notes:route.id}},
    {kind:'zone_update',zoneId:zone.id,patch:{label:zone.id}},
    {kind:'ball_update',patch:{holderId:nt.id,receiverId:fs.id}},
  ]}]);
  const note = next.play.annotations[0];
  const last = stageEdit(play,[...next.steps,{instruction:note.id,operations:[
    {kind:'annotation_update',annotationId:note.id,patch:{x:23}},
    {kind:'players_move',playerIds:[nt.id,fs.id],dx:1,dy:0},
    {kind:'block',playerId:marker(play,'LT').id,targetIds:[nt.id]},
  ]}]);
  const edited = structuredClone(play);
  marker(edited,'Y').name = 'Independent edit';
  const rebased = stageEdit(edited,last.steps);
  const current = rebased.play;
  const newFS = marker(current,'FS'), newNT = marker(current,'NT');
  assert.notEqual(newFS.id,fs.id);
  assert.equal(rebased.steps[0].operations[1].playerId,'$front.11');
  assert.equal(rebased.steps[1].instruction,fs.id);
  assert.equal(rebased.steps[1].operations[1].nearId,newFS.id);
  assert.equal(current.annotations[0].text,fs.id);
  assert.equal(current.annotations[0].x,23);
  assert.equal(current.zones[0].label,zone.id);
  assert.equal(newFS.name,nt.id);
  assert.equal(current.title,fs.id);
  assert.equal(current.notes,route.id);
  assert.equal(current.ball.holderId,newNT.id);
  assert.equal(current.ball.receiverId,newFS.id);
  assert.equal(current.routes.find(r=>r.playerId===newFS.id).delay,1);
  for (const block of current.routes.filter(r=>r.kind==='block')) assert.deepEqual(block.blockTargets,[newNT.id]);
  assert.deepEqual(validatePlay(current),current);
  assert.throws(()=>stageEdit(edited,last.steps.slice(1)),StagedEditConflict);
});

test('a newly introduced offense can own the ball and pass in the same group', () => {
  const initial = makePlay({book:'defense',formation:'3–4'});
  const staged = prepare(initial,[
    {kind:'opponents_set',enabled:true,formation:'Gun Trips',as:'attack'},
    {kind:'ball_update',patch:{holderId:'$attack.6'}},
    {kind:'pass',receiverId:'$attack.11',throwAt:1,arriveAt:1.7},
  ]);
  assert.equal(initial.ball.holderId,'');
  assert.deepEqual(stageEdit(initial,staged.steps).play,staged.play);
  const renamed = structuredClone(initial);
  marker(renamed,'NT').name = 'New starter';
  const replay = stageEdit(renamed,staged.steps).play;
  assert.equal(replay.ball.holderId,marker(replay,'QB').id);
  assert.equal(replay.ball.receiverId,marker(replay,'H').id);
  assert.equal(replay.routes[0].playerId,replay.ball.holderId);
});

test('both player and route references in exchanges follow regenerated IDs', () => {
  const before = makePlay();
  const first = prepare(before,[{...front,as:'unit'},
    {kind:'zone',preset:'deep_half',side:'left',playerId:'$unit.10'},
    {kind:'zone',preset:'flat',side:'right',playerId:'$unit.11'}]);
  const [one,two] = first.play.routes;
  const second = stageEdit(before,[...first.steps,{operations:[{
    kind:'route_exchange',mode:'swap',playerId:one.playerId,routeId:one.id,
    otherPlayerId:two.playerId,otherRouteId:two.id,
  }]}]);
  const fresh = stageEdit({...before,title:'Retain this title'},second.steps);
  const [a,b] = fresh.steps[0].proposal.play.routes;
  const swap = fresh.steps[1].operations[0];
  assert.notEqual(a.id,one.id);
  assert.notEqual(b.id,two.id);
  assert.deepEqual([swap.playerId,swap.routeId,swap.otherPlayerId,swap.otherRouteId],[a.playerId,a.id,b.playerId,b.id]);
});

test('roster and template IDs, aliases and displayed names stay in their own namespace', () => {
  const base = makePlay();
  const first = prepare(base,[{kind:'annotation_add',text:'Source',x:30,y:25}]);
  const literal = first.play.annotations[0].id;
  const template = {id:literal,name:literal,book:'defense',players:makePlay({book:'defense'}).players};
  const options = {formations:[template],roster:[{id:literal,name:literal}]};
  const staged = stageEdit(base,[...first.steps,{operations:[
    {kind:'opponents_set',enabled:true,formationId:literal,as:literal},
    {kind:'player_update',playerId:marker(base,'Y').id,patch:{rosterId:literal}},
    {kind:'annotation_update',annotationId:literal,patch:{text:literal}},
  ]}],options);
  const changed = {...base,title:'Different seed'};
  const fresh = stageEdit(changed,staged.steps,options);
  const [formation,player,note] = fresh.steps[1].operations;
  assert.notEqual(note.annotationId,literal);
  assert.equal(note.annotationId,fresh.play.annotations[0].id);
  assert.equal(formation.formationId,literal);
  assert.equal(formation.as,literal);
  assert.equal(player.patch.rosterId,literal);
  assert.equal(marker(fresh.play,'Y').name,literal);
  assert.equal(fresh.play.annotations[0].text,literal);
});

test('roster changes affecting an actor invalidate old steps without blocking unrelated updates',()=>{
  const play=makePlay(), y=marker(play,'Y'), z=marker(play,'Z');
  y.rosterId='slot-a';
  const roster=[{id:'slot-a',name:'Jordan',number:'8',position:'TE'},{id:'slot-b',name:'Alex',number:'7',position:'WR'}];
  const plan=prepare(play,[{kind:'route',playerId:y.id,concept:'post',depthYards:10},
    {kind:'route',playerId:z.id,concept:'go',depthYards:10},
    {kind:'route_exchange',mode:'swap',playerId:y.id,otherPlayerId:z.id}],{roster});
  const changed = rows=>proposalConflicts(play,play,plan.operations,plan.steps[0].proposal,{previousRoster:roster,roster:rows});
  for (const patch of [{name:'Alex'},{number:'80'},{position:'WR'}]) {
    const next=[{...roster[0],...patch},roster[1]];
    assert.equal(changed(next),true);
    assert.throws(()=>stageEdit(play,plan.steps,{roster:next}),StagedEditConflict);
  }
  const unrelated=[{...roster[1],position:'TE'},roster[0]];
  assert.equal(changed(unrelated),false);
  assert.deepEqual(stageEdit(play,plan.steps,{roster:unrelated}).play,plan.play);
});
