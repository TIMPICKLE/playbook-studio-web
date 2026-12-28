import test from 'node:test';
import assert from 'node:assert/strict';
import {addRoute,makePlay,validatePlay} from '../web/model.js';
import {resolveBoardPlayer} from '../web/assistant-edit.js';
import {createOperationAliases,registerOperationAliases} from '../web/operation-bindings.js';
import {proposeEdit} from '../web/assistant-proposal.js';
import {proposalConflicts} from '../web/assistant-conflicts.js';
import {stageEdit,StagedEditConflict} from '../web/assistant-draft.js';

const marker = (play,label) => play.players.find(p=>p.label===label);
const front = {kind:'defense_formation',mode:'add',formation:'3-4',as:'front'};
const collision = /conflicts with an existing board ID/;
const note = {id:'$note',text:'Existing',x:23,y:31};
function imported() {
  const play = makePlay();
  marker(play,'Y').id = '$front.11';
  addRoute(play,'Y',[[72,45]]);
  play.routes[0].id = '$path';
  play.annotations.push({...note});
  play.zones.push({id:'$area',x:41,y:24,rx:10,ry:9,label:'Zone',color:'#aaccff'});
  return validatePlay(play);
}

test('user-resolved Y cannot be rebound to a generated FS during a preview or replay', () => {
  const play = imported(), original = structuredClone(play);
  const y = resolveBoardPlayer(play.players,{label:'Y'}).candidates[0];
  assert.equal(y.id,'$front.11');
  const move = {kind:'move_player',playerId:y.id,dxYards:2};
  for (const operations of [[front,move],[move,front],[front]]) {
    assert.throws(()=>proposeEdit(play,operations),collision);
    assert.throws(()=>stageEdit(play,[{operations}]),collision);
  }
  const safe = proposeEdit(play,[{...front,as:'front2'},move]);
  assert.ok(marker(safe.play,'Y').x>y.x);
  assert.equal(marker(safe.play,'FS').x,64);
  assert.deepEqual(safe.effects[1].playerLabels,['Y']);
  assert.deepEqual(play,original);
});

test('all imported entity IDs are reserved even across types and after removal', () => {
  const play = imported();
  const add = {kind:'annotation_add',text:'New',x:50,y:50};
  for (const alias of ['front.11','path','note','area']) {
    assert.throws(()=>proposeEdit(play,[{...add,as:alias}]),collision);
  }
  const remove = {kind:'object_remove',objectType:'annotation',objectId:'$note'};
  assert.throws(()=>proposeEdit(play,[remove,{...add,as:'note'}]),collision);
  assert.equal(proposeEdit(play,[remove]).play.annotations.length,0);
  assert.throws(()=>proposeEdit(play,[{...remove,objectId:'$missing'}]),/Unknown local object/);
});

test('ordinary dollar-prefixed IDs stay addressable and remain conflict dependencies', () => {
  const play = imported();
  const operations = [
    {kind:'players_move',playerIds:['$front.11'],dx:1,dy:0},
    {kind:'route_update',routeId:'$path',patch:{delay:2}},
    {kind:'annotation_update',annotationId:'$note',patch:{text:'$path'}},
    {kind:'zone_update',zoneId:'$area',patch:{x:59}},
    {kind:'ball_update',patch:{receiverId:'$front.11'}},
  ];
  const draft = stageEdit(play,[{operations}]);
  const rebased = stageEdit({...play,title:'Independent change'},draft.steps).play;
  assert.equal(marker(rebased,'Y').x,marker(play,'Y').x+1);
  assert.equal(rebased.routes[0].delay,2);
  assert.equal(rebased.annotations[0].text,'$path');
  assert.equal(rebased.zones[0].x,59);
  assert.equal(rebased.ball.receiverId,'$front.11');
  const mutations = [
    current=>{marker(current,'Y').name='Other slot';},
    current=>{current.routes[0].duration++;},
    current=>{current.annotations[0].text='Updated';},
    current=>{current.zones[0].y++;},
  ];
  for (const [i,mutate] of mutations.entries()) {
    const one = stageEdit(play,[{operations:[operations[i]]}]);
    const changed = structuredClone(play);
    mutate(changed);
    assert.throws(()=>stageEdit(changed,one.steps),StagedEditConflict);
  }
});

test('a newly imported board ID cannot collide with a pending local alias', () => {
  for (const [operation,id] of [[front,'$front.11'],[{kind:'annotation_add',text:'New',x:20,y:53,as:'note'},'$note']]) {
    const play = makePlay();
    const draft = stageEdit(play,[{operations:[operation]}]);
    const current = {...play,annotations:[{...note,id}]};
    assert.equal(proposalConflicts(play,current,[operation],draft.steps[0].proposal),true);
    assert.throws(()=>stageEdit(current,draft.steps),StagedEditConflict);
  }
});

test('preflight and execution reserve the exact set of slots for each format and overlay', () => {
  for (const [count,formation,size] of [[5,'1-2-2',5],[7,'2-3-2',7],[11,'3-4',11],[12,'4-3',12],[5,'4-3',11]]) {
    const op = {...front,formation};
    const before = makePlay({count});
    marker(before,'Y').id = '$front.'+(size+1);
    const aliases = createOperationAliases(before);
    registerOperationAliases(aliases,op);
    assert.equal(aliases.get('front.'+size),'player');
    assert.notEqual(aliases.get('front.'+(size+1)),'player');
    const result = proposeEdit(before,[op,{kind:'move_player',playerId:marker(before,'Y').id,dxYards:1}]);
    assert.deepEqual(result.effects[1].playerLabels,['Y']);
    marker(before,'Y').id = '$front.'+size;
    assert.throws(()=>registerOperationAliases(createOperationAliases(before),op),collision);
    assert.throws(()=>proposeEdit(before,[op]),collision);
  }
});

test('preflight follows a prior unbound size change including saved templates', () => {
  const before = makePlay();
  before.annotations.push({...note,id:'$front.6'});
  const saved = {id:'five',book:'offense',league:5,name:'Spread',players:makePlay({count:5}).players};
  for (const change of [{formationId:'five'},{formation:'Flag 5 Trips',count:5}]) {
    const operations = [{kind:'formation_apply',...change},{...front,formation:'1-2-2'}];
    const aliases = createOperationAliases(before,[saved]);
    for (const op of operations) registerOperationAliases(aliases,op);
    assert.equal(aliases.get('front.5'),'player');
    assert.notEqual(aliases.get('front.6'),'player');
    const result = proposeEdit(before,operations,{formations:[saved]});
    assert.equal(result.play.players.length,10);
    assert.equal(result.effects[1].bindings.length,5);
  }
});
