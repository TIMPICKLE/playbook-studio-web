import test from 'node:test';
import assert from 'node:assert/strict';
import { starterWorkspace } from '../web/model.js';
import { assistantPlayers, resolveBoardPlayer } from '../web/assistant-edit.js';
import { resolveActors } from '../web/assistant-targets.js';
import { planBoardRequest, recognizeBoardRequest, assertRequestedEdit } from '../web/assistant-decision.js';
import { proposeEdit } from '../web/assistant-proposal.js';

function diagram() {
  const play=starterWorkspace().plays[0];
  const markers=Object.fromEntries(play.players.map(p=>[p.label,p]));
  const ids=(...names)=>names.map(name=>markers[name].id);
  const plan=(prompt,selectedPlayerIds=[],extra={})=>{
    const context={play,prompt,selectedPlayerIds,...extra};
    const parsed=recognizeBoardRequest(prompt,context);
    assert.ok(parsed,prompt);
    return planBoardRequest(parsed,context);
  };
  return {play,markers,ids,plan};
}
const actors = result => [result.operations[0].playerId,result.operations[0].otherPlayerId];
const candidates = result => result.candidates.map(p=>p.id);
const choose = (result,id) => [...result.resolvedIds,id];

test('local role queries share model lookup and never treat an unselected group as a single actor',()=>{
  const {play,ids,plan}=diagram();
  const players=assistantPlayers(play);
  for (const role of ['WR','WRs','receiver','receivers','wideout','wideouts','wide receiver','wide receivers','外接手']) {
    const found=resolveBoardPlayer(players,{role});
    assert.equal(found.status,'ambiguous',role);
    assert.deepEqual(candidates(found),ids('X','Y','Z','H'),role);
  }
  for(const query of ['Show WR routes','查看 WR 的路线','查看外接手的路线','Show receiver routes','Show wideouts routes']) {
    const pick=plan(query);
    assert.equal(pick.kind,'clarify');
    assert.deepEqual(candidates(pick),ids('X','Y','Z','H'));
    const selected=plan(query,choose(pick,ids('Y')[0]));
    assert.equal(selected.kind,'answer');
    assert.deepEqual(selected.playerIds,ids('Y'));
  }
  const command='互换 WR 和 RB 的路线', choice=plan(command);
  assert.deepEqual(choice.resolvedIds,ids('RB'));
  const selected=choose(choice,ids('Y')[0]);
  const result=plan(command,selected);
  assert.deepEqual(actors(result),ids('Y','RB'));
  assert.deepEqual(actors(plan('互换外接手和跑卫的路线',selected)),ids('Y','RB'));
  const route='把外接手改成 5 码 slant';
  assert.equal(plan(route).kind,'clarify');
  assert.equal(plan(route,ids('Y')).operations[0].playerId,ids('Y')[0]);
  const input={instruction:command,board:{play,selectedPlayerIds:selected}};
  const verify=ops=>assertRequestedEdit(input,ops,proposeEdit(play,ops));
  assert.doesNotThrow(()=>verify(result.operations));
  assert.throws(()=>verify([{...result.operations[0],playerId:ids('X')[0]}]));
});

test('diagram labels take priority, teammates remain distinct, and a selected opponent is never replaced',()=>{
  const {play,markers,ids,plan}=diagram();
  const choice=plan('Swap WR and Y routes',ids('Y'));
  assert.deepEqual(candidates(choice),ids('X','Z','H'));
  assert.deepEqual(choice.resolvedIds,ids('Y'));
  assert.deepEqual(actors(plan('Swap WR and Y routes',ids('X','Y'))),ids('X','Y'));
  markers.H.label='WR';
  assert.deepEqual(actors(plan('Swap WR and Y routes',ids('X','Y'))),ids('H','Y'));
  const opponent={...markers.H,id:'opposite',side:'defense'};
  play.players.push(opponent);
  const rejected=plan('Swap WR and Y routes',[opponent.id]);
  assert.equal(rejected.kind,'clarify');
  assert.match(rejected.message,/同一攻防方/);
  assert.deepEqual(actors(plan('Swap WR and Y routes')),ids('H','Y'));
});

test('two matching teammates give one symmetric swap, but never give a direction for copying or moving',()=>{
  const {markers,ids,plan}=diagram();
  markers.Y.label=markers.Z.label='WR';
  for (const selected of [[],ids('Y'),ids('Y','Z'),ids('Z','Y')]) {
    assert.deepEqual(actors(plan('互换 WR 和 WR 的路线',selected)),ids('Y','Z'));
    for (const verb of ['复制','转移']) {
      const result=plan('把 WR 的路线'+verb+'给 WR',selected);
      assert.equal(result.kind,'clarify');
      assert.match(result.message,/来源/);
      assert.equal(result.operations,undefined);
    }
  }
  markers.H.label='WR';
  const direction=plan('把 WR 的路线复制给 WR');
  assert.equal(direction.kind,'clarify');
  assert.equal(direction.candidates,undefined,'choosing two members of the same group cannot indicate copy direction');
  const command='Swap WR and WR routes';
  const first=plan(command);
  assert.deepEqual(candidates(first),ids('Y','Z','H'));
  const second=plan(command,choose(first,markers.H.id));
  assert.deepEqual(second.resolvedIds,ids('H'));
  assert.deepEqual(candidates(second),ids('Y','Z'));
  assert.deepEqual(actors(plan(command,choose(second,markers.Y.id))),ids('Y','H'));
});

test('confirmed identities survive a second label choice and are never replaced by the first teammate',()=>{
  const {markers,ids,plan}=diagram();
  markers.Y.label=markers.Z.label='A';
  markers.X.label=markers.H.label='B';
  const command='互换 A 和 B 的路线';
  const first=plan(command);
  assert.deepEqual(candidates(first),ids('Y','Z'));
  const second=plan(command,choose(first,markers.Z.id));
  assert.deepEqual(second.resolvedIds,ids('Z'));
  assert.deepEqual(candidates(second),ids('X','H'));
  const selection=choose(second,markers.H.id);
  assert.deepEqual(actors(plan(command,selection)),ids('Z','H'));
  assert.deepEqual(plan('Show A and B routes',selection).playerIds,ids('Z','H'));
});

test('roster names and positions resolve only on active markers, using the current selection to disambiguate',()=>{
  const {play,markers,ids,plan}=diagram();
  const roster=[
    {id:'one',name:'Avery Lee',position:'TE',number:'83'},
    {id:'two',name:'Avery Hall',position:'WR',number:'7'},
    {id:'bench',name:'Avery Gray',position:'TE',number:'88'},
  ];
  markers.Y.rosterId='one';
  markers.Z.rosterId='two';
  const choice=plan('Show Avery routes',[],{roster});
  assert.deepEqual(candidates(choice),ids('Y','Z'));
  assert.deepEqual(choice.candidates.map(p=>p.number),['83','7']);
  assert.deepEqual(plan('Show Avery routes',ids('Z'),{roster}).playerIds,ids('Z'));
  assert.deepEqual(plan('Show TE routes',[],{roster}).playerIds,ids('Y'));
  assert.deepEqual(plan('Show Gray routes',[],{roster}).candidates,[]);
  const instruction='Swap Avery and RB routes';
  const selectedPlayerIds=ids('Z');
  const result=plan(instruction,selectedPlayerIds,{roster});
  assert.deepEqual(actors(result),ids('Z','RB'));
  assert.doesNotThrow(()=>assertRequestedEdit({instruction,board:{play,selectedPlayerIds},editor:{data:{roster}}},
    result.operations,proposeEdit(play,result.operations,{roster})));
  const context={play,roster};
  const primary={kind:'route',labels:['Avery']};
  assert.equal(resolveActors(primary,context).clarification.kind,'clarify');
  assert.equal(resolveActors(primary,context,ids('Z')).actors[0].id,markers.Z.id);
  for(const selected of [[],ids('X','H'),['absent']]) assert.deepEqual(resolveActors({kind:'route'},context,selected).actors,[]);
  assert.equal(resolveActors({kind:'route'},context,ids('Y')).actors[0].id,markers.Y.id);
});

test('defensive position aliases resolve the true group without confusing a Sam with a free safety',()=>{
  const {play}=diagram();
  const active=proposeEdit(play,[{kind:'defense_formation',mode:'add',formation:'4-3'}]).play;
  const players=assistantPlayers(active);
  for (const [role,expected] of [
    ['defensive linemen',4],['DL',4],['DEs',2],['defensive tackles',2],
    ['LBs',3],['linebackers',3],['defensive backs',4],['CBs',2],
    ['corners',2],['cornerbacks',2],['safeties',2],['free safety',1],['strong safeties',1],
    ['offensive line',5],['quarterback',1],['running back',1],
  ]) assert.equal(resolveBoardPlayer(players,{role}).candidates.length,expected,role);
});
