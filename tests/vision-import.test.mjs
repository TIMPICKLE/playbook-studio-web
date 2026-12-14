import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { setModelConnection } from '../web/model-connection.js';
import { validatePlay, starterWorkspace } from '../web/model.js';
import { openVisionImport } from '../web/vision-import-controller.js';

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
  async function upload() {
    const input = find('input[type=file]');
    Object.defineProperty(input,'files',{value:[new File([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')],'sheet.png',{type:'image/png'})]});
    input.dispatchEvent(new win.Event('change',{bubbles:true}));
    await tick();
  }
  return {find,click,upload,calls,data};
}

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
