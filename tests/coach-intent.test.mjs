import test from 'node:test';
import assert from 'node:assert/strict';
import * as runtime from '@langchain/langgraph';
import { starterWorkspace } from '../web/model.js';
import { stageEdit } from '../web/assistant-draft.js';
import { boardAssistantInput } from '../web/assistant-provider.js';
import { createBoardTools } from '../web/assistant-tools.js';
import { runBoardAssistant, validateBoardReply } from '../web/assistant-harness.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { parseBoardOperations } from '../web/assistant-schema.js';
import { canNamePassTarget } from '../web/assistant-language.js';
import { recognizeBoardCommand, planBoardRequest, assertRequestedEdit, isReadOnlyRequest } from '../web/assistant-decision.js';

const flood = () => starterWorkspace().plays.find(play=>play.title.startsWith('Flood'));
const id = (play,label)=>play.players.find(p=>p.label===label).id;
const request = (play,instruction,locale='zh-CN')=>boardAssistantInput({instruction,board:{play},locale});
function local(play,instruction,extra={}) {
  const context = {play,...extra};
  const decision = recognizeBoardCommand(instruction,context);
  assert.ok(decision,instruction);
  return planBoardRequest(decision,context);
}
function check(play,instruction,operations,partial=false) {
  return assertRequestedEdit(request(play,instruction),operations,proposeEdit(play,operations),{partial});
}
const pass = (play,receiver='Y')=>({kind:'pass',receiverId:id(play,receiver),throwAt:2,arriveAt:3});

test('check-only instructions are read-only across local, model and device lanes, including qualified checks',()=>{
  const play=flood();
  for(const phrase of ['仅校验战术','请帮我检查一下当前的战术图','只检查这套战术','Check the current play','Could you validate this play?', 'Just check this play']) {
    assert.equal(isReadOnlyRequest(phrase),true,phrase);
    assert.equal(recognizeBoardCommand(phrase,{play})?.validation,true,phrase);
    assert.match(local(play,phrase,{staged:true}).message,/预览战术校验/);
  }
  for(const phrase of ['仅校验战术，传给 Y','只校验：传给 Y','Only check this play, pass to Y','Validate this play only, pass to Y']) {
    const input=request(play,phrase);
    assert.equal(isReadOnlyRequest(phrase),true,phrase);
    const tools=createBoardTools(input,null,{});
    assert.ok(!tools.definitions.some(t=>t.function.name==='control_film'));
    assert.throws(()=>validateBoardReply({kind:'edit',operations:[pass(play)]},input,tools),/Read-only/);
  }
  for(const phrase of ['不要只检查战术，传给 Y','不要只校验战术，传给 Y','先校验战术，再传给 Y',
    'Do not just check this play, pass to Y',"Don't just show me the route, pass to Y",'不要只讲解，传给 Y','别只看看，传给 Y']) {
    assert.equal(isReadOnlyRequest(phrase),false,phrase);
    assert.deepEqual(check(play,phrase,[pass(play)]),[]);
  }
});

test('a route after a motion may omit its subject without switching to a selected teammate',()=>{
  const play=flood(), selectedPlayerIds=[id(play,'X')];
  const full='Y 先向右 jet motion，再让 Y 跑 8 码 dig';
  const {operations}=local(play,full);
  for(const phrase of ['Y 先向右 jet motion，再跑 8 码 dig','Y先向右jet motion再跑8码dig',
    'Y 向右 jet 预动，接着跑 8 码 dig', 'Y jet motion right, then run an 8-yard dig',
    'Send Y in jet motion to the right and run an 8 yard dig']) {
    const result=local(play,phrase,{selectedPlayerIds});
    assert.deepEqual(result.operations,operations,phrase);
    assert.deepEqual(check(play,phrase,operations),[]);
    assert.throws(()=>check(play,phrase,[{...operations[0],toward:'left'}]));
    assert.throws(()=>check(play,phrase,[{...operations[0],toward:'left'},{...operations[1],playerId:id(play,'X')}]));
  }
  for(const phrase of ['跑 8 码 dig','Y 先向左 jet motion，按需改进，跑 8 码 dig','Y 先向左 jet motion，再跑 8 码 dig 看看效果'])
    assert.equal(recognizeBoardCommand(phrase,{play,selectedPlayerIds}),null,phrase);
  assert.match(local(play,'只试算，Y 向右 jet motion，再跑 8 码 dig，晚半秒启动，然后传给 Y').message,/向右预动[\s\S]+8 码/);
});

test('timing before a newly requested motion keeps the extra wait, even in an open plan',()=>{
  const play=flood();
  const phrase='让 Y 跑 8 码 dig，晚启动半秒，再让 Y 向左 jet motion';
  const {operations}=local(play,phrase);
  const proposal=proposeEdit(play,operations);
  assert.equal(proposal.play.routes.find(r=>r.kind==='route'&&r.playerId===id(play,'Y')).delay,2.5);
  assert.deepEqual(check(play,phrase,operations),[]);
  const open=phrase+'，并注明原因';
  assert.deepEqual(check(play,open,operations),[]);
  assert.throws(()=>check(play,open,[...operations,{...operations[1],delay:2}]),/timing changed/);
});

test('a closed receiver assignment inherits the clock and depends on the route the receiver is running',()=>{
  const play=flood(), swap={kind:'route_exchange',mode:'swap',playerId:id(play,'Y'),otherPlayerId:id(play,'Z')};
  const phrase='先互换 Y 和 Z 的路线，再传给 Y，其他不变';
  const ops=[swap,pass(play)];
  assert.deepEqual(check(play,phrase,ops),[]);
  assert.throws(()=>check(play,phrase,[...ops].reverse()),/order requested/);
  assert.throws(()=>check(play,phrase,[ops[1]],true));
  assert.throws(()=>check(play,phrase,[swap,{...ops[1],arriveAt:4}]));
  assert.deepEqual(check(play,'传给 Y，另选更合适的到达时间',[{...ops[1],arriveAt:4}]),[]);
  assert.deepEqual(check(play,'互换 Y 和 Z 的路线，然后传给 X',[pass(play,'X'),swap]),[]);
});

test('an open pass request may delegate one clock value when the old clock is incompatible',()=>{
  const play=flood();
  for (const instruction of ['传给 Y，4 秒出手，到达时间你看着安排','Pass to Y, release at 4 s, choose an arrival time']) {
    const proposal={...pass(play),throwAt:4,arriveAt:5};
    assert.deepEqual(check(play,instruction,[proposal]),[]);
    assert.throws(()=>check(play,instruction,[{...proposal,throwAt:3}]),/receiver|timing/);
    assert.throws(()=>check(play,instruction,[{...proposal,receiverId:id(play,'X')}]),/receiver|timing/);
  }
  assert.deepEqual(check(play,'传给 Y，1 秒到达，出手时间你安排',[{...pass(play),throwAt:.5,arriveAt:1}]),[]);
  assert.equal(local(play,'传给 Y，4 秒出手，其他不变').kind,'clarify');
});

test('bilingual pass clocks and explicit QB bindings survive punctuation and longer plans',()=>{
  const play=flood();
  for(const phrase of ['传给Y10秒出手12秒到达','QB 在 10 秒传给 Y，12 秒到达',
    'QB pass to Y, release at 10 s, arrive at 12 s','Have QB throw to Y, release at 10 and arrive at 12 seconds']) {
    const expected=[{...pass(play),throwAt:10,arriveAt:12}];
    assert.deepEqual(local(play,phrase).operations,expected,phrase);
    assert.deepEqual(check(play,phrase,expected),[]);
    assert.throws(()=>check(play,phrase+'，再加个标注',[pass(play)]),/receiver|timing/);
  }
  const other=structuredClone(play);
  other.ball.holderId=id(other,'RB');
  assert.equal(local(other,'QB throws to Y').kind,'clarify');
  assert.equal(local(other,'Pass to Y').kind,'edit');
  other.players.find(p=>p.label==='X').label='Y1';
  assert.equal(local(other,'传给Y10秒出手12秒到达').kind,'clarify');
  assert.equal(local(other,'传给 Y1，0 秒出手、12 秒到达').operations[0].receiverId,id(other,'Y1'));
  for(const fields of [{throwAt:0,arriveAt:.05},{throwAt:2,arriveAt:2}])
    assert.throws(()=>parseBoardOperations([{...pass(play),...fields}]),/pass timing/);
});

test('generated pass targets follow the same label and pronoun rules for every phrasing',()=>{
  const play=flood();
  for (const label of ['Y','Z2','RB-1','A123456789']) assert.ok(canNamePassTarget(label));
  for (const label of ['IT','Him','RIGHT','someone','them','you','A1234567890','8','X Y']) {
    assert.equal(canNamePassTarget(label),false,label);
    for (const text of ['Pass to '+label,'传给 '+label,'QB 在 2 秒传给 '+label+'，3 秒到达'])
      assert.equal(recognizeBoardCommand(text,{play}),null,text);
  }
});

test('conflicting pass and motion requests never return a misleading partial result locally',()=>{
  const play=flood();
  for(const phrase of ['传给 Y，再传给 Z','Pass to Y, then throw to Z','Y 向左 jet motion，再让 Y 向右 shift motion']) {
    for(const prefix of ['','只试算，']) {
      const result=local(play,prefix+phrase);
      assert.equal(result.kind,'clarify',phrase);
      assert.ok(!result.operations && !result.choices);
    }
  }
});

test('a requested coverage must survive on its final defender, not just in an intermediate effect',()=>{
  const play=proposeEdit(flood(),[{kind:'defense_formation',mode:'add',formation:'3-4'}]).play;
  const phrase='给右侧安全卫布置右侧深半区', open=phrase+'，再标注接球位置';
  const [zone]=local(play,phrase).operations;
  const reset={kind:'defense_formation',mode:'reset',formation:'4-3'};
  const alternatives=[{...zone,side:'left'},{...zone,preset:'deep_third'},{kind:'remove_route',playerId:zone.playerId},
    {kind:'route',playerId:zone.playerId,concept:'go',depthYards:8},reset];
  for(const wrong of alternatives) {
    assert.throws(()=>check(play,open,[zone,wrong]),/coverage|zone/);
    assert.throws(()=>check(play,'只试算，'+open,[zone,wrong],true),/coverage|zone/);
  }
  const other={...zone,playerId:id(play,'SS'),side:'left'};
  assert.deepEqual(check(play,open,[zone,other]),[]);
  const revised=phrase+'，然后让 FS 负责中路深三分之一区';
  assert.deepEqual(check(play,revised,local(play,revised).operations),[]);
  for(const prefix of ['','只试算，'])
    assert.equal(local(play,prefix+phrase+'，然后重设防守阵型 4-3').kind,'clarify');
});

test('the model can inspect the same catch evidence as a local coach without preparing a write',async()=>{
  const mesh=starterWorkspace().plays.find(p=>p.title.startsWith('Mesh'));
  const play=proposeEdit(mesh,local(mesh,'Y 改成 8 码 dig，晚启动 4 秒').operations).play;
  const original=structuredClone(play);
  const input=request(play,'只校验战术，解释传球时机');
  const tools=createBoardTools(input);
  const evidence=await tools.run('read_board',{});
  assert.match(evidence.plannedPass,/QB → Y/);
  assert.match(evidence.checks[0].text,/早到 1.2 秒/);
  assert.ok(evidence.checkCount>=1 && evidence.checks.length<=8);
  assert.equal(tools.hasCompleteTrial(),false);
  assert.deepEqual(play,original);
});

test('the immediately preceding motion can supply one unambiguous runner, never a stale draft',()=>{
  const start=flood(), op=local(start,'Y 向左 jet motion').operations[0];
  const {play,routeIds}=proposeEdit(start,[op]), selectedPlayerIds=[id(play,'X')];
  const turn={kind:'edit',status:'pending',operations:[op],playerIds:[op.playerId],routeIds};
  for(const instruction of ['再跑 8 码 dig','Run an 8 yard dig']) {
    const context={play,selectedPlayerIds,previous:[turn]};
    const {operations}=local(play,instruction,context);
    assert.equal(operations[0].playerId,id(play,'Y'));
    const next=proposeEdit(play,operations).play;
    const [route,motion]=['route','motion'].map(kind=>next.routes.find(r=>r.kind===kind&&r.playerId===op.playerId));
    assert.deepEqual(route.points[0],motion.points.at(-1));
    assert.equal(route.delay,motion.delay+motion.duration);
    for(const previous of [[{...turn,status:'discarded'}],[{...turn,routeIds:['obsolete']}],[turn,{kind:'answer'}]])
      assert.equal(recognizeBoardCommand(instruction,{...context,previous}),null);
  }
});

test('a global no-execution instruction and a hypothetical are not an instruction to write',()=>{
  const play=flood();
  for (const text of ['不要执行，传给 Y','不执行，传给 Y','传给 Y，先别真的改','只讲解，传给 Y','如果传给 Y，会怎样？',
    '若传给 Y 是否更好？','No edits, pass to Y','Do not execute, pass to Y','What if I pass to Y?',
    '如果传给 Y，球会落在哪？','如果传给 Y，能赶上吗？','假如接球人换成 Y 呢？',
    "Don't execute yet, pass to Y","Don't actually change anything, pass to Y","No changes please, pass to Y",
    'What happens if I pass to Y?','If I pass to Y, where will he catch it?',
    'Do not make any changes. Pass to Y.','No preview, pass to Y.','不要预览，传给 Y',
    '请先不要真正修改，Y 和 Z 互换路线','如果传给 Y，落点在哪？','如果 Y 和 Z 切换路线，会更好吗？',
    'If I pass to Y, can he catch it?']) {
    assert.equal(isReadOnlyRequest(text),true,text);
    assert.throws(()=>check(play,text,[pass(play)]),/Read-only/);
  }
  for (const text of ['不要执行换阵，传给 Y','如果能传给 Y 就执行','如果可以，能传给 Y 吗？','Do not move X, pass to Y',
    'If possible, pass to Y','Can you pass to Y?','If possible, can you pass to Y?'])
    assert.equal(isReadOnlyRequest(text),false,text);
  for (const text of ['先让 Y 跑 8 码 dig，若左侧有空位，传给 Y',
    'Change Y to an 8 yard dig. If the lane is open, pass to Y']) {
    assert.equal(recognizeBoardCommand(text,{play}),null);
    const route=local(play,'让 Y 跑 8 码 dig').operations;
    assert.doesNotThrow(()=>check(play,text,route));
  }
});

test('receivers remain explicit in shorthand and cannot be reassigned through an excluded ball patch',()=>{
  const play=flood();
  for (const input of ['给 Y 传球，2秒出手3秒到达','传Y，2s出手3s到','传给 Y，2出手、3到','传给 Y，2秒传、3秒到'])
    assert.deepEqual(local(play,input).operations,[pass(play)],input);
  const text='不要传给 Y，添加说明';
  const patch={kind:'ball_update',patch:{receiverId:id(play,'Y')}};
  assert.throws(()=>check(play,text,[patch]),/excluded/);
  assert.doesNotThrow(()=>check(play,text,[{...patch,patch:{receiverId:id(play,'Z')}}]));
});

test('global prohibitions and hypothetical questions keep device and submission gates read-only',async()=>{
  const play=flood();
  for (const text of ['Do not edit the current play. Pass to Y.',"Don't generate a preview, pass to Y.",
    'Do not apply any changes, pass to Y.', 'If I pass to Y, does he have space?', 'If I pass to Y, is he open?',
    '请勿修改当前战术，传给 Y','不做任何修改，传给 Y','只需分析，传给 Y','只需要解释，传给 Y']) {
    const input=request(play,text);
    assert.equal(isReadOnlyRequest(text),true,text);
    assert.equal(recognizeBoardCommand(text,{play}),null,text);
    const tools=createBoardTools(input,null,{execute(){assert.fail('No device action authorized');}});
    assert.ok(!tools.definitions.some(tool=>tool.function.name==='control_film'));
    await tools.run('read_board',{});
    await tools.run('resolve_player',{label:'Y'});
    const {previewId}=await tools.run('preview_edit',{operations:[pass(play)]});
    assert.ok(previewId,text);
    assert.throws(()=>validateBoardReply(tools.expandPreview({kind:'edit',previewId}),input,tools,{requirePreview:true}),/Read-only/,text);
  }
  for (const text of ['Do not edit the current play title, pass to Y','Do not apply any changes to X, pass to Y',
    'If possible, have Y run an 8-yard dig','If possible, would you pass to Y?', '请勿修改当前战术名称，传给 Y',
    '不要只做分析，传给 Y','不要执行换阵，传给 Y'])
    assert.equal(isReadOnlyRequest(text),false,text);
});

test('polite questions and explanations leave actor, timing and edit scope intact without swallowing the reply',()=>{
  const play=flood(), correct=pass(play), wrong=pass(play,'Z');
  for (const text of ['Can you pass to Y?', 'Could you please pass to Y and explain why?',
    'Pass to Y and explain why','Pass to Y, explain why, keep everything else unchanged',
    '传给 Y 并说明原因，其他不变']) {
    assert.equal(recognizeBoardCommand(text,{play}),null,text);
    assert.deepEqual(check(play,text,[correct]),[]);
    assert.throws(()=>check(play,text,[wrong]),/receiver/,text);
    assert.throws(()=>check(play,text,[{...correct,throwAt:6,arriveAt:9}]),/arrival time/,text);
    assert.throws(()=>check(play,text,[correct,{kind:'play_mirror'}]),/Only preview/,text);
  }
  const swap=local(play,'Swap Y and Z routes').operations[0];
  assert.throws(()=>check(play,'Swap Y and Z routes and explain the result',[{...swap,playerId:id(play,'X')}]));
  const dig=local(play,'Have Y run an 8-yard dig').operations[0];
  assert.throws(()=>check(play,'Have Y run an 8-yard dig and explain why',[{...dig,playerId:id(play,'X')}]));
});

test('adding one note cannot change the passer, erase existing notes or authorize additional assignments',()=>{
  const play=flood(), note={kind:'annotate',nearId:id(play,'Y'),text:'Check Y'};
  play.notes='Original';
  const extra={kind:'route',playerId:id(play,'X'),concept:'go',depthYards:7};
  for(const text of ['Pass to Y, then add a note', 'Pass to Y and add an annotation, keep everything else unchanged',
    '传给 Y，再加个标注，其他不变']) {
    assert.equal(recognizeBoardCommand(text,{play}),null);
    assert.deepEqual(check(play,text,[pass(play)],true),[{kind:'annotate'}]);
    assert.deepEqual(check(play,text,[pass(play),note]),[]);
    assert.deepEqual(check(play,text,[pass(play),{kind:'annotation_add',x:50,y:40,text:'Check Y'}]),[]);
    assert.deepEqual(check(play,text,[pass(play),{kind:'play_update',patch:{notes:'Original\nCheck Y'}}]),[]);
    assert.throws(()=>check(play,text,[pass(play)]),/requested note/);
    for (const ops of [[pass(play),extra],[pass(play),note,extra],
      [pass(play),{kind:'play_update',patch:{notes:'Check Y'}}],
      [{kind:'ball_update',patch:{holderId:id(play,'X')}},pass(play),note]])
      assert.throws(()=>check(play,text,ops),text);
  }
});

test('open plans cannot borrow the requested marker label or erase an exchange after it was recorded',()=>{
  const play=flood(), y=id(play,'Y'), x=id(play,'X');
  const rename=[{kind:'player_update',playerId:y,patch:{label:'W'}},{kind:'player_update',playerId:x,patch:{label:'Y'}}];
  const route={kind:'route',playerId:y,concept:'dig',depthYards:8};
  const text='Have Y run an 8-yard dig, then mark the break point';
  assert.throws(()=>check(play,text,[...rename,{...route,playerId:x}]));
  assert.throws(()=>check(play,text,[route,...rename]));
  assert.throws(()=>check(play,'Pass to Y, then mark the catch point',[...rename,pass(play,'X')]));
  const instruction='Swap Y and Z routes, then mark the catch point';
  const swap=local(play,'Swap Y and Z routes').operations[0];
  const note={kind:'annotate',nearId:y,text:'Read here'};
  assert.deepEqual(check(play,instruction,[swap,note]),[]);
  const routeId=play.routes.find(r=>r.playerId===y).id;
  for(const replacement of [route,{kind:'remove_route',playerId:y},
    {kind:'route_update',routeId,patch:{points:[{x:72,y:70},{x:72,y:50}]}}]) {
    assert.throws(()=>check(play,instruction,[swap,replacement,note]),/exchange was overwritten/);
    assert.throws(()=>check(play,'Only simulate: '+instruction,[swap,replacement,note],true),/exchange was overwritten/);
  }
  assert.deepEqual(check(play,'Swap Y and Z routes, then have Y run an 8-yard dig, then mark the catch point',[swap,route,note]),[]);
  const copy=local(play,"Copy Y's route to H").operations[0];
  assert.throws(()=>check(play,"Copy Y's route to H, then mark the catch point",[copy,{kind:'remove_route',playerId:y}]),/exchange was overwritten/);
});

test('discarding the latest motion cannot revive a prior runner as implicit focus or edit authority',async()=>{
  const play=flood(), y=id(play,'Y');
  const jet=label=>({instruction:label+' jet motion left',operations:[{kind:'motion',playerId:id(play,label),type:'jet',toward:'left'}]});
  const first=stageEdit(play,[jet('Y')]), second=stageEdit(play,[...first.steps,jet('Z')]);
  const call=(name,args)=>({role:'assistant',content:null,tool_calls:[{id:name,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
  for (const status of ['discarded','undone','stale','canceled']) {
    const previous=[{...first.turns[0],kind:'edit',status:'pending'},{...second.turns[1],kind:'edit',status}];
    const input=boardAssistantInput({instruction:'Run an 8 yard dig',locale:'en',board:{play:first.play,source:'staged'},previous});
    let step=0;
    const result=await runBoardAssistant({runtime,input,callModel:async messages=>{
      if (++step===1) {
        const context=JSON.parse(messages[1].content);
        assert.equal(context.focus,undefined,status);
        assert.equal(context.staged,1);
        assert.deepEqual(context.previous.map(turn=>turn.instruction),['Y jet motion left']);
        return call('preview_edit',{operations:[{kind:'route',playerId:y,concept:'dig',depthYards:8}]});
      }
      const observed=JSON.parse(messages.at(-1).content);
      if (step===2) {
        assert.match(observed.error,/Resolve every referenced player/);
        return call('resolve_player',{label:'Y'});
      }
      if (step===3) {
        assert.equal(observed.status,'found');
        return call('preview_edit',{operations:[{kind:'route',playerId:y,concept:'dig',depthYards:8}]});
      }
      assert.equal(step,4);
      assert.match(observed.error,/which player/);
      return call('submit_result',{result:{kind:'clarify',message:'Which player should run the dig?'}});
    }});
    assert.equal(result.kind,'clarify');
    const explicit={...input,instruction:'Have Y run an 8-yard dig'};
    const operations=local(first.play,explicit.instruction).operations;
    assert.deepEqual(assertRequestedEdit(explicit,operations,proposeEdit(first.play,operations)),[]);
  }
});
