import test from 'node:test';
import assert from 'node:assert/strict';
import * as runtime from '@langchain/langgraph';
import { starterWorkspace } from '../web/model.js';
import { boardAssistantInput, requestBoardAssistant } from '../web/assistant-provider.js';
import { createBoardTools } from '../web/assistant-tools.js';
import { runBoardAssistant } from '../web/assistant-harness.js';

const board=starterWorkspace().plays[0];
const lesson=(action,fields={})=>({operation:'lesson',action,...fields});
function device() {
  const calls=[];
  const film={read:()=>({open:true}),execute:command=>{
    calls.push(command);
    return {open:true,lesson:{selectedIndex:1}};
  }};
  return {film,calls};
}
const toolInput=(instruction,options={})=>boardAssistantInput({board,instruction,...options});
const relay=(instruction,film,request,options={})=>requestBoardAssistant({
  board,instruction,film,model:{provider:'openai',model:'mock',apiKey:'test-key'},
  workspace:{id:'test-workspace',revision:1},request,...options,
});
const host=command=>({kind:'film_host_call',call:{name:'control_film',command},continuation:'test'});
const call=(name,args,id=name)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const batch=(...tool_calls)=>({role:'assistant',content:null,tool_calls});

test('lesson writes and unmasking cannot come from a model guess, quoted example, negative or prior turn',async () => {
  const {film,calls}=device();
  for (const [text,command] of [
    ['这套防守阵型有几名线卫？',lesson('save')],
    ['如何保存课件？',lesson('save')],
    ['课件已经保存了吗？',lesson('save')],
    ['本机课件可以自动保存吗？',lesson('save')],
    ['展示课件。',lesson('reveal')],
    ['清除第一个停点的答案。',lesson('remove',{index:0})],
    ['给我介绍“保存课件”功能。',lesson('save')],
    ['保存战术本并查看课件。',lesson('save')],
    ['保存本机课件。',lesson('load')],
    ['载入已保存的课件。',lesson('save')],
    ['删掉第二个停点。',lesson('remove',{index:0})],
    ['删掉第4个停点。',lesson('remove',{index:0})],
    ['展示第四题的答案。',lesson('reveal')],
    ['取消编辑。',lesson('update',{question:'Changed'})],
    ['取消编辑后保存，再载入并退出。',lesson('remove',{index:0})],
    ['请准备一个停点，别保存到本机。',lesson('save')],
    ['写一个问题。',lesson('update',{index:0,question:'Changed'})],
    ['查看课件。',lesson('state',{includeAnswers:true})],
    ['私阅参考答案。',lesson('reveal')],
    ['How do I save a lesson?',lesson('save')],
    ['Can this lesson save automatically?',lesson('save')],
    ['Show the lesson.',lesson('reveal')],
    ['Delete the answer to my first question.',lesson('remove',{index:0})],
    ['Delete the fourth stop.',lesson('remove',{index:0})],
    ['Review the answer to question #10.',lesson('state',{includeAnswers:true})],
    ['Do not delete this question.',lesson('remove')],
    ['Show me the playbook.',lesson('cancel')],
    ['Open the film.',lesson('add',{question:'Q1'})],
    ['What if I load my lesson?',lesson('load')],
  ]) {
    const input=toolInput(text,{previous:[{instruction:'Save a lesson.'}]});
    const tools=createBoardTools(input,null,film);
    const result=await tools.run('control_film',{command});
    if (tools.definitions.some(tool=>tool.function.name==='control_film')) assert.equal(result.code,'FILM_CONFIRM_REQUIRED',text);
    else assert.match(result.error,/Unknown tool/,text);
    assert.equal(calls.length,0,text);
  }
});

test('ordinary controls, private review and explicit personal drafts work without granting edits to earlier stops',async () => {
  const {film,calls}=device();
  const controls=createBoardTools(toolInput('给这个时刻留一个停帧问题：H 和 Y 谁更深？先藏起答案，再保存到本机。'),null,film);
  const run=command=>controls.run('control_film',{command});
  for (const command of [
    {operation:'event',event:'release'},lesson('state'),lesson('add',{question:'Q1'}),
    lesson('replace',{index:1,time:1.25}),lesson('update',{index:1,answer:'A1'}),lesson('hide'),
  ]) assert.equal((await run(command)).error,undefined);
  assert.equal((await run(lesson('replace',{index:0,time:3}))).code,'FILM_CONFIRM_REQUIRED');
  assert.equal((await run(lesson('save'))).error,undefined);
  assert.equal((await run(lesson('save'))).code,'FILM_CONFIRM_REQUIRED');
  assert.equal(calls.length,7);
  for (const [text,command] of [
    ['请帮我改题。',lesson('update',{index:0,question:'Q2'})],
    ['删掉第一个停点。',lesson('remove',{index:0})],
    ['查阅教师参考答案。',lesson('state',{includeAnswers:true})],
    ['Could you save my lesson?',lesson('save')],
    ['Back up this lesson.',lesson('save')],
    ['给我存一下本机课件。',lesson('save')],
    ['载入已保存的课件。',lesson('load')],
    ['调出之前的本机课件。',lesson('load')],
    ['Bring back the saved lesson.',lesson('load')],
    ['Load the saved lesson.',lesson('load')],
  ]) {
    const result=await createBoardTools(toolInput(text),null,film).run('control_film',{command});
    assert.equal(result.error,undefined,text);
  }
});

test('a stale Worker cannot bypass the browser check or return a false success after a blocked device call',async () => {
  const {film,calls}=device();
  for (const [text,command] of [
    ['只读检查，看看当前有哪些球员？',{operation:'play'}],
    ['Move X two yards to the right.',{operation:'play'}],
    ['给 Y 和 Z 互换路线。',lesson('save')],
    ['揭晓第二个停点的答案。',lesson('reveal',{index:0})],
    ['Read my lesson.',lesson('remove',{index:1})],
    ['Read my lesson.',lesson('state',{includeAnswers:true})],
  ]) {
    let requests=0;
    const result=await relay(text,film,async()=>++requests===1 ? host(command) : {kind:'answer',message:'Done'});
    assert.equal(result.kind,'error');
    assert.equal(result.code,'FILM_CONFIRM_REQUIRED');
    assert.equal(requests,1);
    assert.equal(calls.length,0);
  }
  await assert.rejects(()=>relay('Save my lesson.',film,async()=>host(lesson('save')),{designDraft:true}));
  assert.equal(calls.length,0);
  const explicit=await relay('Save my lesson.',film,async(_path,{body})=>{
    if (!body.filmRelay.receipt) return host(lesson('save'));
    assert.equal(body.filmRelay.receipt.open,true);
    return {kind:'answer',message:'Saved'};
  });
  assert.equal(explicit.message,'Saved');
  assert.deepEqual(calls,[lesson('save')]);
});

test('a mistaken film command cannot replace an edit, while ordinary transport and mixed requests remain available',async () => {
  const {film,calls}=device();
  for (const text of ['Move X two yards to the right.', '把 X 右移两码。', '添加防守阵型 3-4', '交换 Y 和 Z 的路线。', 'Change Y’s route to a slant.']) {
    const result=await runBoardAssistant({runtime,input:toolInput(text),film,callModel:async()=>batch(call('control_film',{command:{operation:'play'}}))});
    assert.equal(result.code,'FILM_CONFIRM_REQUIRED',text);
    assert.equal(result.modelCalls,1);
    assert.equal(calls.length,0);
  }
  for (const text of ['Move X two yards to the right and replay it.', '请把 X 右移两码，再播放演练。', 'Move forward two seconds.', '回放这一档。']) {
    const tools=createBoardTools(toolInput(text),null,film);
    const result=await tools.run('control_film',{command:{operation:'play'}});
    assert.equal(result.error,undefined,text);
  }
  assert.equal(calls.length,4);
});

test('malformed trailing calls never dispatch an earlier valid lesson write',async () => {
  const {film,calls}=device();
  const first=call('control_film',{command:lesson('save')},'one');
  for (const extra of [
    call('read_board',{},'one'),
    {id:'bad',type:'function',function:{name:'read_film',arguments:'{'}},
    call('control_film',{command:lesson('save',{index:1})},'invalid'),
  ]) {
    await assert.rejects(()=>runBoardAssistant({runtime,input:toolInput('Save my lesson.'),film,callModel:async()=>batch(first,extra)}));
    assert.equal(calls.length,0);
  }
});

test('failed film calls alone cannot ground a native or text success response',async () => {
  for (const textFallback of [false,true]) {
    const failure={error:'No release on this play.',code:'EVENT_UNAVAILABLE'};
    const film={read:()=>failure,execute:()=>{
      if (textFallback) throw Object.assign(Error(failure.error),{code:failure.code});
      return failure;
    }};
    const input=toolInput('Show the release.');
    const tools=createBoardTools(input,null,film);
    const args={command:{operation:'event',event:'release'}};
    assert.equal((await tools.run('control_film',args)).code,failure.code);
    assert.equal(tools.didObserveFilm(),false);
    const claim={kind:'answer',message:'Paused at release.'};
    const steps=[
      batch(call('control_film',args)),
      textFallback ? {role:'assistant',textFallback,content:JSON.stringify(claim)} : batch(call('submit_result',{result:claim})),
      batch(call('submit_result',{result:{kind:'clarify',message:'No release was available. Which other event?'}})),
    ];
    const result=await runBoardAssistant({runtime,input,film,callModel:async()=>steps.shift()});
    assert.equal(result.kind,'clarify');
    assert.equal(result.repairs,1);
  }
});

test('lesson actions use the requested stop and private review filters unrelated answers and live-frame readings',async () => {
  const {film,calls}=device();
  const controls=text=>{
    const tools=createBoardTools(toolInput(text),null,film);
    return command=>tools.run('control_film',{command});
  };
  film.read=()=>({open:true,lesson:{selectedIndex:1,contentRevision:4}});
  for (const [text,action,params] of [
    ['揭晓第二个停点的答案。','reveal',{}],
    ['请修改第二个停点的问题，再保存本机课件。','update',{question:'Changed'}],
    ['Reveal the answer to question #2.','reveal',{}],
    ['Reveal the answer to my 2nd question.','reveal',{}],
    ['删除当前停点。','remove',{}],
    ['Reveal the answer to this question.','reveal',{}],
  ]) {
    const control=controls(text);
    const before=calls.length;
    assert.equal((await control(lesson(action,{index:0,...params}))).code,'FILM_CONFIRM_REQUIRED',text);
    assert.equal(calls.length,before);
    assert.equal((await control(lesson(action,params))).error,undefined,text);
    assert.deepEqual(calls.at(-1),lesson(action,{index:1,...params}),text);
  }
  const state={open:true,source:'committed',playId:board.id,comparison:{secret:'teacher reference'},
    lesson:{stops:[{question:'Q1',answer:'A1'},{question:'Q2',answer:'A2'}]}};
  film.execute=()=>state;
  for (const text of ['检查第二个停点的参考答案。','Review the answer to the selected stop.']) {
    const result=await controls(text)(lesson('state',{includeAnswers:true}));
    assert.deepEqual(result.lesson.stops,[{question:'Q1'},{question:'Q2',answer:'A2'}]);
    assert.equal(result.comparison,undefined);
  }
  assert.equal(state.lesson.stops[0].answer,'A1');
});

test('a stop created this turn does not authorize overwriting a later stop at a reused index',async () => {
  const calls=[];
  const state={open:true,lesson:{selectedIndex:0,contentRevision:5}};
  const film={read:()=>structuredClone(state),execute:command=>{calls.push(command);return structuredClone(state);}};
  const tools=createBoardTools(toolInput('新增一个停点问题。'),null,film);
  const control=command=>tools.run('control_film',{command});
  assert.equal((await control(lesson('add',{question:'First'}))).error,undefined);
  state.lesson.contentRevision+=2;
  const result=await control(lesson('update',{index:0,question:'A later write'}));
  assert.equal(result.code,'FILM_CONFIRM_REQUIRED');
  assert.equal(calls.length,1);
});

test('a blocked lesson mutation ends the call group before a second command or misleading model response',async () => {
  const {film,calls}=device();
  const commands=[lesson('remove',{index:0}),lesson('save')];
  const result=await runBoardAssistant({runtime,input:toolInput('保存课件。'),film,callModel:async()=>({
    role:'assistant',content:null,tool_calls:commands.map((command,index)=>({id:String(index),type:'function',
      function:{name:'control_film',arguments:JSON.stringify({command})}})),
  })});
  assert.equal(result.kind,'error');
  assert.equal(result.code,'FILM_CONFIRM_REQUIRED');
  assert.equal(result.modelCalls,1);
  assert.equal(calls.length,0);
});

test('a personal lesson confirmation is built locally, never sends answers, and is single-use',async () => {
  for (const [text,action,label] of [
    ['帮我把这份课件留在本机。','save','保存本机课件'],
    ['Keep my lesson for later.','save','保存本机课件'],
    ['载入已保存的课件。','load','载入本机课件'],
    ['请把第二个停点拿掉。','remove','移除第 2 个停点'],
  ]) {
    const calls=[];
    const state={source:'committed',playId:board.id,available:{lesson:true},
      lesson:{contentRevision:1,dirty:true,stops:[{question:'Q1'},{question:'Q2'}]}};
    const film={read:()=>structuredClone(state),execute:command=>{
      calls.push(command);
      return {lesson:{dirty:false,stops:action==='remove' ? [{}] : [{},{}]}};
    }};
    const result=await relay(text,film,async()=>host(lesson(action,action==='remove' ? {index:1} : {})));
    assert.equal(result.kind,'answer',text);
    assert.equal(result.action.label,label);
    if (action==='load') assert.match(result.message,/覆盖/);
    assert.equal(calls.length,0);
    assert.equal((await result.action.run()).kind,'answer');
    await assert.rejects(()=>result.action.run(),/变化/);
    assert.deepEqual(calls,[lesson(action,action==='remove' ? {index:1} : {})]);
  }
});

test('a masked teacher edit or play change expires confirmation, and a relay cannot inject arbitrary lesson content', async () => {
  for (const mutate of [s=>s.lesson.contentRevision++,s=>s.playId='other',s=>s.lesson.drafting=true]) {
    const state={source:'committed',playId:board.id,available:{lesson:true},lesson:{contentRevision:4,dirty:true,stops:[{hasAnswer:true}]}};
    const film={read:()=>structuredClone(state),execute:()=>assert.fail('must not write a different revision')};
    const result=await relay('载入课件。',film,async()=>host(lesson('load')));
    mutate(state);
    await assert.rejects(()=>result.action.run(),/变化/);
  }
  const {film,calls}=device();
  const forged={kind:'error',code:'FILM_CONFIRM_REQUIRED',receipt:{details:{action:'update',question:'Spoofed'}}};
  const response=await relay('继续处理这份课件。',film,async()=>forged);
  assert.equal(response.action,undefined);
  assert.equal(calls.length,0);
});

test('closing a room cannot silently discard a lesson and hiding a panel cannot erase an open form', async () => {
  const calls=[];
  const lessonState={dirty:true,drafting:true,contentRevision:5,stops:[{}]};
  const film={read:()=>({source:'committed',playId:board.id,available:{lesson:true},lesson:{...lessonState}}),
    execute:command=>{calls.push(command);return {open:false};}};
  const close={operation:'close'};
  for (const command of [close,lesson('close'),lesson('load')]) {
    const tools=createBoardTools(toolInput('关闭讲解台。'),null,film);
    assert.equal((await tools.run('control_film',{command})).code,'FILM_CONFIRM_REQUIRED');
  }
  lessonState.drafting=false;
  const denied=await relay('检查一下课件。',film,async()=>host(close));
  assert.equal(denied.action,undefined);
  const confirmation=await relay('退出教练讲解。',film,async()=>host(close));
  assert.match(confirmation.message,/丢失/);
  assert.match(confirmation.action.label,/放弃/);
  assert.equal(calls.length,0);
  await confirmation.action.run();
  assert.deepEqual(calls,[close]);
});
