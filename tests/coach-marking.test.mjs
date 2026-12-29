import test from 'node:test';
import assert from 'node:assert/strict';
import { animatedPlayer, decodeWorkspace, dynamicBlockRoute, encodeWorkspace, preparePlayerTranslation, starterWorkspace, validatePlay } from '../web/model.js';
import { crossingDefenders } from '../web/defense-impact.js';
import { prepareBatch } from '../web/import-batch.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { stageEdit, StagedEditConflict, hasChangedRoster } from '../web/assistant-draft.js';
import { proposalConflicts } from '../web/assistant-conflicts.js';
import { validateTactics } from '../web/play-validator.js';
import { assistantReview } from '../web/assistant-review.js';
import { positionLabel } from '../web/assistant-display.js';
import { runEditorPlayCommand } from '../web/editor-play-commands.js';

const sample = name => starterWorkspace().plays.find(p => p.title.includes(name));
const marker = (play,label) => play.players.find(p => p.label === label);
const id = (play,label) => marker(play,label).id;
const path = (play,label) => play.routes.find(r => r.playerId === id(play,label));
const edit = (play,...operations) => proposeEdit(play,operations).play;
const add = {kind:'defense_formation',mode:'add',formation:'3-4'};
const reset = {kind:'defense_formation',mode:'reset',formation:'4-3'};
const front = () => edit(sample('Flood'),add);
const blockers = () => {
  const play = front();
  return edit(play,{kind:'block',playerId:id(play,'LT'),targetIds:[id(play,'LE'),id(play,'NT')]});
};
const problems = (play,options) => validateTactics(play,options).issues.filter(i => i.code === 'block-target');
const assign = (play,blockTargets) => ({kind:'route_update',routeId:path(play,'LT').id,patch:{blockTargets}});
const scheme = play => ({kind:'block',scheme:'pass_pro',direction:'left',playerIds:[id(play,'LT')]});
const reload = play => decodeWorkspace(encodeWorkspace({...starterWorkspace(),plays:[play]})).plays[0];

test('lost legs stay identifiable across apply, reload, rebase and individual repairs without keeping stale player IDs',()=>{
  const before = blockers(), staged = stageEdit(before,[{operations:[reset]}]);
  const committed = reload(staged.play), first = problems(committed);
  assert.equal(first.length,2);
  assert.deepEqual(first.map(row=>row.contact),[0,1]);
  assert.match(first[0].text,/LT → LE/);
  assert.match(first[1].text,/LT → NT/);
  for (const old of before.players.filter(p=>p.side==='defense')) assert.ok(!JSON.stringify(committed).includes(old.id));
  assert.deepEqual(problems(committed,{before,effects:staged.steps[0].proposal.effects,snapshots:[before]}),first);
  const partial = stageEdit(before,[...staged.steps,{operations:[assign(staged.play,[null,id(staged.play,'DT')])]}]);
  const replay = stageEdit({...before,notes:'Independent'},partial.steps);
  assert.deepEqual(problems(reload(replay.play)).map(row=>row.contact),[0]);
  const repaired = edit(replay.play,assign(replay.play,[id(replay.play,'DE'),id(replay.play,'DT')]));
  assert.deepEqual(problems(reload(repaired)),[]);
  assert.deepEqual(problems(edit(repaired,assign(repaired,[null,null]))),[]);
  assert.deepEqual(problems(stageEdit(before,partial.steps.slice(0,1)).play),first);
  assert.deepEqual(problems(before),[]);
});

test('a lost contact travels with the actual assignment through mirror, copy, move and swap',()=>{
  const before = blockers();
  for (const mode of ['swap','copy','move']) {
    const receiver = mode==='swap' ? 'Y' : 'H';
    const exchange = {kind:'route_exchange',mode,playerId:id(before,'LT'),otherPlayerId:id(before,receiver)};
    const proposal = proposeEdit(before,[reset,{kind:'play_mirror'},exchange]);
    const {play,effects} = proposal;
    const ownerIds = mode==='copy' ? [id(play,'LT'),id(play,receiver)] : [id(play,receiver)];
    const expected = ownerIds.flatMap(owner=>[owner,owner]).sort();
    assert.deepEqual(problems(play,{before,effects}).map(row=>row.playerIds[0]).sort(),expected,mode);
    assert.deepEqual(problems(reload(play)).map(row=>row.playerIds[0]).sort(),expected);
    assert.deepEqual(effects[0].lostBlockTargets.map(r=>r.playerId).sort(),ownerIds.sort());
    assert.deepEqual(effects[0].lostContacts.map(row=>row.routeId).sort(),expected.map(owner=>play.routes.find(r=>r.playerId===owner).id).sort());
    if (mode==='copy') {
      const updated = edit(play,assign(play,[id(play,'DT'),id(play,'DE')]));
      assert.deepEqual(problems(updated).map(row=>row.playerIds[0]),[id(play,'H'),id(play,'H')]);
    }
  }
});

test('a new scheme reusing a route ID does not confuse its intentional pass set with a lost target',()=>{
  const before = blockers(), second = scheme(before);
  const resetOnly = proposeEdit(before,[reset]);
  const replacement = proposeEdit(before,[reset,second]);
  assert.equal(path(before,'LT').id,path(replacement.play,'LT').id);
  assert.equal(path(replacement.play,'LT').blockTargets[0],null);
  assert.doesNotMatch(replacement.summary,/阻挡关联/);
  assert.deepEqual(problems(replacement.play,{before,effects:replacement.effects}),[]);
  assert.deepEqual(problems(replacement.play,{before,effects:resetOnly.effects,snapshots:[resetOnly.play]}),[]);
  const block = path(resetOnly.play,'LT');
  const drawn = edit(resetOnly.play,{kind:'route_update',routeId:block.id,patch:{points:block.points}});
  assert.deepEqual(problems(reload(drawn)),[]);
});

test('side changes detach only newly incompatible contacts in the manual and assistant paths',()=>{
  const before = blockers();
  for (const [name,side,count] of [['LE','offense',1],['LT','defense',2]]) {
    const op = {kind:'player_update',playerId:id(before,name),patch:{side}};
    const manual = structuredClone(before);
    runEditorPlayCommand(manual,op);
    const proposal = proposeEdit(before,[op]), block = path(manual,'LT');
    assert.deepEqual(manual,proposal.play);
    assert.deepEqual(block.blockTargets,[null,count===1?id(before,'NT'):null]);
    assert.deepEqual(block.points,path(before,'LT').points);
    assert.equal(problems(reload(manual)).length,count);
    assert.equal(proposal.effects[0].lostContacts.length,count);
  }
});

test('legacy unavailable contacts import as individually repairable legs, while manual nulls stay free',()=>{
  const source = blockers();
  source.players = source.players.filter(p=>!['LE','NT'].includes(p.label));
  const original = structuredClone(source);
  const [copy] = prepareBatch({plays:[]},[source],false);
  assert.deepEqual(source,original);
  for (const play of [copy,reload(source)]) {
    const block = path(play,'LT');
    assert.deepEqual(block.blockTargets,[null,null]);
    assert.deepEqual(problems(play).map(row=>row.contact),[0,1]);
    const partial = edit(play,assign(play,[id(play,'RE'),null]));
    assert.deepEqual(problems(reload(partial)).map(row=>row.contact),[1]);
  }
  const legacy = sample('Cover 3');
  legacy.ball.holderId = legacy.players[0].id;
  const pending = validatePlay(legacy);
  const [duplicate] = prepareBatch({plays:[]},[pending],false);
  assert.equal(duplicate.ball.unconfirmedHolderId,duplicate.players[0].id);
  assert.notEqual(duplicate.ball.unconfirmedHolderId,pending.ball.unconfirmedHolderId);
  assert.equal(duplicate.ball.holderId,'');
  const protection = edit(source,scheme(source));
  assert.deepEqual(problems(reload(protection)),[]);
});

test('reassignment fingerprints the blocking player as well as the named opponent, without blocking unrelated changes',()=>{
  const play = blockers();
  marker(play,'LT').rosterId = 'left';
  marker(play,'RE').rosterId = 'right';
  const roster = ['left','right','spare'].map((id,i)=>({id,name:id,position:'T',number:String(60+i)}));
  const operations = [assign(play,[id(play,'RE'),id(play,'NT')])];
  const staged = stageEdit(play,[{operations}],{roster});
  for (const person of roster) {
    const updated = roster.map(row=>row.id===person.id ? {...row,number:'9'} : row);
    const affected = person.id!=='spare';
    assert.equal(hasChangedRoster(staged.steps,updated),affected,person.id);
    assert.equal(proposalConflicts(play,play,operations,staged.steps[0].proposal,{previousRoster:roster,roster:updated}),affected);
    if (affected) assert.throws(()=>stageEdit(play,staged.steps,{roster:updated}),StagedEditConflict);
    else assert.deepEqual(stageEdit(play,staged.steps,{roster:updated}).play,staged.play);
  }
});

test('a pending automatic block cannot silently pick a different opponent during rebase',()=>{
  const play = front(), lt = marker(play,'LT'), operations = [scheme(play)];
  const staged = stageEdit(play,[{operations}]);
  const revised = structuredClone(play);
  Object.assign(marker(revised,'CB'),{x:lt.x,y:lt.y-2});
  assert.notDeepEqual(path(edit(revised,...operations),'LT').blockTargets,path(staged.play,'LT').blockTargets);
  assert.equal(proposalConflicts(play,revised,operations,staged.steps[0].proposal),true);
  assert.throws(()=>stageEdit(revised,staged.steps),StagedEditConflict);
  const unrelated = structuredClone(play);
  marker(unrelated,'CB').x += .5;
  assert.deepEqual(path(stageEdit(unrelated,staged.steps).play,'LT').blockTargets,path(staged.play,'LT').blockTargets);
});

test('retargeting and removal track the actual roster members including an implicitly chosen defender',()=>{
  const play = front(), target = marker(play,'LE');
  target.rosterId = 'starter';
  const roster = [{id:'starter',name:'Left',position:'LE',number:'91'}];
  const changed = [{...roster[0],number:'92'}];
  for (const op of [scheme(play),reset,{kind:'object_remove',objectType:'player',objectId:target.id}]) {
    const staged = stageEdit(play,[{operations:[op]}],{roster});
    assert.equal(hasChangedRoster(staged.steps,changed),true,op.kind);
    assert.throws(()=>stageEdit(play,staged.steps,{roster:changed}),StagedEditConflict,op.kind);
  }
});

test('moving an opponent refreshes its stored fallback in the gesture, command and semantic paths',()=>{
  const before = blockers(), le = marker(before,'LE'), original = structuredClone(before);
  const shift = {kind:'player_update',playerId:le.id,patch:{x:le.x+9,y:le.y-3}};
  const manual = structuredClone(before), drawn = structuredClone(before);
  const gesture = preparePlayerTranslation(drawn,[le.id]);
  gesture(9,-3);
  runEditorPlayCommand(manual,shift);
  assert.deepEqual(drawn,manual);
  assert.deepEqual(edit(before,shift),manual);
  gesture(0,0);
  assert.deepEqual(drawn,original);
  const semantic = edit(before,{kind:'move_player',playerId:le.id,dxYards:5,dyYards:1.5});
  const group = edit(before,{kind:'players_move',playerIds:[le.id,id(before,'CB')],dx:9,dy:-3});
  for (const play of [manual,semantic,group]) {
    const route = path(play,'LT'), removed = edit(play,reset);
    const visible = dynamicBlockRoute(play,route,0);
    assert.deepEqual(path(removed,'LT').points[1],visible.points[1]);
    assert.deepEqual(route.points[2],path(before,'LT').points[2]);
    assert.deepEqual(path(removed,'LT').points,visible.points);
  }
  assert.deepEqual(before,original);
});

test('moving a defender preserves the free pass set and any existing lost legs',()=>{
  const initial = front(), protection = edit(initial,scheme(initial));
  const partial = edit(blockers(),reset);
  for (const base of [protection,partial]) {
    const play = base === protection ? protection : edit(base,assign(base,[null,id(base,'DT')]));
    const route = path(play,'LT'), playerId = route.blockTargets[1];
    const moved = edit(play,{kind:'player_update',playerId,patch:{x:68,y:44}});
    assert.deepEqual(path(moved,'LT').points.slice(0,2),route.points.slice(0,2));
    assert.deepEqual(path(moved,'LT').lostContacts,route.lostContacts);
    assert.deepEqual(path(moved,'LT').points,dynamicBlockRoute(moved,path(moved,'LT'),0).points);
  }
});

test('defensive home replacement keeps the same independent markup as the dedicated picker',()=>{
  const play = sample('Cover 3');
  play.annotations.push({id:'point',x:60,y:15,text:'Watch the seam'});
  play.zones.push({...play.zones[0],id:'manual',coverageRouteId:undefined});
  for (const op of [{kind:'formation_apply',formation:'3-4'},{...add,mode:'reset'}]) {
    const updated = edit(play,op);
    assert.deepEqual(updated.annotations,play.annotations);
    assert.deepEqual(updated.zones.map(z=>z.id),['manual']);
  }
  const original = blockers();
  const switched = edit(original,{kind:'player_update',playerId:id(original,'LE'),patch:{side:'offense',label:'WR'}});
  assert.match(problems(switched)[0].text,/LT → LE/);
});

test('rush evidence follows a smooth crossing visible in rehearsal between waypoints',()=>{
  const play = sample('Cover 3'), fs = marker(play,'FS'), route = path(play,'FS');
  route.smooth = true;
  route.points = [{x:fs.x,y:fs.y},{x:58,y:66},{x:62,y:66},{x:68,y:39}];
  const observed = () => Array.from({length:301},(_,i)=>animatedPlayer(play,fs,i/100)).some(p=>p.y>67);
  assert.ok(route.points.every(p=>p.y<67));
  assert.equal(observed(),true);
  assert.deepEqual(crossingDefenders(play),[fs.id]);
  route.smooth = false;
  assert.equal(observed(),false);
  assert.deepEqual(crossingDefenders(play),[]);
});

test('a pending marker move cannot move an incoming contact added after preview',()=>{
  const before = front(), targetId = id(before,'LE'), blocker = id(before,'LT');
  for (const op of [
    {kind:'player_update',playerId:targetId,patch:{x:50,y:49}},
    {kind:'move_player',playerId:targetId,dxYards:4},
    {kind:'players_move',playerIds:[targetId,id(before,'CB')],dx:8,dy:-3},
  ]) {
    const staged = stageEdit(before,[{operations:[op]}]);
    const assignNew = target => edit(before,{kind:'block',playerId:blocker,targetIds:[target]});
    const attached = assignNew(targetId);
    assert.equal(proposalConflicts(before,attached,[op],staged.steps[0].proposal),true,op.kind);
    assert.throws(()=>stageEdit(attached,staged.steps),StagedEditConflict,op.kind);
    const unrelated = assignNew(id(before,'NT'));
    assert.deepEqual(path(stageEdit(unrelated,staged.steps).play,'LT'),path(unrelated,'LT'));
  }
});

test('a distant opponent does not restrict movement of the blocker itself',()=>{
  const before = front(), lt = marker(before,'LT'), le = marker(before,'LE');
  le.x = 100;
  const play = edit(before,{kind:'block',playerId:lt.id,targetIds:[le.id]});
  const original = structuredClone(play);
  const drag = preparePlayerTranslation(play,[lt.id]);
  assert.deepEqual(drag(15,0),{x:15,y:0});
  assert.deepEqual(path(play,'LT').points[1],path(original,'LT').points[1]);
  assert.equal(marker(play,'LT').x,lt.x+15);
  drag(0,0);
  assert.deepEqual(play,original);
});

test('roster checks include newly assigned people and the paired side of a saved layout',()=>{
  const play = front(), person = {id:'starter',name:'Chris',position:'LE',number:'98'};
  const roster = [person], updated = [{...person,number:'99'}];
  const bind = {kind:'player_update',playerId:id(play,'LE'),patch:{rosterId:person.id}};
  const paired = proposeEdit(play,[bind],{roster}).play;
  const formation = {id:'paired',book:'offense',name:'Paired',players:paired.players};
  const options = {roster,formations:[formation]};
  for (const [base,op] of [
    [play,bind],
    [sample('Flood'),{kind:'formation_apply',formationId:formation.id}],
  ]) {
    const staged = stageEdit(base,[{operations:[op]}],options);
    assert.equal(marker(staged.play,'LE').rosterId,person.id);
    assert.equal(hasChangedRoster(staged.steps,updated),true,op.kind);
    assert.throws(()=>stageEdit(base,staged.steps,{...options,roster:updated}),StagedEditConflict);
  }
});

test('a later-created recipient of a lost contact is identified by final role in the summary',()=>{
  const before = blockers();
  const extra = {kind:'player_add',side:'offense',label:'WRX',x:32,y:75,as:'receiver'};
  const copy = {kind:'route_exchange',mode:'copy',playerId:id(before,'LT'),otherPlayerId:'$receiver'};
  for (const locale of ['zh-CN','en']) {
    const {effects,summary,play} = proposeEdit(before,[reset,extra,copy],{locale});
    assert.match(effects[0].text,/WRX/);
    assert.ok(!summary.includes(id(play,'WRX')));
    assert.equal(effects[0].lostContacts.length,4);
  }
});

test('bad legacy links become repairable and untrusted loss metadata cannot override a live contact',()=>{
  for (const [person,index] of [['Y',0],['LE',1]]) {
    const play = blockers(), route = path(play,'LT');
    route.blockTargets[index]=id(play,person);
    route.lostContacts=[{index:1-index,label:'Spoof',playerId:'stale'}];
    const loaded=reload(play), block=path(loaded,'LT');
    assert.deepEqual(block.lostContacts,[{index,label:person}]);
    assert.equal(block.blockTargets[index],null);
    assert.deepEqual(problems(loaded).map(i=>i.contact),[index]);
    assert.ok(!JSON.stringify(loaded).includes('stale'));
    assert.throws(()=>edit(loaded,assign(loaded,route.blockTargets)));
  }
  const play=edit(blockers(),reset), block=path(play,'LT');
  block.lostContacts=[{index:0,label:'LE',playerId:'stale'},{index:99,label:'other'}];
  const restored=reload(play);
  assert.deepEqual(path(restored,'LT').lostContacts,[{index:0,label:'LE'}]);
  assert.deepEqual(problems(restored).map(i=>i.contact),[0]);
});

test('the same role is described consistently on checks, matchup choices and review cards',()=>{
  const play = blockers();
  marker(play,'LG').label='LT';
  const resetPlay = edit(play,reset);
  const lt = marker(resetPlay,'LT');
  for (const locale of ['zh-CN','en']) {
    const expected=positionLabel(resetPlay.players,lt,locale==='en');
    assert.notEqual(expected,'LT');
    assert.ok(problems(resetPlay,{locale})[0].text.startsWith(expected));
    const row=assistantReview({play:resetPlay,selectedPlayerIds:[lt.id]},locale).rows.find(item=>item.kind==='path');
    assert.ok(row.title.startsWith(expected));
  }
});
