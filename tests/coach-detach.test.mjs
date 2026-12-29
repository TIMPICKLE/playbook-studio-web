import test from 'node:test';
import assert from 'node:assert/strict';
import { stageEdit } from '../web/assistant-draft.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { EditorHistory } from '../web/editor-history.js';
import { runEditorPlayCommand } from '../web/editor-play-commands.js';
import { prepareBatch } from '../web/import-batch.js';
import { decodeWorkspace, dynamicBlockRoute, encodeWorkspace, makePlay, starterWorkspace, validatePlay } from '../web/model.js';

const id = (play,label) => play.players.find(p => p.label === label).id;
const block = play => play.routes.find(r => r.kind === 'block');
const shown = play => dynamicBlockRoute(play,block(play),0).points;
const edit = (play,...operations) => proposeEdit(play,operations).play;
const remove = (play,label) => ({kind:'object_remove',objectType:'player',objectId:id(play,label)});
const setTargets = (play,blockTargets) => ({kind:'route_update',routeId:block(play).id,patch:{blockTargets}});
const reset = {kind:'defense_formation',mode:'reset',formation:'4-3'};

function assignment(...labels) {
  const play = edit(makePlay(),{kind:'defense_formation',mode:'add',formation:'3-4'});
  return edit(play,{kind:'block',playerId:id(play,'LT'),targetIds:labels.map(label => id(play,label))});
}

test('removing a target after moving the blocker to the old contact keeps the drawn leg through undo and reload', () => {
  const play = assignment('LE');
  runEditorPlayCommand(play,{kind:'player_update',playerId:id(play,'LT'),patch:block(play).points[1]});
  const before = structuredClone(play), visible = shown(play);
  assert.deepEqual(block(play).points[0],block(play).points[1]);
  assert.notDeepEqual(visible[0],visible[1]);
  const history = new EditorHistory(), state = {data:{...starterWorkspace(),plays:[play]},selectedId:play.id};
  history.record(state);
  runEditorPlayCommand(play,remove(play,'LE'));
  assert.deepEqual(block(play),{...block(before),points:visible,blockTargets:[null],lostContacts:[{index:0,label:'LE'}]});
  const undone = history.undo(state);
  assert.deepEqual(undone.data.plays[0],before);
  const redone = history.redo(undone);
  assert.deepEqual(decodeWorkspace(encodeWorkspace(redone.data)).plays[0],play);
  assert.deepEqual(prepareBatch({plays:[]},[play],false).map(shown),[visible]);
});

test('each detached stage freezes the contact seen after earlier stages moved, also on replay', () => {
  const base = assignment('LE','NT');
  const move = {kind:'player_update',playerId:id(base,'LE'),patch:{x:64,y:56}};
  const shifted = edit(base,move), visible = shown(shifted);
  assert.notDeepEqual(visible[2],block(shifted).points[2]);
  for (const operation of [
    remove(base,'NT'),
    {kind:'player_update',playerId:id(base,'NT'),patch:{side:'offense'}},
    {kind:'players_remove',playerIds:[id(base,'LE'),id(base,'NT')]},
    reset,
  ]) {
    const draft = stageEdit(base,[{operations:[move,operation]}]);
    const replayed = stageEdit({...base,notes:'Updated independently'},draft.steps);
    for (const play of [draft.play,replayed.play]) {
      assert.deepEqual(shown(play),visible);
      assert.deepEqual(block(play).points,visible);
      assert.equal(block(play).stagedBlock,true);
      assert.deepEqual(block(play).lostContacts.at(-1),{index:1,label:'NT'});
    }
  }
});

test('explicit release preserves unchanged bindings, free waypoints and the visible contact before a simultaneous reassignment', () => {
  const play = assignment('LE','NT','RE');
  const route = block(play);
  route.points.splice(1,0,{x:41,y:72});
  route.blockTargets.unshift(null);
  const visible = shown(play), before = structuredClone(play);
  assert.notDeepEqual(visible[2],route.points[2]);
  assert.notDeepEqual(visible[3],route.points[3]);
  const released = edit(play,setTargets(play,[null,id(play,'LE'),null,id(play,'RE')]));
  assert.deepEqual(shown(released),visible);
  assert.deepEqual(block(released).points,[...route.points.slice(0,3),visible[3],route.points[4]]);
  assert.equal(block(released).lostContacts,undefined);
  const mixed = edit(play,setTargets(play,[null,id(play,'CB'),null,id(play,'RE')]));
  assert.deepEqual(block(mixed).points,[...route.points.slice(0,2),shown(mixed)[2],visible[3],route.points[4]]);
  assert.deepEqual(play,before);
  const points = [route.points[0],{x:17,y:43}];
  const drawn = edit(play,{kind:'route_update',routeId:route.id,patch:{points}},reset);
  assert.deepEqual(block(drawn).points,points);
  assert.equal(block(drawn).blockTargets,undefined);
});

test('historical diagrams without the old opponent keep the saved point when other contacts are removed', () => {
  const source = assignment('LE','NT');
  block(source).blockTargets[0]='unavailable';
  block(source).points[1]={x:58,y:51};
  const loaded = validatePlay(source);
  assert.deepEqual(block(loaded).points,block(source).points);
  const after = edit(loaded,reset);
  assert.deepEqual(block(after).points,shown(loaded));
  assert.deepEqual(block(after).lostContacts,[{index:0,label:''},{index:1,label:'NT'}]);
  assert.deepEqual(validatePlay(after),after);
});
