import test from 'node:test';
import assert from 'node:assert/strict';
import {makePlay,starterWorkspace,addRoute} from '../web/model.js';
import {compileFormation} from '../web/formation-layout.js';
import {proposeEdit} from '../web/assistant-proposal.js';
import {assertRequestedEdit,boardExamples,isReadOnlyRequest,planBoardRequest,recognizeBoardRequest,recognizeBoardCommand} from '../web/assistant-decision.js';

const flood = () => starterWorkspace().plays.find(p=>p.title.includes('Flood'));
const id = (p,label) => p.players.find(m=>m.label === label).id;
function resolve(instruction,play=flood(),extras={}) {
  const context = {play,...extras};
  const decision = recognizeBoardRequest(instruction,context);
  assert.ok(decision,instruction);
  return planBoardRequest(decision,context);
}
const check = (instruction,play,ops,extra={}) => assertRequestedEdit({instruction,board:{play},...extra},ops,
  proposeEdit(play,ops,{formations:extra.editor?.data?.formations}));

test('whole, explicit, locale-independent alignment commands compile into an exact front',()=>{
  const play=flood();
  for (const [expected,...inputs] of [
    ['3–4','添加防守阵型 3-4','添加3-4','请帮我添加 ３－４ 防守！','摆出3—4阵型','Add a 3-4 defense.','please add 34 defense'],
    ['3–3–5','添加3-3-5','增加防守 335','添加3 名锋线，3 名线卫，5 名后卫','add 3 DL, 3 LB, 5 DB'],
    ['Nickel','添加 Nickel 防守','add a nickel defense','加上镍币防守'],
    ['Dime','add defense dime','添加十美分防守'],
    ['5–2–4','布置 5-2-4 防守','add a 5–2–4 defensive front'],
  ]) for (const input of inputs) {
    const plan=resolve(input,play);
    assert.deepEqual(plan.operations,[{kind:'defense_formation',mode:'add',formation:expected}],input);
    check(input,play,plan.operations);
  }
});

test('ambiguous, negated, conditional, mixed and descriptive prompts stay with the full planner',()=>{
  const play=flood();
  for (const input of [
    '如果添加 3-4，右侧会露出空当吗？','不要添加3-4','添加防守阵型 3-4，然后安排深区','不换路线，保持 Y 和 Z 不变',
    '能不能换一下路线？','把 Y 和 Z 互换位置','互换 Y 和 Z 的备用路线','Y copy Z','what if I add 3-4 defense?',
    '添加3-4，别动进攻','请看 3-4 与 4-3 有何区别','switch Y and Z positions','Swap routes if Y is open',
    'reset defense to Bear 46','添加4-2-5 Over，左侧角卫突袭','3-4','give me two possible fronts',
    '加上 3-4\n再做区域防守','Swap Y and Z routes?','swap routes of Y and Z, then adjust the snap',
  ]) assert.equal(recognizeBoardRequest(input,{play}),null,input);
  for (const s of ['只试算互换路线','只读检查','只返回文字结论','Read-only check','please just simulate this','Text only.','不要生成待应用修改'])
    assert.equal(isReadOnlyRequest(s),true,s);
  for (const s of ['添加 3-4 防守','互换 Y 和 Z 主路线，别动站位','只改 Y 的路线','Show a 3-4 preview without applying it'])
    assert.equal(isReadOnlyRequest(s),false,s);
});

test('the example and quick choices follow every playing format and always resolve as displayed',()=>{
  for (const count of [5,6,7,8,9,11,12]) for (const locale of ['zh-CN','en']) {
    const play=makePlay({count});
    const {edit}=boardExamples({play},locale);
    const result=resolve(edit,play,{locale});
    const next=proposeEdit(play,result.operations);
    assert.equal(next.play.players.filter(p=>p.side==='defense').length,count);
    const ask=resolve(locale==='en'?'Add defense':'添加防守阵型',play,{locale});
    assert.equal(ask.kind,'clarify');
    assert.ok(ask.choices.length >= 2);
    for (const {label,instruction,expected} of ask.choices) {
      assert.deepEqual(recognizeBoardRequest(instruction,{play}),expected);
      const front=resolve(instruction,play);
      assert.equal(compileFormation(front.operations[0],{count}).name,label);
    }
    const repeated=resolve(edit,next.play,{locale});
    assert.equal(repeated.kind,'clarify');
    assert.equal(repeated.choices.length,1);
    assert.equal(resolve(repeated.choices[0].instruction,next.play,{locale}).operations[0].mode,'reset');
  }
});

test('team templates resolve by identity, including suffixes that look like preset syntax',()=>{
  const play=flood();
  const make = (id,name)=>({id,name,book:'defense',league:11,players:makePlay({book:'defense',formation:'4–3'}).players});
  const formations=[make('own','Team Shell'),make('collision','3-4 防守'),make('collision2','Nickel Defense'),make('bang','Nickel!')];
  const result=resolve('添加防守阵型 Team Shell',play,{formations});
  assert.equal(result.operations[0].formationId,'own');
  const menu=resolve('添加防守阵型',play,{formations});
  assert.ok(menu.choices.some(c=>c.expected.spec.formationId==='own'));
  assert.ok(!menu.choices.some(c=>['3-4 防守','Nickel Defense','Nickel!'].includes(c.label) && !c.expected.spec.formationId));
  const duplicate=[...formations,make('other','Team Shell')];
  assert.equal(resolve('添加 Team Shell',play,{formations:duplicate}).kind,'clarify');
  assert.equal(resolve('添加3-4',play,{formations:[make('scout','3–4')]}).kind,'clarify');
  assert.equal(recognizeBoardRequest('添加 Team Shell',{play,formations:[]}),null);
  check('添加 Team Shell',play,result.operations,{editor:{data:{formations}}});
  assert.throws(()=>check('添加 Team Shell',play,[{kind:'defense_formation',formation:'4-3',mode:'add'}],{editor:{data:{formations}}}));
});

test('swaps take exactly two actors, preserve order for transfers and respect a multi-selection',()=>{
  const play=flood(),playerId=id(play,'Y'),otherPlayerId=id(play,'Z');
  const op={kind:'route_exchange',mode:'swap',playerId,otherPlayerId};
  for (const input of ['互换 Y 和 Z 的路线','请帮我把y和z跑动路线互换一下','把 Y 和 Z 的路线交换','Y和Z互换路线','互换一下Y和Z的路线',
    '请让 Y 与 Z 对调主路线','Swap Y and Z routes','swap routes between Y and Z','switch the routes of Y with Z']) {
    assert.deepEqual(resolve(input,play).operations,[op],input);
    check(input,play,[op]);
  }
  for (const [suffix,geometry] of [['，按原方向平移','relative'],['，保留原落点','landmarks']]) {
    const request='Y和Z互换路线'+suffix;
    assert.deepEqual(resolve(request,play).operations,[{...op,geometry}]);
    assert.throws(()=>check(request,play,[op]));
  }
  for (const input of ['交换路线','让两个互换路线','两个人互换路线','互换选中两人的路线','swap selected routes']) {
    assert.equal(resolve(input,play).kind,'clarify');
    assert.deepEqual(resolve(input,play,{selectedPlayerIds:[playerId,otherPlayerId]}).operations,[op],input);
  }
  play.players.push({...play.players.find(p=>p.id===playerId),id:'second'});
  assert.equal(resolve('Y 和 Z 互换路线',play).kind,'clarify');
  assert.deepEqual(resolve('Y 和 Z 互换路线',play,{selectedPlayerIds:[playerId]}).operations,[op]);
});

test('one missing route offers directional copy / move rather than an empty swap or silent overwrite',()=>{
  const play=flood();
  for (const locale of ['zh-CN','en']) {
    const choice=resolve('互换 Y 和 H 的路线',play,{locale});
    assert.equal(choice.kind,'clarify');
    assert.match(choice.message,/H/);
    assert.deepEqual(choice.choices.map(c=>resolve(c.instruction,play,{locale}).operations[0]),
      ['copy','move'].map(mode=>({kind:'route_exchange',mode,playerId:id(play,'Y'),otherPlayerId:id(play,'H')})));
    const occupied=resolve('把 Y 的路线复制给 Z',play,{locale});
    assert.equal(occupied.kind,'clarify');
    assert.equal(resolve(occupied.choices[0].instruction,play).operations[0].mode,'swap');
  }
  const none=resolve('互换 Y 和 Z 的路线',makePlay());
  assert.equal(none.kind,'clarify');
  assert.equal(none.choices,undefined);
});

test('an explicit exchange rejects other targets, extra changes, duplicate swaps and optional-route substitution',()=>{
  const play=flood();
  addRoute(play,'Y',[[68,22]],'route',{optional:true});
  const request='互换 Y 和 Z 的路线', op=resolve(request,play).operations[0];
  for (const ops of [[op,op],[{...op,otherPlayerId:id(play,'X')}],[{...op,routeId:play.routes.at(-1).id}],
    [op,{kind:'play_update',patch:{notes:'Extra'}}],[{kind:'play_mirror'}]])
    assert.throws(()=>check(request,play,ops));
  check(request,play,[{...op,playerId:op.otherPlayerId,otherPlayerId:op.playerId}]);
});

test('legacy mixed-size overlays require an explicit comparison even through the opponent command',()=>{
  const play=makePlay({count:7});
  for(const op of [{kind:'defense_formation',mode:'add',formation:'4-3'},{kind:'opponents_set',count:11,enabled:true}]) {
    for (const request of ['添加防守阵型','加一套防守观察11码路线','Quick pressure package']) assert.throws(()=>check(request,play,[op]),/7-player/);
    for (const request of ['对照 11 名防守球员','对比十一人制防守','Compare with an 11-player defense']) check(request,play,[op]);
  }
});

test('local route reports measure start displacement and landmark depth separately, including on pending swaps',()=>{
  const play=flood(),before=structuredClone(play);
  const report=resolve('查看 Y 和 Z 的主路线',play);
  assert.equal(report.kind,'answer');
  assert.match(report.message,/当前战术[\s\S]*Y[\s\S]*11\.5 码[\s\S]*从起点前进 13 码[\s\S]*Z[\s\S]*直线[\s\S]*25 码/);
  assert.equal(report.highlights.length,4);
  assert.deepEqual(report.playerIds,[id(play,'Y'),id(play,'Z')]);
  assert.ok(report.routeIds.every(r=>play.routes.some(route=>r===route.id)));
  assert.deepEqual(play,before);
  const next=proposeEdit(play,resolve('Y和Z互换路线',play).operations).play;
  const nextReport=resolve('Show Y and Z routes',next,{locale:'en',staged:true});
  assert.match(nextReport.message,/Pending preview[\s\S]*Y[\s\S]*Straight[\s\S]*23\.5 yd/);
  assert.match(resolve('看一下 X 的路线',play).message,/X.*16 码/);
  assert.match(resolve('查看 H 的路线',play).message,/暂无主路线/);
  assert.equal(resolve('查看 CB 的路线',makePlay({book:'defense',formation:'3-4'})).kind,'clarify');
  assert.equal(recognizeBoardRequest('Show all routes',{play}),null);
  assert.equal(recognizeBoardRequest('看一下 X 的路线是否合适',{play}),null);
});

test('only fully recognized, verifiable commands can be planned as a local sequence',()=>{
  const play=flood(),ctx={play};
  for (const instruction of ['添加 3-4 防守，然后互换 Y 和 Z 的路线','Swap Y and Z routes, then add a 3-4 defense']){
    const decision=recognizeBoardCommand(instruction,ctx);
    assert.equal(decision.kind,'sequence');
    const plan=planBoardRequest(decision,ctx);
    assert.equal(plan.operations.length,2);
    check(instruction,play,plan.operations);
  }
  for(const input of ['添加防守阵型 3-4，然后看看左边角卫有什么问题','交换 Y 和 Z 的路线，然后再交换 Y 和 Z 的路线',
    '互换 Y 和 Z 的路线，然后酌情把 Y 的路线复制给 H','只试算，添加3-4，然后谁跑直线？','添加3-4，然后改成4-3','添加3-4，然后暂停动画'])
    assert.equal(recognizeBoardCommand(input,ctx),null,input);
});

test('simulations answer from final field geometry and never offer to apply a scratch operation',()=>{
  const play=flood(),before=structuredClone(play);
  function trial(instruction,extra={}) {
    const context={play,...extra};
    assert.ok(isReadOnlyRequest(instruction),instruction);
    const intent=recognizeBoardCommand(instruction,context);
    assert.equal(intent?.kind,'inspect',instruction);
    const reply=planBoardRequest(intent,context);
    assert.equal(reply.operations,undefined);
    assert.equal(reply.choices,undefined);
    assert.deepEqual(play,before);
    return reply;
  }
  const report=trial('只试算，先把 Y 的路线复制给 H，然后互换 H 和 Z 的路线。传球目标保持不变。不修改战术。最终谁跑直线？另两人向哪边折？');
  assert.equal(report.kind,'answer');
  assert.deepEqual(report.highlights,[]);
  assert.match(report.message,/Y.*争球线前 11\.5 码.*向右/);
  assert.match(report.message,/Z.*争球线前 13 码.*向右/);
  assert.match(report.message,/H.*直线.*争球线前 22 码.*起点前进 25 码/);
  assert.match(report.message,/第 1 步 H、第 2 步 Z.*缩短/);
  const grouped=trial('只试算，添加3-4，然后交换Y和Z的路线',{staged:true});
  assert.match(grouped.message,/待应用预览.*未改图[\s\S]*3 锋线、4 线卫、4 后卫[\s\S]*Y.*直线.*23\.5/);
  assert.match(trial('Only simulate: swap Y and Z routes',{locale:'en'}).message,/No changes made[\s\S]*Z .*Shortened/);
  for (const input of ['试算添加3-4','只模拟：添加3-4','Only simulate a 3-4 defense'])
    assert.match(trial(input).message,/3–4/);
  for (const input of ['只试算，互换 Y 和 Z 的路线，保留 Y 的路线','只试算，互换 Y 和 H 的路线','只试算，添加 5-5-5'])
    assert.equal(trial(input).kind,'clarify');
  for (const input of ['只试算，添加3-4，然后评估突袭风险','只试算，互换 Y 和 Z 的路线，哪边空当更大？'])
    assert.equal(recognizeBoardCommand(input,{play}),null);
});

test('ordered clauses use the changing diagram, disallow reversed dependent edits and keep independent ones composable',()=>{
  const fixture=starterWorkspace().plays[0];
  for (const [play,instruction] of [
    [flood(),'把 Y 的路线复制给 H，然后互换 H 和 Z 的路线'],
    [flood(),'互换 Y 和 Z 的路线，然后把 Y 的路线复制给 H'],
    [fixture,'互换 Y 和 Z 的路线，然后互换 Y 和 H 的路线'],
    [fixture,'互换 Y 和 Z 的路线，然后把 Y 改成 5 码 slant'],
  ]) {
    const decision=recognizeBoardCommand(instruction,{play});
    assert.equal(decision?.kind,'sequence',instruction);
    const {operations:ops}=planBoardRequest(decision,{play});
    assert.equal(ops.length,2);
    const partial = subset => assertRequestedEdit({instruction,board:{play}},subset,proposeEdit(play,subset),{partial:true});
    assert.doesNotThrow(()=>partial([ops[0]]));
    check(instruction,play,ops);
    assert.throws(()=>check(instruction,play,[ops[0]]));
    assert.throws(()=>check(instruction,play,[...ops].reverse()));
    assert.throws(()=>partial([ops[1]]));
  }
  for (const start of ['请先添加防守阵型 3-4，然后','先添加 3-4 防守，再','添加 3-4 防守并']) {
    const text=start+'互换 Y 和 Z 的路线';
    const decision=recognizeBoardCommand(text,{play:fixture});
    assert.equal(decision?.kind,'sequence');
    const {operations}=planBoardRequest(decision,{play:fixture});
    assert.throws(()=>check(text,fixture,[{...operations[0],formation:'4-3'},operations[1]]));
  }
});

test('read-only turns and scoped prohibitions cannot replace or suppress affirmative instructions',()=>{
  const play=flood(),swap=resolve('互换 Y 和 Z 的路线',play).operations;
  for(const text of ['不要只解释，请直接互换 Y 和 Z 的路线','请不要只回答文字，我要把 Y 和 Z 的路线互换','不要改 X，互换 Y 和 Z 的路线']){
    assert.equal(isReadOnlyRequest(text),false);
    check(text,play,swap);
  }
  for(const text of ['不要交换 Y 和 Z 的路线，只看看它们各跑什么','只看一下 Y 和 Z 的路线，不动战术板','Do not swap the routes. Only show what Y and Z do.']){
    assert.equal(isReadOnlyRequest(text),true);
    assert.throws(()=>check(text,play,swap));
  }
  assert.throws(()=>check('不要加 4-3，请添加防守阵型 3-4',play,resolve('添加 4-3',play).operations));
});

test('playback shortcuts have no write lane, no mutation and no dependency on a model',()=>{
  const play=flood(),old=structuredClone(play);
  for (const [request,patch] of [['暂停动画',{playing:false}],['pause playback',{playing:false}],['切换到 0.5 倍速',{speed:.5}],['Speed to 1.5x',{speed:1.5}]])
    assert.deepEqual(resolve(request,play),{kind:'editor',actions:[{kind:'playback_set',...patch}]});
  assert.deepEqual(play,old);
});

test('personnel answers count real labels, keep unknown slots and never guess who is a linebacker',()=>{
  for(const [name,count] of [['4-3',3],['3-4',4],['Nickel',2],['Dime',1],['2-4-5',4]]) {
    const play=flood(),next=proposeEdit(play,resolve('添加 '+name,play).operations).play;
    const answer=resolve('这套防守阵型有几名线卫？',next,{staged:true});
    assert.equal(answer.kind,'answer');
    assert.ok(answer.message.includes('待应用预览')&&answer.message.includes('线卫 '+count+' 人'));
    assert.equal(answer.playerIds.length,count);
    assert.equal(resolve('How many linebackers are there?',next,{locale:'en'}).playerIds.length,count);
    next.players.find(p=>answer.playerIds.includes(p.id)).label='A9';
    assert.match(resolve('有几个线卫',next).message,/已识别线卫.*[\s\S]*位置待确认 1 人/);
    assert.match(resolve('场上有多少名防守球员',next).message,/防守球员 11 人/);
  }
  assert.equal(resolve('查看 Y 和 Z 的主路线？').kind,'answer');
  for(const input of ['只读分析','请别改动任何东西，只看看 Y 和 Z','How many defenders?','Don’t change anything'])
    assert.equal(isReadOnlyRequest(input),true,input);
  for(const input of ['show our routes','show their routes','show all routes','查看 Y 然后修改路线','查看 X 的路线并把终点移到中路'])
    assert.equal(recognizeBoardCommand(input,{play:flood()}),null,input);
});

test('an explicit selection and a conversational pronoun refer to the right pair',()=>{
  const play=starterWorkspace().plays[0], report=resolve('查看 Y 和 Z 的路线',play);
  const selectedPlayerIds=['X','H'].map(l=>id(play,l));
  const previous=[report], context={selectedPlayerIds,previous};
  const pair = result => [result.operations[0].playerId,result.operations[0].otherPlayerId];
  assert.deepEqual(pair(resolve('让他们俩互换路线',play,context)),report.playerIds);
  for(const command of ['互换选中两人的路线','Swap selected routes']){
    assert.deepEqual(pair(resolve(command,play,context)),selectedPlayerIds);
    assert.equal(resolve(command,play,{previous}).kind,'clarify');
  }
  assert.equal(resolve('交换路线',play,{previous:[{...report,status:'stale'}]}).kind,'clarify');
  assert.deepEqual(pair(resolve('交换路线',play,{previous})),report.playerIds);
  const text='Swap Y and Z routes, then swap X and H routes';
  const both=planBoardRequest(recognizeBoardCommand(text,{play}),{play});
  const input={instruction:text,board:{play}};
  for(const op of both.operations) {
    const proposal=proposeEdit(play,[op]);
    assert.doesNotThrow(()=>assertRequestedEdit(input,[op],proposal,{partial:true}));
    assert.throws(()=>assertRequestedEdit(input,[op],proposal));
  }
  check(text,play,both.operations);
});

test('ambiguous assignments ask which route and bind the choice to the exact actors and geometry',()=>{
  const play=flood();
  addRoute(play,'Y',[[68,22]],'route');
  const previous=[resolve('查看 Y 和 Z 的路线',play)];
  const choice=resolve('让他们俩互换路线',play,{previous});
  assert.equal(choice.kind,'clarify');
  assert.equal(choice.choices.length,2);
  const {instruction,routeChoice}=choice.choices[1];
  assert.match(instruction,/Y.*Z/);
  assert.ok(routeChoice);
  const selected=resolve(instruction,play,{routeChoice});
  assert.equal(selected.operations[0].routeId,play.routes.at(-1).id);
  assert.equal(selected.operations[0].otherRouteId,play.routes.find(r=>r.playerId===id(play,'Z')).id);
  const oldId=play.routes[0].id;
  proposeEdit(play,selected.operations);
  assert.equal(play.routes[0].id,oldId);
  play.routes.at(-1).points[1].y++;
  assert.equal(resolve(instruction,play,{routeChoice}).kind,'clarify');
});

const localGroup = (text,play,extra={}) => {
  const context={play,...extra};
  const decision=recognizeBoardCommand(text,context);
  assert.ok(decision,text);
  const plan=planBoardRequest(decision,context);
  assert.equal(plan.kind,'edit',text);
  return plan.operations;
};

test('local and model steps bind a pronoun to the most recent assignment, never an unrelated selection',()=>{
  const play=flood(), x=id(play,'X'), y=id(play,'Y');
  const prior=resolve('查看 X 的路线',play);
  const context={previous:[prior],selectedPlayerIds:[x]};
  const instruction='让 Y 跑 8 码 dig，然后把这条路线改成 post';
  const [first,second]=localGroup(instruction,play,context);
  assert.deepEqual([first.playerId,second.playerId,second.depthYards],[y,y,8]);
  check(instruction,play,[first,second],context);
  assert.throws(()=>check(instruction,play,[first,{...second,playerId:x}],context));
  for (const report of [resolve('查看 Y 和 Z 的路线',play),resolve('查看 LT 的路线',play),
    {...prior,status:'stale'}, {...prior,routeIds:['previous-route']}])
    assert.equal(resolve('把那条路线改成 8 码 post',play,{...context,previous:[report]}).kind,'clarify');
  const none=resolve('查看 LT 和 RT 的路线',play);
  const ask=resolve('他们俩互换路线',play,{previous:[none],selectedPlayerIds:[x,y]});
  assert.equal(ask.kind,'clarify');
  assert.match(ask.message,/LT.*RT/);
});

test('new actors use verified slots and cannot be omitted, substituted or captured by imported IDs',()=>{
  const play=flood();
  play.players[0].id='$front.11';
  const text='添加 3-4，然后让 FS 跑 18 码 go，然后把这条路线改成 post';
  const [add,go,post]=localGroup(text,play);
  assert.equal(add.as,'front2');
  assert.equal(go.playerId,'$front2.11');
  assert.equal(post.playerId,go.playerId);
  const ops=[{...add,as:'unit'},{...go,playerId:'$unit.11'},{...post,playerId:'$unit.11'}];
  check(text,play,ops);
  assert.throws(()=>check(text,play,ops.slice(0,2)));
  assert.throws(()=>check(text,play,[...ops.slice(0,2),{...post,playerId:'$unit.10'}]));
  const next=proposeEdit(play,ops).play;
  assert.equal(next.routes.find(r=>r.playerId===id(next,'FS')).intent.concept,'post');
});

test('placement and timing survive punctuation inside longer commands and follow-up choices',()=>{
  const play=flood();
  for (const text of ['添加 3-4 防守，然后互换 Y 和 Z 的路线，保留原落点',
    'Add defense 3 DL, 4 LB, 4 DB, then swap Y and Z routes, keep landmarks.']){
    const [front,exchange]=localGroup(text,play);
    assert.equal(exchange.geometry,'landmarks');
    check(text,play,[front,exchange]);
    assert.throws(()=>check(text,play,[exchange]));
    assert.throws(()=>check(text,play,[front,{...exchange,geometry:'relative'}]));
  }
  const timed='先互换 Y 和 Z 的路线，然后让 Y 跑 8 码 dig，晚半秒启动';
  const ops=localGroup(timed,play);
  assert.equal(ops[2].delay,.5);
  check(timed,play,ops);
  assert.throws(()=>check(timed,play,ops.slice(0,2)));
  for(const text of ['互换 Y 和 H 的路线，保留原落点','把 Y 的路线复制给 Z，保留原落点']){
    const ask=resolve(text,play);
    assert.ok(ask.choices.length);
    for(const choice of ask.choices) assert.equal(resolve(choice.instruction,play).operations[0].geometry,'landmarks');
  }
});

test('the exact end of motion is permitted when a fractional early start lands on it',()=>{
  const play=flood(), playerId=id(play,'Y');
  let next=proposeEdit(play,[{kind:'motion',type:'shift',toward:'left',playerId}]).play;
  const path=kind=>next.routes.find(r=>r.playerId===playerId && r.kind===kind).id;
  next=proposeEdit(next,[
    {kind:'timing',playerId,routeId:path('motion'),delay:.1,duration:.2},
    {kind:'timing',playerId,routeId:path('route'),delay:.8,duration:4},
  ]).play;
  const ops=resolve('把 Y 的路线改成 8 码 dig，提前半秒启动',next).operations;
  assert.equal(ops[1].delay,.1+.2);
  proposeEdit(next,ops);
  assert.equal(resolve('把 Y 的路线改成 8 码 dig，提前0.51秒启动',next).kind,'clarify');
});

test('explicit invariants check final players, routes and possession even with an open-ended qualifier',()=>{
  const play=flood(), x=id(play,'X');
  const [swap]=resolve('互换 Y 和 Z 的路线',play).operations;
  const [front]=resolve('添加3-4',play).operations;
  const shift={kind:'move_player',playerId:x,dyYards:1};
  const target={kind:'ball_update',patch:{receiverId:x}};
  const holder={kind:'ball_update',patch:{holderId:x}};
  for (const [instruction,wanted,unwanted] of [
    ['别动 X，互换 Y 和 Z 的路线',swap,shift],
    ['不要改 X 的位置，互换 Y 和 Z 的路线',swap,shift],
    ['互换 Y 和 Z 的路线，球员站位不动',swap,shift],
    ['互换 Y 和 Z 的路线，不要调整接球人',swap,target],
    ['互换 Y 和 Z 的路线，保留球权',swap,holder],
    ['Keep the receiver unchanged, swap Y and Z routes',swap,target],
    ['保持进攻不变，添加 3-4 防守',front,holder],
    ['保持进攻不变，添加 3-4 防守',front,swap],
  ]) {
    assert.equal(localGroup(instruction,play).length,1);
    const open=instruction+'，并按需布置深区';
    check(open,play,[wanted]);
    assert.throws(()=>check(open,play,[wanted,unwanted]),/Keep the/);
  }
  assert.throws(()=>check('不要加4-3，酌情换线',play,[{...front,formation:'4-3-4'}]),/excluded/);
  assert.throws(()=>check('不要将 X 改成 8 码 dig，酌情换线',play,[{kind:'route',playerId:x,concept:'dig',depthYards:8}]),/excluded/);
});

test('repeating the same swap is unsafe at a sideline, but distinct route slots and rotations are independent',()=>{
  const play=starterWorkspace().plays[0], [swap]=resolve('互换 Y 和 Z 的路线',play).operations;
  const [other]=resolve('互换 X 和 Y 的路线',play).operations;
  assert.throws(()=>check('互换 Y 和 Z 的路线，再互换 Z 和 Y 的路线',play,[swap,swap]),/twice/);
  check('按顺序轮换三名球员的路线',play,[swap,other,swap]);
  addRoute(play,'Y',[[73,31]]);
  addRoute(play,'Z',[[87,22]]);
  const paths=playerId=>play.routes.filter(r=>r.kind==='route'&&r.playerId===playerId);
  const slots=[0,1].map(i=>({...swap,routeId:paths(swap.playerId)[i].id,otherRouteId:paths(swap.otherPlayerId)[i].id}));
  check('分别交换第一条和第二条路线',play,slots);
  assert.throws(()=>check('交换路线',play,[slots[0],slots[0]]),/twice/);
});

test('short board questions use local reports in both languages',()=>{
  for (const s of ['防守总共有几人？','How many defenders total?','What routes are Y and Z running?','Y 和 Z 分别跑什么路线？']) {
    assert.equal(isReadOnlyRequest(s),true,s);
    assert.equal(resolve(s).kind,'answer',s);
  }
});

test('a request to leave everything else alone keeps the preview closed to extra commands',()=>{
  const play=flood();
  for (const text of ['只互换 Y 和 Z 的路线，其他不变。','互换 Y 和 Z 的路线，其余保持不变。','Swap the routes of Y and Z, leave everything else unchanged.']) {
    const [swap]=localGroup(text,play);
    check(text,play,[swap]);
    assert.throws(()=>check(text,play,[swap,{kind:'play_mirror'}]),/Only preview/);
  }
  for (const text of ['不要只试算，请直接添加3-4防守','别只模拟，添加3-4','Do not just simulate, add a 3-4 defense']) {
    assert.equal(isReadOnlyRequest(text),false,text);
    check(text,play,localGroup('添加3-4',play));
  }
});

test('defensive assignments resolve on the newly added unit, including lateral role queries',()=>{
  const play=flood();
  for (const text of ['添加3-4，然后给右侧安全卫布置右侧深半区，最后互换 Y 和 Z 的路线',
    'Add a 3-4 defense, then assign the right safety to the right deep half, then swap Y and Z routes']) {
    const [add,zone,swap]=localGroup(text,play);
    assert.equal(zone.preset,'deep_half');
    assert.equal(zone.side,'right');
    assert.equal(zone.playerId,'$'+add.as+'.11');
    check(text,play,[add,zone,swap]);
    for (const wrong of [{side:'left'},{playerId:'$'+add.as+'.10'},{preset:'deep_third'}])
      assert.throws(()=>check(text,play,[add,{...zone,...wrong},swap]),/zone/);
    const next=proposeEdit(play,[add,zone,swap]).play;
    assert.equal(next.routes.find(r=>r.playerId===id(next,'FS')).points.at(-1).x,80);
    assert.equal(next.zones.length,1);
    assert.equal(next.routes.find(r=>r.playerId===id(next,'Y')).points.length,2);
    assert.equal(resolve('给角卫布置左侧浅区',next).kind,'clarify');
    const [cb]=localGroup('给左侧角卫布置右侧浅区',next);
    assert.equal(cb.preset,'flat');
    assert.equal(cb.side,'right');
    assert.ok(next.players.find(p=>p.id===cb.playerId).x<50);
  }
  const trial=recognizeBoardCommand('只试算，添加3-4，再让 FS 负责右侧深半区',{play});
  assert.match(planBoardRequest(trial,{play}).message,/未改图[\s\S]*FS.*纵深半区.*向右/);
  assert.equal(recognizeBoardCommand('给右侧安全卫布置右侧深区',{play}),null);
});
