import test from 'node:test';
import assert from 'node:assert/strict';
import { starterWorkspace, animatedBall, animatedPlayer } from '../web/model.js';
import { passEvidence, validateTactics } from '../web/play-validator.js';
import { recognizeBoardCommand, planBoardRequest, assertRequestedEdit } from '../web/assistant-decision.js';
import { boardAssistantInput } from '../web/assistant-provider.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { createBoardTools } from '../web/assistant-tools.js';
import { validateBoardReply } from '../web/assistant-harness.js';

const sample = title=>starterWorkspace().plays.find(p=>p.title.startsWith(title));
const player = (play,label)=>play.players.find(p=>p.label===label);
const input = (play,instruction)=>boardAssistantInput({board:{play},instruction,locale:'zh-CN'});
function local(play,instruction,locale='zh-CN') {
  const context = {play,selectedPlayerIds:[],locale};
  const command = recognizeBoardCommand(instruction,context);
  assert.ok(command,instruction);
  return planBoardRequest(command,context);
}
const delayed = 'Y 改成 8 码 dig，晚启动 4 秒';
const trial = '只试算，互换 Y 和 Z 的路线，然后传给 Y，2.5 秒出手、3.5 秒到达';

test('Mesh shows the real catch frame and offers an optional local retiming without editing either snapshot',()=>{
  const mesh = sample('Mesh'), before = structuredClone(mesh);
  const {operations} = local(mesh,delayed);
  assert.deepEqual(local(mesh,'Change Y to an 8 yard dig, start later by 4 seconds','en').operations,operations);
  const {play} = proposeEdit(mesh,operations);
  const preview = structuredClone(play);
  const {pass,issues} = validateTactics(play,{before:mesh});
  assert.equal(pass.code,'catch-before-start');
  assert.match(issues[0].text,/球比 Y 起跑早到 1.2 秒.*4.2/);
  assert.equal(issues[0].time,3);
  assert.deepEqual(pass.target,animatedPlayer(play,player(play,'Y'),3));
  assert.deepEqual(pass.target,animatedBall(play,3));
  assert.match(local(play,'校验战术').message,/1.2 秒/);
  assert.match(local(play,'Check this play','en').message,/1.2 s before Y/);
  assert.match(local(mesh,'只试算，'+delayed).message,/1.2 秒/);
  for (const locale of ['en','zh-CN']) {
    const {prompt} = passEvidence(play,locale);
    const fixed = proposeEdit(play,local(play,prompt,locale).operations).play;
    assert.equal(fixed.ball.arriveAt,5.2);
    assert.equal(fixed.ball.passAt,4.2);
    assert.equal(passEvidence(fixed,locale).warning,undefined);
  }
  assert.deepEqual(mesh,before);
  assert.deepEqual(play,preview);
});

test('optional, exact-start and motion receptions stay distinct, with calibrated units only on 11s',()=>{
  const play = sample('Mesh'), receiver = player(play,'Y');
  const route = play.routes.find(r=>r.playerId===receiver.id);
  route.delay = play.ball.arriveAt;
  assert.equal(passEvidence(play).warning,undefined);
  route.delay += 1; route.optional = true;
  assert.equal(passEvidence(play).warning,undefined);
  play.league = 5;
  assert.match(passEvidence(play,'en').text,/grid yd/);
  play.routes.push({...route,id:'m',kind:'motion',delay:0,duration:4,optional:false});
  assert.equal(passEvidence(play).code,'catch-in-motion');
  play.ball.receiverId = '';
  assert.equal(passEvidence(play),undefined);
  assert.equal(validateTactics({reference:{}}).unavailable,true);
});

test('only the closest synchronized teammates get a spacing warning, never optional routes or mere crossings',()=>{
  const diagram = {players:[{id:'x',label:'X',side:'offense',x:40,y:57},{id:'y',label:'Y',side:'offense',x:50,y:67}],
    routes:[],zones:[],ball:{}};
  diagram.routes = diagram.players.map(({id,x,y},i)=>({id:'r-'+id,playerId:id,kind:'route',points:[{x,y},i?{x,y:47}:{x:60,y}],duration:2,delay:0}));
  const check = ()=>validateTactics(diagram).issues.find(row=>row.code==='spacing');
  assert.equal(check().time,1);
  diagram.routes[1].delay = 1; assert.ok(!check());
  diagram.routes[1].delay = 0; diagram.routes[1].optional = true; assert.ok(!check());
  diagram.routes[1].optional = false; diagram.players[1].side = 'defense'; assert.ok(!check());
  diagram.players[1] = {...diagram.players[0],id:'y'};
  assert.ok(validateTactics(diagram).issues.some(r=>r.code==='alignment'));
  diagram.routes.push({...diagram.routes[0],id:'duplicate'});
  assert.ok(validateTactics(diagram).issues.some(r=>r.code==='multiple-assignments'));
});

test('simulation cannot finish after a missing, mistimed or wrong pass, including failed replacements',async()=>{
  const play = sample('Flood'), before = structuredClone(play);
  const request = input(play,trial), tools = createBoardTools(request);
  const y = player(play,'Y').id, z = player(play,'Z').id;
  const swap = {kind:'route_exchange',mode:'swap',playerId:y,otherPlayerId:z};
  const pass = {kind:'pass',receiverId:y,throwAt:2.5,arriveAt:3.5};
  const submit = ()=>validateBoardReply({kind:'answer',message:'试算完成。'},request,tools);
  const run = (operations,extendPreviewId)=>tools.run('preview_edit',{operations,...(extendPreviewId && {extendPreviewId})});
  await tools.run('read_board',{});
  await tools.run('resolve_players',{selectors:['Y','Z','QB'].map(label=>({label}))});
  const pending = await run([swap]);
  assert.deepEqual(pending.remaining,[pass]);
  assert.throws(submit,/simulate/);
  const ok = await run([pass],pending.previewId);
  assert.match(ok.finalMeasurements,/^[^\n]+\n- QB → Y · 2.5 秒出手 · 3.5 秒到达 · 接球点/);
  assert.equal(submit().kind,'answer');
  for (const wrong of [{receiverId:z},{throwAt:2},{arriveAt:4}]) {
    assert.ok((await run([swap,{...pass,...wrong}])).error);
    assert.equal(tools.hasCompleteTrial(),false);
    assert.throws(submit,/simulate/);
  }
  const result = local(play,trial);
  assert.equal(result.kind,'answer');
  assert.equal(result.message,ok.finalMeasurements);
  assert.match(local(play,'Only simulate swap Y and Z routes, then pass to Y, release at 2.5 s, arrive at 3.5 s','en').message,/QB → Y.*2.5 s.*3.5 s/);
  assert.deepEqual(play,before);
});

test('open-ended plans cannot use the right intermediate pass to conceal a different final target or time',()=>{
  const play = sample('Flood'), y = player(play,'Y').id, z = player(play,'Z').id;
  const request = input(play,trial+'，再标一下接球位置');
  const ops = [{kind:'route_exchange',mode:'swap',playerId:y,otherPlayerId:z},{kind:'pass',receiverId:y,throwAt:2.5,arriveAt:3.5}];
  for (const patch of [{receiverId:z},{passAt:1.5},{arriveAt:5}]) {
    const bad = [...ops,{kind:'ball_update',patch}];
    assert.throws(()=>assertRequestedEdit(request,bad,proposeEdit(play,bad),{partial:true}),/final play/);
  }
  assert.equal(local(play,'传给 QB').kind,'clarify');
  assert.equal(local(play,'传给 Y，3 秒出手、2 秒到达').kind,'clarify');
});

test('jet and dig must survive the entire sequence, including later diagram commands',()=>{
  const play = sample('Flood'), y = player(play,'Y').id;
  const phrase = 'Y 先向左 jet motion，再让 Y 跑 8 码 dig';
  const request = input(play,phrase);
  const {operations} = local(play,phrase);
  const [motion,route] = operations;
  assert.equal(motion.playerId,y);
  assert.deepEqual(local(play,'Y jet motion left, then change Y to an 8 yard dig','en').operations,operations);
  assert.deepEqual(assertRequestedEdit(request,operations,proposeEdit(play,operations)),[]);
  const right = local(play,'Y 先向右 jet motion，再让 Y 跑 8 码 dig').operations;
  assert.deepEqual(local(play,'Y jet motion right, then have Y run an 8 yard dig','en').operations,right);
  assert.deepEqual(assertRequestedEdit(input(play,phrase.replace('左','右')),right,proposeEdit(play,right)),[]);
  for (const bad of [[route],[route,motion],[{...motion,toward:'right'},route],[{...motion,type:'orbit'},route]]) {
    assert.throws(()=>assertRequestedEdit(request,bad,proposeEdit(play,bad)));
  }
  const changed = [...operations,{...route,concept:'out'}];
  assert.throws(()=>assertRequestedEdit(input(play,phrase+'，再解释一下'),changed,proposeEdit(play,changed)),/primary route/);
  assert.match(local(play,'只试算，'+phrase).message,/向左预动.*2 秒[\s\S]+8 码/);
});

test('short Chinese timing, explicit QB and later edits preserve the final requirements',()=>{
  const play = sample('Flood'), y = player(play,'Y').id, z = player(play,'Z').id;
  const phrase = '只试算，互换 Y 和 Z 的路线，然后 QB 传给 Y，2.5s 出手、3.5s 到';
  const swap = [{kind:'route_exchange',mode:'swap',playerId:y,otherPlayerId:z}];
  const remaining = assertRequestedEdit(input(play,phrase),swap,proposeEdit(play,swap),{partial:true});
  assert.deepEqual(remaining,[{kind:'pass',receiverId:y,throwAt:2.5,arriveAt:3.5}]);
  assert.equal(local(play,phrase).message,local(play,trial).message);
  const early = local(play,'Y 先向左 jet motion，再让 Y 跑 8 码 dig，然后传给 Y，1 秒出手、3 秒到达');
  const check = validateTactics(proposeEdit(play,early.operations).play);
  assert.equal(check.issues.find(r=>r.code==='release-before-motion-end').time,1);
  const mesh = sample('Mesh'), {operations} = local(mesh,delayed);
  const bad = [...operations,{...operations[1],delay:0}];
  assert.throws(()=>assertRequestedEdit(input(mesh,delayed+'，再标注折点'),bad,proposeEdit(mesh,bad)),/timing changed/);
});
