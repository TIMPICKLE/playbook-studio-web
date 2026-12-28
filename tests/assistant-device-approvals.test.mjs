import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { editor } from './helpers/coach-film-editor.mjs';
import { starterWorkspace, decodeWorkspace } from '../web/model.js';
import { TRACE_SHARDS } from '../web/data/madden-trace-index.js';
import { prepareEditorActions } from '../web/editor-actions.js';

const help = {kind:'dialog_open',dialog:'help'};
const book = {kind:'export_request',format:'workspace_json'};
const convert = {kind:'dialog_open',dialog:'convert_reference'};
const proceed = '[data-ba="continue"]';
async function until(predicate) {
  const deadline=Date.now()+5000;
  while (!predicate() && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,10));
  assert.ok(predicate(),'assistant did not reach the expected state');
}

// Use the real model protocol, preview validator and browser host. No remote
// provider or browser download is involved.
async function fixture(t,seed=starterWorkspace()) {
  let actions, failure, calls=0;
  const f=await editor(t,{seed,fetchImpl:async(url,options)=>{
    try {
      assert.equal(url,'https://api.openai.com/v1/chat/completions');
      const outputs=JSON.parse(options.body).messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
      assert.ok(actions && outputs.length<=2);
      if (outputs.length===2) assert.equal(outputs[1].error,undefined);
      const [name,args]=!outputs.length ? ['read_editor',{}] : outputs.length===1
        ? ['preview_actions',{actions}] : ['submit_result',{result:{kind:'editor',previewId:outputs[1].previewId}}];
      return Response.json({choices:[{message:{role:'assistant',content:null,
        tool_calls:[{type:'function',id:'device-'+(++calls),function:{name,arguments:JSON.stringify(args)}}]}}]});
    } catch (error) { failure=error; throw error; }
  }});
  const downloads=[];
  t.mock.method(f.win.HTMLAnchorElement.prototype,'click',function(){downloads.push(this.download);});
  t.mock.method(URL,'createObjectURL',()=> 'blob:test-export');
  t.mock.method(URL,'revokeObjectURL',()=>{});
  f.click('[data-ba="open"]'); f.click('[data-ba="settings"]');
  f.node('[data-ba-key]').value='mock-only'; f.click('[data-ba="done"]');
  const send=async(text,requested)=>{
    actions=requested; calls=0;
    const prompt=f.node('[data-ba-prompt]');
    prompt.value=text; f.emit(prompt,'input'); f.click('[data-ba="send"]');
    await until(()=>failure || (!prompt.readOnly && prompt.value===''));
    if (failure) throw failure;
    assert.equal(calls,actions ? 3 : 0);
  };
  return {...f,send,downloads,saved:()=>decodeWorkspace(f.raw())};
}

test('a help click cannot export the playbook, and the following click names its exact scope',async t=>{
  const f=await fixture(t);
  await f.send('打开使用帮助。',[help,book]);
  assert.match(f.node(proceed).textContent,/帮助/);
  f.click(proceed);
  await until(()=>f.q(proceed)?.textContent.includes('完整战术本'));
  assert.equal(f.downloads.length,0);
  assert.match(f.node('.ba-output').textContent,/球员名单/);
  f.click('.modal [data-action="close-modal"]');
  f.click(proceed);
  await until(()=>!f.q(proceed));
  assert.equal(f.downloads.length,1);
  assert.match(f.downloads[0],/-playbook\.json$/);
});

test('an editable copy requires its own confirmation even after opening help',async t=>{
  const seed=starterWorkspace();
  const catalog=JSON.parse(readFileSync(new URL('../web/data/huddle-catalog.json',import.meta.url)));
  const entry=catalog.plays.find(item=>TRACE_SHARDS[item.id]);
  seed.plays[0]={...seed.plays[0],title:'Synthetic source',players:[],routes:[],zones:[],annotations:[],
    ball:{holderId:'',receiverId:'',passAt:2,arriveAt:3},
    reference:{provider:'huddle.gg',catalogId:entry.id,team:entry.team,game:entry.game,sourceUrl:entry.sourceUrl,image:entry.image}};
  const f=await fixture(t,seed);
  const before=f.saved();
  await f.send('打开帮助。',[help,convert]);
  assert.match(f.node(proceed).textContent,/帮助/);
  f.click(proceed);
  await until(()=>f.q(proceed)?.textContent.includes('创建可编辑副本'));
  assert.deepEqual(f.saved(),before);
  assert.match(f.node('.ba-output').textContent,/Synthetic source/);
  f.click('.modal [data-action="close-modal"]');
  f.click(proceed);
  await until(()=>f.saved().plays.length===before.plays.length+1);
  assert.deepEqual(f.saved().plays[0],before.plays[0]);
  assert.throws(()=>prepareEditorActions({data:seed,selectedId:seed.plays[0].id},[convert,book]),/最后一步/);
});

test('changing the selected play data or print filter expires its deferred operation',async t=>{
  const f=await fixture(t);
  await f.send('准备导出。',[book]);
  f.change('[data-prop="title"]','Changed after confirmation was prepared');
  f.click(proceed);
  await f.waitFor('.ba-status.ba-error');
  assert.equal(f.downloads.length,0);
  await f.send('准备打印。',[{kind:'print_request',scope:'filtered',layout:'wristband'}]);
  assert.match(f.node(proceed).textContent,/筛选结果.*腕带/);
  const search=f.node('#search');search.value='Flood';f.emit(search,'input');
  f.click(proceed);
  await f.waitFor('.ba-status.ba-error');
  assert.equal(f.q('#print-scope'),null);
});

test('filtering, selecting, changing view and exporting preserve an immediately applicable staged diagram',async t=>{
  const f=await fixture(t);
  const before=f.saved(), selected=before.plays[0];
  await f.send('添加 3-4 防守');
  await f.send('看看战术本里有没有 Flood。',[
    {kind:'filter_set',query:'Flood'},
    {kind:'selection_set',objectType:'player',id:selected.players[0].id},
    {kind:'view_set',grid:false},
  ]);
  assert.equal(f.node('#search').value,'Flood');
  assert.ok(f.q('.assistant-preview'));
  assert.doesNotMatch(f.node('.ba-output').textContent,/重新预览/);
  await f.send('导出原图。',[{kind:'export_request',format:'svg'}]);
  assert.match(f.node('.ba-output').textContent,/使用原图/);
  f.click(proceed);
  await until(()=>f.downloads.length===1 && !f.q(proceed));
  assert.ok(f.q('.assistant-preview'));
  assert.deepEqual(f.saved(),before);
  f.click('[data-ba="apply"]');
  await until(()=>f.saved().plays[0].players.filter(p=>p.side==='defense').length===11);
});
