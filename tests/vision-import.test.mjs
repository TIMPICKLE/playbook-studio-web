import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { setModelConnection } from '../web/model-connection.js';
import { validatePlay, starterWorkspace } from '../web/model.js';
import { openVisionImport } from '../web/vision-import-controller.js';
import { createBoardAssistant } from '../web/board-assistant.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
function setup(t, overrides = {}) {
  const win = new Window({ settings: { disableCSSFileLoading: true } });
  globalThis.document = win.document;
  globalThis.window = win;
  t.after(() => { win.close(); delete globalThis.window; delete globalThis.document; });
  setModelConnection({provider:'openai', model:'gpt-4o', apiKey:'secret-test-key'});
  const data = starterWorkspace();
  const calls = [];
  openVisionImport({ getData:()=>data, canEdit:()=>true, workspaceId:()=> 'abc',
    request:async () => ({id:'abc', revision:8}), commit:async (...args)=>calls.push(args), ...overrides });
  const find = selector => document.querySelector(selector);
  const click = action => find(`[data-vi="${action}"]`).click();
  async function upload(count = 1) {
    const input = find('input[type=file]');
    Object.defineProperty(input,'files',{value:Array.from({length:count},(_,i)=>new File([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')],'sheet'+i+'.png',{type:'image/png'}))});
    input.dispatchEvent(new win.Event('change',{bubbles:true}));
    await tick();
  }
  return {find,click,upload,calls,data};
}

test('editing the model and returning preserves pages, game format and instructions without sending', async t => {
  let assistant;
  const {find,click,upload,calls}=setup(t,{openSettings:options=>assistant.openSettings(options)});
  const send=t.mock.method(globalThis,'fetch',async()=>{ throw Error('Unexpected upload'); });
  setModelConnection({provider:'deepseek',model:'model',apiKey:'',protocol:'anthropic'});
  assistant=createBoardAssistant({host:document.body,getContext:()=>({scope:'a'})});
  const dialog=find('dialog.vision-import');
  await upload(2);
  find('.vi-fields select').value='5';
  find('.vi-fields input').value='Defense only';
  assert.equal(find('[data-vi=analyze]').disabled,true);
  click('settings'); await tick();
  assert.equal(dialog.open,false);
  assert.equal(find('[data-ba-protocol]').value,'anthropic','restore this provider’s saved protocol');
  const provider=find('[data-ba-provider]');
  provider.value='openai';
  provider.dispatchEvent(new window.Event('change',{bubbles:true}));
  find('[data-ba-key]').value='synthetic-key';
  find('[data-ba=done]').click(); await tick();
  assert.ok(dialog.open);
  assert.deepEqual([...dialog.querySelectorAll('.vi-pages span')].map(node=>node.textContent),['sheet0.png','sheet1.png']);
  assert.equal(find('.vi-fields select').value,'5');
  assert.equal(find('.vi-fields input').value,'Defense only');
  assert.equal(find('[data-vi=analyze]').disabled,false);
  assert.equal(document.activeElement,find('[data-vi=analyze]'));
  assert.equal(find('.ba-panel').hidden,true);
  assert.equal(calls.length+send.mock.callCount(),0);
  click('settings'); find('[data-ba=close]').click(); await tick();
  assert.ok(dialog.open);
  assert.equal(dialog.querySelectorAll('.vi-pages img').length,2);
  click('close');assert.equal(find('dialog'),null);
  assistant.destroy();
});

test('losing editor access while configuring a model drops the suspended upload', async t => {
  let assistant;
  const {click,upload,find}=setup(t,{openSettings:options=>assistant.openSettings(options)});
  assistant=createBoardAssistant({host:document.body,getContext:()=>({scope:'a'})});
  await upload(); click('settings');
  assert.ok(find('dialog.vision-import'));
  assistant.close({clear:true}); await tick();
  assert.equal(find('dialog.vision-import'),null);
  assistant.destroy();
});

test('an app request window uses the given delay and never a provider quota hint', async t=>{
  const {find,click,upload}=setup(t);
  const transport=t.mock.method(globalThis,'fetch',async()=>Response.json({
    code:'ai_rate_limit',retryAfter:21,error:'private details'
  },{status:429}));
  await upload();click('analyze');await tick();
  const text=find('dialog.vision-import [role=alert]').textContent;
  assert.match(text,/21 (秒|seconds)/);
  assert.doesNotMatch(text,/private|余额|密钥|quota/i);
  assert.equal(transport.mock.callCount(),1);
});

test('a rate limit keeps the source for retry without suggesting a key change or showing server details', async t=>{
  const {find,click,upload}=setup(t);
  const transport=t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({
    type:'error',status:429,error:'private provider debug output'
  })+'\n'));
  await upload();click('analyze');await tick();
  const text=find('dialog.vision-import [role=alert]').textContent;
  assert.match(text,/频繁|rate|too many/i);
  assert.doesNotMatch(text,/private provider|API|密钥/i);
  assert.equal(find('.vi-pages span').textContent,'sheet0.png');
  assert.equal(transport.mock.callCount(),1);
});

test('streams a cloud review, excludes invalid plays and requires explicit uncertain selection', async t => {
  let revision=7;
  const {find,click,upload,calls,data} = setup(t,{request:async()=>({id:'abc',revision:++revision})});
  const sent=[];
  const diagrams = [0,1,2].map(index=>({id:`p0-d${index}`,pageIndex:0,diagramIndex:index,bbox:[0,0,1,1]}));
  const items = diagrams.map(({id},index)=>({id,index,pageIndex:0,confidence:index?'medium':'high',warnings:[],
    play:index===2?{}:{...data.plays[0],title:`Test ${index}`}}));
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    const body = JSON.parse(options.body);
    sent.push(body.revision);
    const result = body.stage==='scout'?{diagrams}:{items,errors:[]};
    return new Response(JSON.stringify({type:'result',result})+'\n');
  });
  await upload(); click('analyze'); await tick();
  assert.ok(find('figure img') && find('figure svg'));
  click('analyze'); await tick();
  assert.deepEqual(sent,[8,8,9,9]);
  assert.deepEqual([...document.querySelectorAll('[data-choice]')].map(el=>el.checked),[true,false]);
  assert.ok(!document.body.innerHTML.includes('secret-test-key'));
  find('[data-choice="0"]').click(); find('[data-choice="1"]').click();
  click('commit'); await tick();
  assert.deepEqual(calls,[[[validatePlay(items[1].play)],'abc']]);
  assert.equal(find('dialog'),null);
});

test('failed commit preserves review and leaves source controls usable', async t => {
  const {find,click,upload,data}=setup(t,{commit:async()=>{ throw Error('Capacity'); }});
  t.mock.method(globalThis,'fetch',async (_,opts)=>{
    const diagram={id:'p0-d0',pageIndex:0,index:0,bbox:[0,0,1,1]};
    const result=JSON.parse(opts.body).stage==='scout'?{diagrams:[diagram]}:
      {items:[{...diagram,play:data.plays[0],confidence:'high',warnings:['Check alignment']}],errors:[]};
    return new Response(JSON.stringify({type:'result',result})+'\n');
  });
  await upload(); click('analyze'); await tick();
  assert.equal(find('[data-choice]').checked,false);
  find('[data-choice]').click(); click('commit'); await tick();
  assert.equal(find('[role=alert]').textContent,'Capacity');
  click('back');
  assert.equal(find('input[type=file]').disabled,false);
  click('close');
});

test('cancel aborts workspace refresh; retry checks workspace identity before sending pages', async t => {
  let signal, id='abc';
  const {upload,click,find} = setup(t,{workspaceId:()=>id,request:(_,opts)=>{
    signal=opts.signal;
    return new Promise(resolve=>signal.addEventListener('abort',()=>resolve({id:'abc',revision:1})));
  }});
  const send = t.mock.method(globalThis,'fetch',async ()=>{ throw Error('Unexpected upload'); });
  await upload(); click('analyze'); click('cancel');
  assert.equal(signal.aborted,true);
  id='other'; click('analyze'); await tick();
  assert.ok(find('[role=alert]').textContent);
  assert.equal(send.mock.callCount(),0);
  click('close'); assert.equal(find('dialog'),null);
});
