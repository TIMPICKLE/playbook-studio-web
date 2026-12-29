import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createBoardAssistant } from '../web/board-assistant.js';
import { planBoardRequest, recognizeBoardRequest } from '../web/assistant-decision.js';
import { makePlay } from '../web/model.js';

const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture(onRequest, onAdd = () => true, Speech, handlers = {}) {
  const win = new Window({url:'https://playbook.test/local.html'});
  const host = win.document.createElement('div');
  win.document.body.append(host);
  if (Speech) win.SpeechRecognition = Speech;
  const context = {scope:'book/a',title:'Mesh',readOnly:false};
  const assistant = createBoardAssistant({host, getContext:() => context, onRequest, onAdd, ...handlers});
  const q = selector => win.document.querySelector(selector);
  const click = action => q('[data-ba="' + action + '"]').click();
  const type = (selector, value) => {
    q(selector).value = value;
    q(selector).dispatchEvent(new win.Event('input', {bubbles:true}));
  };
  click('open'); click('settings'); type('[data-ba-key]','test-opaque-value'); click('done');
  return {win, assistant, host, context, q, click, type};
}

test('local choices are reachable without credentials and hand keyboard focus to the decision then the preview', async t => {
  const play = makePlay({count:11});
  const context = {play,locale:'zh-CN'};
  const recognizeLocal = text => recognizeBoardRequest(text,context);
  const requests = [];
  const f = fixture(request => {
    requests.push(request);
    const plan = planBoardRequest(recognizeLocal(request.prompt),context);
    if (plan.kind !== 'edit') return plan;
    return {kind:'preview',stackable:true,summary:'3–4',operations:plan.operations,discard(){}};
  },undefined,undefined,{recognizeLocal});
  t.after(()=>f.assistant.destroy());
  f.context.play = play;
  f.click('settings'); f.type('[data-ba-key]',''); f.click('done');
  f.assistant.refresh();
  assert.equal(f.q('[data-ba-ready]').dataset.state,'local');
  assert.match(f.q('[data-ba-ready-text]').textContent,/无需密钥|No key/);
  f.context.readOnly = true; f.assistant.refresh();
  assert.equal(f.q('[data-ba-ready]').dataset.state,'setup');
  f.context.readOnly = false; f.assistant.refresh();

  const prompt = f.q('[data-ba-prompt]'), doc = f.win.document;
  f.type('[data-ba-prompt]','添加防守阵型');
  prompt.focus();
  prompt.dispatchEvent(new f.win.CompositionEvent('compositionstart',{bubbles:true}));
  for (const extra of [{},{isComposing:true},{keyCode:229}]) {
    prompt.dispatchEvent(new f.win.KeyboardEvent('keydown',{key:'Enter',bubbles:true,...extra}));
  }
  assert.equal(f.q('[data-ba="send"]').disabled,true);
  assert.equal(requests.length,0);
  prompt.dispatchEvent(new f.win.CompositionEvent('compositionend',{bubbles:true}));
  assert.equal(f.q('[data-ba="send"]').disabled,false);
  f.click('send'); await flush();
  const buttons = () => [...doc.querySelectorAll('[data-ba="local-suggestion"]')];
  assert.equal(buttons().length,4);
  assert.match(buttons()[0].closest('[role="group"]').getAttribute('aria-label'),/防守/);
  assert.equal(doc.activeElement,buttons()[0]);
  assert.doesNotMatch(f.q('.ba-run-state').textContent,/已保留|preserved/);

  const choice = buttons().find(b=>b.textContent==='3–4');
  f.type('[data-ba-prompt]','稍后检查接球点');
  choice.focus(); choice.click(); await flush();
  assert.equal(prompt.value,'稍后检查接球点');
  assert.equal(doc.activeElement,f.q('.ba-staged-title'));
  assert.equal(f.q('[data-ba="apply"]').disabled,false);
  assert.ok(requests.every(request=>request.localCommand && !('apiKey' in request)));
  f.assistant.compose('添加防守阵型',{send:true}); await flush();
  assert.match(f.q('.ba-run-state').textContent,/已保留|preserved/);
  assert.equal(doc.activeElement,buttons()[0]);
  f.context.readOnly = true; f.assistant.refresh();
  assert.equal(buttons().length,0);
  assert.equal(f.q('[data-ba="apply"]').disabled,true);
});

test('stale or unavailable local choices never dispatch a different saved formation', async t => {
  const play = makePlay({count:11});
  const template = {...makePlay({count:11,book:'defense'}),id:'original',name:'Scout left'};
  const context = {play,locale:'zh-CN',formations:[template]};
  const recognizeLocal = text => recognizeBoardRequest(text,context);
  let calls = 0;
  const f = fixture(({prompt})=>{
    calls++;
    return planBoardRequest(recognizeLocal(prompt),context);
  },undefined,undefined,{recognizeLocal});
  t.after(()=>f.assistant.destroy());
  f.context.play = play;
  f.assistant.compose('添加防守阵型',{send:true});
  await flush();
  const suggested = () => [...f.win.document.querySelectorAll('[data-ba="local-suggestion"]')].find(b=>b.textContent===template.name);
  assert.ok(suggested());
  const holder = f.win.document.createElement('section');
  f.win.document.body.append(holder);
  const leave = f.assistant.presentIn(holder,{guide:'Film',onOpenChange(){}});
  assert.equal(suggested(),undefined);
  leave();
  assert.ok(suggested());
  context.formations = [{...template,id:'same-name-another-template'}];
  suggested().click();
  await flush();
  assert.equal(calls,1);
  assert.match(f.q('.ba-status').textContent,/选项已变化|choice changed/);
  assert.equal(f.q('[data-ba="apply"]'),null);
});

test('a reply does not pull focus away from another task while awaiting a local choice', async t => {
  let respond;
  const f = fixture(()=>new Promise(resolve=>{respond=resolve;}),undefined,undefined,{
    recognizeLocal:()=>({kind:'chooseDefense'}),
  });
  t.after(()=>f.assistant.destroy());
  f.context.play = makePlay({count:11});
  f.assistant.compose('添加防守阵型',{send:true});
  const other = f.win.document.createElement('button');
  f.win.document.body.append(other);
  other.focus();
  respond({kind:'clarify',message:'Choose',choices:[{label:'3–4',instruction:'添加防守阵型 3–4'}]});
  await flush();
  assert.equal(f.win.document.activeElement,other);
});

test('a local request limit keeps the instruction available without pointing to model settings', async t => {
  const f=fixture(async()=>{throw Object.assign(new Error('Try again in 21 seconds.'),{code:'ai_rate_limit'});});
  t.after(()=>f.assistant.destroy());
  f.assistant.compose('Tighten X',{send:true}); await flush();
  assert.match(f.q('.ba-recovery').textContent,/Tighten X.*21 seconds/);
  assert.ok(f.q('.ba-recovery [data-ba=retry]'));
  assert.equal(f.q('.ba-recovery [data-ba=settings]'),null);
});

test('a preview has one persistent action area and receipts cover only the committed turns', async t => {
  let turn = 0, resolveApply, discarded = 0;
  const turns = [{summary:'X · 移动站位 · x 11.73 码 · y 0 码\nZ · 移动站位 · x -11.73 码 · y 0 码'},{summary:'H · Post'}];
  const f = fixture(({onEvent,onTool}) => {
    onTool('constructor',{});
    onEvent({type:'tool',name:'read_board',args:{secret:'internal'},summary:'{"id":"do-not-display","players":['});
    onEvent({type:'tool',name:'preview_edit',args:{operations:[{},{}]},summary:'{"effects":[{"playerIds":["do-not-display"]}]}'});
    if (++turn>1) return {kind:'answer',message:'## Read\n- **H** first\n- Then X'};
    return {kind:'preview',stackable:true,turns,changes:turns.map(t=>t.summary),message:turns[1].summary,
      discard(){discarded++;}, selectTurns(){throw Error('Unexpected update');},
      apply:()=>new Promise(done=>{resolveApply=done;})};
  });
  t.after(()=>f.assistant.destroy());
  f.win.happyDOM.setWindowSize({width:390,height:844});
  f.assistant.compose('Tighten X and Z, H post',{send:true}); await flush();
  assert.equal(f.q('.ba-panel').classList.contains('ba-collapsed'),false);
  assert.equal(f.q('.ba-history').open,false);
  assert.doesNotMatch(f.q('.ba-panel').textContent,/do-not-display|internal|playerIds|read_board/);
  assert.equal(f.q('.ba-output').textContent.match(/H · Post/g).length,1,'the latest change is shown once');
  assert.equal(f.q('.ba-content [data-ba=apply]'),null);
  assert.equal(f.q('.ba-footer [data-ba=apply]'),f.q('[data-ba=apply]'));
  assert.equal(f.win.document.querySelectorAll('[data-ba=apply]').length,1);
  assert.equal(f.q('[data-ba=apply]').disabled,false);
  f.assistant.compose('Who is first?',{send:true}); await flush();
  assert.equal(f.q('.ba-answer li strong').textContent,'H');
  f.q('.ba-trace').open=true;
  f.click('jump-preview');
  assert.equal(f.win.document.activeElement,f.q('.ba-staged-title'));
  f.click('settings'); assert.equal(f.q('[data-ba=apply]'),null); f.click('done');
  f.click('apply'); await flush();
  assert.equal(f.q('[data-ba=apply]').disabled,true);
  assert.equal(f.q('[data-ba=discard]').disabled,true);
  assert.ok(f.q('[data-ba-group]').disabled);
  f.click('discard');
  assert.equal(discarded,0);
  resolveApply({kind:'edit',message:turns[1].summary,turns,undo:()=>true}); await flush();
  assert.equal(f.q('[data-ba=apply]'),null);
  assert.ok(f.q('.ba-footer [data-ba=undo]'));
  assert.match(f.q('.ba-actions').textContent,/已应用.*2 轮/);
  assert.match(f.q('.ba-output').textContent,/X .*向右[\s\S]*Z .*向左[\s\S]*H · Post/);
  assert.equal(f.q('.ba-trace').open,false);
  f.click('undo'); assert.equal(f.q('[data-ba=undo]'),null);
});

test('a retry uses its original instruction without consuming a newer draft or duplicating Apply', async t => {
  const requests=[];
  let count=0;
  const f=fixture(({prompt})=>{
    requests.push(prompt);
    if(requests.length===1)throw Error('Try again {"data":"raw-value"}');
    return {kind:'preview',message:'X deeper',apply(){
      if(!count++)throw Error('Temporary error');
      return {kind:'edit',message:'Applied',undo:()=>true};
    }};
  });
  t.after(()=>f.assistant.destroy());
  f.assistant.compose('original',{send:true}); await flush();
  assert.doesNotMatch(f.q('.ba-panel').textContent,/raw-value/);
  f.type('[data-ba-prompt]','my next edit');
  assert.equal(f.q('.ba-recovery blockquote').textContent,'original');
  assert.doesNotMatch(f.q('.ba-recovery').textContent,/my next edit/);
  f.click('retry'); await flush();
  assert.deepEqual(requests,['original','original']);
  assert.equal(f.q('[data-ba-prompt]').value,'my next edit');
  f.click('apply'); await flush();
  assert.match(f.q('.ba-recovery').textContent,/Temporary error/);
  assert.equal(f.q('[data-ba=retry]'),null);
  assert.match(f.q('[data-ba=apply]').textContent,/重试/);
  f.click('apply'); await flush();
  assert.equal(count,2);
  assert.equal(f.q('.ba-recovery'),null);
  assert.equal(f.q('[data-ba=retry]'),null);
  assert.equal(f.q('[data-ba-prompt]').value,'my next edit');
});

test('a delayed response keeps a reader on the same step even with native scroll anchoring',async t=>{
  let finish;
  const f=fixture(({onEvent})=>{
    onEvent({type:'tool',name:'read_board',summary:'{}'});
    return new Promise(done=>{finish=done;});
  });
  t.after(()=>f.assistant.destroy());
  f.assistant.compose('Review X',{send:true});await flush();
  const body=f.q('.ba-content'), trace=f.q('.ba-trace');
  trace.open=true;
  Object.defineProperty(body,'scrollHeight',{value:1620});
  Object.defineProperty(body,'clientHeight',{value:460});
  body.scrollTop=420;
  let anchored=false;
  trace.getBoundingClientRect=()=>{
    const added=f.q('.ba-answer') ? 312 : 0;
    // Chromium may already compensate for content inserted above the reader.
    if (added && !anchored) { body.scrollTop+=added; anchored=true; }
    return {top:400+added-body.scrollTop,bottom:1220+added-body.scrollTop};
  };
  body.dispatchEvent(new f.win.Event('scroll'));
  finish({kind:'answer',message:'Read X first'});await flush();
  assert.equal(trace.getBoundingClientRect().top,-20);
  assert.equal(f.q('[data-ba=jump-reply]').hidden,false);
  f.click('jump-reply');
  assert.equal(f.q('[data-ba=jump-reply]').hidden,true);
  assert.ok(f.win.document.activeElement===f.q('.ba-output'));
});

test('the starting point comes before secondary tools and a short reply keeps those tools tucked away', async t=>{
  const f=fixture(()=>({kind:'answer',message:'Read H first'}));
  t.after(()=>f.assistant.destroy());
  f.context.play={title:'Mesh',players:[],routes:[]};
  f.assistant.refresh();
  const q=f.q;
  assert.equal(q('.ba-content > :not([hidden])')?.className,'ba-welcome');
  assert.equal(q('.ba-shortcuts').open,true);
  f.assistant.compose('Read order?',{send:true});await flush();
  assert.equal(q('.ba-shortcuts').open,false);
  assert.ok(q('.ba-shortcuts summary').textContent);
  assert.equal(q('.ba-shortcuts').hidden,false);
  q('.ba-shortcuts').open=true;
  f.assistant.refresh();
  assert.equal(q('.ba-shortcuts').open,true,'a live edit should not collapse an expanded list');
});

test('choosing a player keeps a follow-up the coach already typed',async t=>{
  const selected=[], requests=[];
  const f=fixture(({prompt,previous})=>{
    requests.push({prompt,previous});
    return {kind:'clarify',message:'Which WR?',candidates:[{id:'x',label:'X'},{id:'z',label:'Z'}]};
  },undefined,undefined,{onSelectTarget:id=>selected.push(id)});
  t.after(()=>f.assistant.destroy());
  f.assistant.compose('Move WR',{send:true});await flush();
  const draft='内切后再向前跑 4 码';
  f.type('[data-ba-prompt]',draft);
  f.click('choose-target');
  assert.deepEqual(selected,['x']);
  assert.equal(f.q('[data-ba-prompt]').value,draft);
  assert.equal(f.win.document.activeElement,f.q('[data-ba-prompt]'));
  f.click('send');await flush();
  assert.equal(requests.at(-1).prompt,draft);
  assert.deepEqual(requests.at(-1).previous.at(-1).playerIds,['x']);
});

test('redaction survives changing credentials, target selection and the next request',async t=>{
  const requests=[];
  const f=fixture(({previous})=>{
    requests.push(previous);
    return {kind:'clarify',message:'Which LB? test-opaque-value',candidates:[{label:'LB {"privateField":"private-value"}',id:'first'}]};
  });
  t.after(()=>f.assistant.destroy());
  f.assistant.compose('Move LB',{send:true});await flush();
  f.click('choose-target');
  f.click('settings');f.type('[data-ba-key]','other-value');f.click('done');
  assert.doesNotMatch(f.q('.ba-panel').textContent,/test-opaque-value|private-value/);
  f.click('send');await flush();
  assert.doesNotMatch(JSON.stringify(requests.at(-1)),/test-opaque-value|private-value/);
  assert.deepEqual(requests.at(-1).at(-1).playerIds,['first']);
});

test('board search presents inert catalog cards and imports only the chosen item', async () => {
  const added = [], requests = [];
  const f = fixture(request => {
    requests.push(request);
    return {kind:'search',items:[
      {id:'a',title:'Flood',reason:'Stretch the sideline.',team:'Eagles',editable:true},
      {id:'b',title:'<em>Smash</em>',reason:'<img src=x onerror=bad()>',editable:false}
    ]};
  }, id => { added.push(id); return true; });
  f.click('search'); f.click('send'); await flush();
  assert.equal(requests[0].mode, 'search'); assert.equal(requests[0].model,'gpt-6.1-terra');
  assert.equal(f.q('.ba-card em'), null); assert.equal(f.q('.ba-card img'), null);
  assert.deepEqual(added, []);
  f.q('.ba-card:nth-of-type(2) [data-ba=add]').click(); await flush();
  assert.deepEqual(added,['b']); assert.ok(f.q('.ba-card:nth-of-type(2) [data-ba=add]').disabled);
  const key = f.q('[data-ba-key]');
  f.assistant.destroy(); assert.equal(key.value,'');
  assert.equal(f.win.localStorage.length,0); await f.win.happyDOM.abort();
});

test('a clarification retains its original command and the applied edit has one undo', async () => {
  const requests = []; let undone = 0;
  const f = fixture(request => {
    requests.push(request);
    return requests.length === 1 ? {kind:'clarify',message:'Which LB?'} : {kind:'edit',message:'C → DT → Sam',undo:() => { undone++; return true; }};
  });
  f.type('[data-ba-prompt]','Block DT then LB'); f.click('send'); await flush();
  assert.match(f.q('.ba-output').textContent,/Which LB/);
  f.type('[data-ba-prompt]','Sam'); f.click('send'); await flush();
  assert.equal(requests[1].prompt,'Sam');
  assert.equal(requests[1].previous[0].instruction,'Block DT then LB');
  assert.equal(requests[1].previous[0].message,'Which LB?');
  f.click('undo');
  assert.equal(undone, 1); assert.equal(f.q('[data-ba=undo]'),null);
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('cancel, play switch and editor exit discard late responses', async () => {
  const calls = [];
  const f = fixture(request => new Promise(resolve => calls.push({request,resolve})));
  f.click('edit'); f.click('send'); f.click('send');
  assert.ok(calls[0].request.signal.aborted);
  f.click('send');
  f.context.scope = 'book/next'; f.assistant.refresh();
  assert.ok(calls[1].request.signal.aborted);
  for (const call of calls) call.resolve({kind:'edit',message:'old play'});
  await flush(); assert.doesNotMatch(f.q('.ba-output').textContent,/old play/);
  f.click('edit'); f.click('send');
  f.assistant.close({clear:true}); assert.ok(calls[2].request.signal.aborted);
  assert.equal(f.q('[data-ba-key]').value,'');
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('dictation produces editable text, without sending until the coach submits', async () => {
  let sent = 0;
  class Speech {
    constructor() { Speech.current = this; }
    start() {}
    abort() {}
  }
  const f = fixture(() => { sent++; return {kind:'edit',message:'Done'}; }, undefined, Speech);
  f.click('mic'); assert.equal(Speech.current.lang,'zh-CN');
  Speech.current.onresult({results:[[{transcript:'C 先阻挡 DT'}]]}); Speech.current.onend();
  assert.equal(f.q('[data-ba-prompt]').value,'C 先阻挡 DT'); assert.equal(sent,0);
  f.click('mic'); Speech.current.onerror({error:'not-allowed'}); Speech.current.onend();
  assert.match(f.q('.ba-status').textContent,/麦克风/);
  f.click('send'); await flush(); assert.equal(sent,1);
  f.assistant.destroy(); await f.win.happyDOM.abort();
});


test('mode persists across typing and edit proposals require an explicit apply', async () => {
  let applied = 0, discarded = 0; const requests = [];
  const f = fixture(request => {
    requests.push(request); request.onTool('resolve_player', {role:'C'}); request.onTool('resolve_player', {name:'Avery'}); request.onTool('build_preview');
    return {kind:'preview',message:'Route preview',changes:['X dig 12'],operations:[{kind:'route',playerId:'x'}],
      apply:() => {applied++; return {kind:'edit',message:'Applied',operations:[{kind:'route',playerId:'x'}],routeIds:['r1','r2'],zoneIds:['z1','z2']};},
      discard:() => {discarded++;}};
  });
  f.click('edit'); f.type('[data-ba-prompt]', 'X dig 12'); f.click('send');
  assert.match(f.q('.ba-status').textContent,/生成改图预览/);
  assert.doesNotMatch(f.q('.ba-status').textContent,/定位 C|Avery/,'only the current step occupies the composer'); await flush();
  assert.equal(requests[0].mode,'edit'); assert.equal(applied,0); assert.match(f.q('.ba-output').textContent,/X dig 12/);
  f.click('apply'); await flush(); assert.equal(applied,1);
  f.type('[data-ba-prompt]', 'two yards deeper'); f.click('send'); await flush();
  assert.deepEqual(requests[1].previous[0].routeIds,['r1','r2']);
  assert.deepEqual(requests[1].previous[0].zoneIds,['z1','z2']);
  f.click('discard'); assert.equal(discarded,1);
  f.click('clear-mode'); f.type('[data-ba-prompt]','find'); f.click('send'); await flush(); assert.equal(requests[2].mode,'auto');
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('collapsing a pending preview preserves it until an explicit discard', async () => {
  let applied = 0, discarded = 0;
  const f = fixture(() => ({kind:'preview', message:'Route', changes:['X dig 12'],
    apply:() => { applied++; }, discard:() => { discarded++; }}));
  f.type('[data-ba-prompt]', 'X dig 12'); f.click('send'); await flush();
  f.click('close');
  assert.equal(discarded, 0); assert.equal(applied, 0);
  f.click('open'); assert.ok(f.q('[data-ba=apply]'));
  f.click('discard'); assert.equal(discarded,1); assert.equal(f.q('[data-ba=apply]'),null);
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('answer highlights board IDs and handoff acts only after the coach clicks', async () => {
  let calls = 0, highlighted, handed;
  const f = fixture(() => ++calls === 1 ? {kind:'answer',message:'Read X',highlights:['x']} :
    {kind:'handoff',message:'Analyze both plays',playId:'play-1'}, undefined, undefined,
  {onHighlight: ids => {highlighted = ids;}, onHandoff: result => {handed = result;}});
  f.type('[data-ba-prompt]', 'who is the first read'); f.click('send'); await flush();
  assert.deepEqual(highlighted, ['x']); assert.equal(handed, undefined);
  f.type('[data-ba-prompt]', 'analyze matchup'); f.click('send'); await flush();
  assert.equal(handed, undefined); f.click('handoff'); assert.equal(handed.playId, 'play-1');
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('touch field view follows route-only answers and expires with the diagram', async () => {
  const play = makePlay({count:11});
  play.routes = [{id:'route-1',playerId:play.players[0].id,kind:'route',points:[{x:42,y:42},{x:42,y:27}]}];
  let highlights = ['route-1'], painted;
  const f = fixture(()=>({kind:'answer',message:'**Straight** to the end zone',highlights}),undefined,undefined,
    {onHighlight:ids=>{painted=ids;}});
  f.context.play = play;
  f.win.happyDOM.setWindowSize({width:390,height:844});
  f.assistant.refresh();
  const ask = async () => {f.type('[data-ba-prompt]','Read the route');f.click('send');await flush();};
  await ask();
  assert.equal(f.q('[data-ba=view-board]').hidden,false);
  f.click('view-board');
  assert.match(f.q('.ba-field-summary').textContent,/Straight to the end zone/);
  assert.deepEqual(painted,highlights);
  f.win.happyDOM.setWindowSize({width:1280,height:840});
  f.win.dispatchEvent(new f.win.Event('resize'));
  assert.equal(f.q('.ba-panel.ba-collapsed'),null);
  f.win.happyDOM.setWindowSize({width:390,height:844});
  f.win.dispatchEvent(new f.win.Event('resize'));
  play.routes[0].points[1].x = 25;
  f.click('view-board');
  assert.equal(f.q('.ba-panel.ba-collapsed'),null);
  assert.ok(f.q('[data-ba=view-board]').hidden);
  assert.deepEqual(painted,[]);
  highlights=['unknown'];
  await ask();
  assert.ok(f.q('[data-ba=view-board]').hidden);
  highlights=[];
  await ask();
  assert.ok(f.q('[data-ba=view-board]').hidden);
  f.assistant.destroy();await f.win.happyDOM.abort();
});

test('discarded proposals remain structured context for the next instruction', async () => {
  const requests = [], operations = [{kind:'route',playerId:'x',concept:'dig',depthYards:12}];
  const f = fixture(request => {
    requests.push(request);
    return {kind:'preview',message:'X dig 12 yards',operations,routeIds:['r-x'],zoneIds:['z-left'],playerIds:['x'],discard() {}};
  });
  f.type('[data-ba-prompt]', 'X dig 12'); f.click('send'); await flush();
  f.click('discard');
  f.type('[data-ba-prompt]', 'change that to a post'); f.click('send'); await flush();
  assert.deepEqual(requests[1].previous[0], {
    instruction:'X dig 12',kind:'edit',status:'discarded',summary:'X dig 12 yards',
    operations,routeIds:['r-x'],zoneIds:['z-left'],playerIds:['x']
  });
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('a rebase refresh keeps the proposal uncommitted until the coach confirms again', async () => {
  const requests = []; let saved = 0;
  const refreshed = {kind:'preview',message:'Recomputed',operations:[{kind:'route',playerId:'x'}],discard() {},
    apply() {saved++; return {kind:'edit',message:'Applied',routeIds:['r-x']};}};
  const f = fixture(request => {requests.push(request); return {kind:'preview',message:'Initial',discard() {},apply:() => refreshed};});
  f.type('[data-ba-prompt]', 'X dig'); f.click('send'); await flush();
  f.click('apply'); await flush();
  assert.equal(saved,0); assert.match(f.q('.ba-output').textContent,/Recomputed/);
  f.click('apply'); await flush(); assert.equal(saved,1);
  f.type('[data-ba-prompt]', 'deeper'); f.click('send'); await flush();
  assert.equal(requests[1].previous.length,1);
  assert.equal(requests[1].previous[0].status,'applied');
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('the local process log shows only bounded tool evidence and clears with the play scope', async () => {
  const f = fixture(request => {
    request.onEvent({type:'tool',name:'resolve_player',args:{name:'Avery',apiKey:'test-opaque-value',thinking:'private text'},summary:'Found l1'});
    request.onEvent({type:'validation_error',error:'Invalid depth: test-opaque-value'});
    request.onEvent({type:'result',kind:'clarify',summary:'Which LB?'});
    request.onEvent({type:'model_step',reasoning:'hidden reasoning'});
    return {kind:'clarify',message:'Which LB?'};
  });
  f.type('[data-ba-prompt]', 'Find Avery'); f.click('send'); await flush();
  assert.equal(f.q('.ba-trace').hidden,false);
  assert.equal(f.q('.ba-trace-list').children.length,3);
  assert.match(f.q('.ba-trace').textContent,/定位球员[\s\S]*Avery[\s\S]*检查未通过[\s\S]*需要补充信息/);
  assert.doesNotMatch(f.q('.ba-trace').textContent,/resolve_player|Found l1|Invalid depth|test-opaque-value|private text|hidden reasoning|apiKey/);
  assert.equal(f.q('.ba-trace pre'),null);
  f.q('.ba-trace').open = true; f.click('close'); f.click('open');
  assert.equal(f.q('.ba-trace-list').children.length,3);
  f.context.scope = 'book/b'; f.assistant.refresh();
  assert.equal(f.q('.ba-trace').hidden,true); assert.equal(f.q('.ba-trace').open,false);
  assert.equal(f.q('.ba-trace-list').children.length,0);
  assert.equal(f.win.localStorage.length,0); assert.equal(f.win.sessionStorage.length,0);
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('an open assistant is a page-level window; touch docks it and close returns the launcher to its host', async () => {
  const f = fixture(() => ({kind:'search',items:[]}));
  const root = f.q('.board-ai'), panel = f.q('.ba-panel');
  // Desktop: the open panel leaves the clipped pitch but stays freely movable.
  assert.equal(root.parentElement, f.win.document.body);
  assert.equal(root.classList.contains('ba-floating'),true);
  assert.equal(root.classList.contains('ba-docked'),false);
  f.win.happyDOM.setWindowSize({width:390,height:844});
  f.win.dispatchEvent(new f.win.Event('resize'));
  assert.equal(root.classList.contains('ba-docked'),true);
  assert.equal(root.parentElement,f.win.document.body);
  assert.equal(f.q('[data-ba-key]').value,'test-opaque-value');
  const nextHost=f.win.document.createElement('div');f.win.document.body.append(nextHost);
  f.assistant.mount(nextHost);
  assert.equal(root.parentElement,f.win.document.body);
  f.click('close');assert.equal(panel.hidden,true);assert.equal(root.parentElement,nextHost);
  f.click('open');assert.equal(root.parentElement,f.win.document.body);
  // Large iPads still use the viewport composer with a touch pointer.
  f.win.happyDOM.setWindowSize({width:1366,height:1024});
  f.win.matchMedia=query=>({matches:query==='(any-pointer: coarse)'});
  f.win.dispatchEvent(new f.win.Event('resize'));
  assert.equal(root.classList.contains('ba-docked'),true);
  panel.classList.add('ba-collapsed');f.win.dispatchEvent(new f.win.Event('resize'));
  assert.equal(panel.classList.contains('ba-collapsed'),false);
  f.win.matchMedia=()=>({matches:false});f.win.dispatchEvent(new f.win.Event('resize'));
  assert.equal(root.parentElement,f.win.document.body);assert.equal(panel.hidden,false);
  assert.equal(root.classList.contains('ba-docked'),false);
  assert.equal(f.q('[data-ba-key]').value,'test-opaque-value');
  f.assistant.destroy();assert.equal(f.q('.board-ai'),null);await f.win.happyDOM.abort();
});

test('the desktop panel drags across the whole viewport and keeps its place when reopened', async () => {
  const f = fixture(() => ({kind:'search',items:[]}));
  const root = f.q('.board-ai'), panel = f.q('.ba-panel'), grip = f.q('[data-ba-drag]');
  // The layer spans the page, far beyond a 300 x 200 pitch in the corner.
  Object.defineProperties(root,{clientWidth:{value:1440},clientHeight:{value:900}});
  Object.defineProperties(panel,{offsetWidth:{value:365},offsetHeight:{value:300}});
  f.host.getBoundingClientRect = () => ({left:900,top:100,right:1200,bottom:300,width:300,height:200});
  const pointer = (type,x,y) => grip.dispatchEvent(Object.assign(new f.win.Event(type,{bubbles:true}),{button:0,isPrimary:true,pointerId:1,clientX:x,clientY:y}));
  pointer('pointerdown',10,10); pointer('pointermove',60,640); pointer('pointerup',60,640);
  assert.equal(panel.style.left,'50px'); assert.equal(panel.style.top,'596px');
  pointer('pointerdown',60,640); pointer('pointermove',5000,5000); pointer('pointerup',5000,5000);
  assert.equal(panel.style.left,'1071px'); assert.equal(panel.style.top,'596px');
  f.click('close'); assert.equal(root.parentElement,f.host);
  f.click('open'); assert.equal(root.parentElement,f.win.document.body);
  assert.equal(panel.style.left,'1071px'); assert.equal(panel.style.top,'596px');
  // Double-click returns it to the board's corner.
  grip.dispatchEvent(new f.win.Event('dblclick',{bubbles:true}));
  assert.equal(panel.style.left,'825px'); assert.equal(panel.style.top,'110px');
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('follow-up turns build on the staged preview; later answers and errors do not drop it', async () => {
  const requests = []; let applied = 0, discarded = 0, reverted = 0;
  const handle = turns => ({kind:'preview',stackable:true,message:turns.at(-1).summary,changes:turns.map(turn=>turn.summary),turns,
    discard() {discarded++;}, apply() {applied++; return {kind:'edit',message:'Applied',turns};},
    revert: turns.length > 1 ? () => {reverted++; return handle(turns.slice(0,-1));} : undefined});
  const first = {summary:'Add 4-3',operations:[{kind:'defense_formation'}],routeIds:[],zoneIds:[],playerIds:['d1']};
  const second = {summary:'X slant',operations:[{kind:'route',playerId:'x'}],routeIds:['r-x'],zoneIds:[],playerIds:['x']};
  const third = {summary:'X post',operations:[{kind:'route',playerId:'x'}],routeIds:['r-x'],zoneIds:[],playerIds:['x']};
  const replies = [() => handle([first]), () => handle([first,second]), () => ({kind:'answer',message:'X is the first read.'}),
    () => { throw Error('Unknown object'); }, () => handle([first,second,third])];
  const f = fixture(request => { requests.push(request); return replies[requests.length - 1](); });
  const say = async text => { f.type('[data-ba-prompt]',text); f.click('send'); await flush(); };
  await say('add a 4-3'); await say('X slant');
  assert.equal(discarded,0,'sending a follow-up keeps the pending preview');
  assert.deepEqual(requests[1].previous.map(turn=>turn.status),['pending']);
  assert.deepEqual([...f.q('.ba-output ul').children].map(node=>node.textContent),['Add 4-3','X slant']);
  await say('who is first?');
  assert.match(f.q('.ba-output').textContent,/X is the first read[\s\S]*待应用的修改 · 2/);
  assert.ok(f.q('[data-ba=apply]'));
  await say('make it deeper');
  assert.match(f.q('.ba-status').textContent,/Unknown object/); assert.ok(f.q('[data-ba=apply]'));
  await say('X');
  assert.deepEqual(requests[4].previous.map(turn=>[turn.instruction,turn.status]),
    [['add a 4-3','pending'],['X slant','pending'],['who is first?',undefined],['make it deeper','failed']]);
  f.click('revert');
  assert.equal(reverted,1); assert.equal(f.q('.ba-output ul').children.length,2);
  f.click('apply'); await flush();
  assert.equal(applied,1); assert.equal(discarded,0); assert.ok(!f.q('[data-ba=apply]'));
  await say('next');
  const statuses = Object.fromEntries(requests[5]?.previous.map(turn=>[turn.instruction,turn.status]) || []);
  assert.equal(statuses['X slant'],'applied'); assert.equal(statuses['X'],'discarded');
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('a pending playbook transaction is confirmed or dropped before the next instruction', async () => {
  let calls = 0, discarded = 0;
  const f = fixture(() => { calls++; return {kind:'preview',message:'Create play',changes:['New play'],actions:[{kind:'play_create'}],discard() {discarded++;},apply:() => ({kind:'edit',message:'Created'})}; });
  f.type('[data-ba-prompt]','new play'); f.click('send'); await flush();
  f.type('[data-ba-prompt]','rename it'); f.click('send'); await flush();
  assert.equal(calls,1); assert.equal(discarded,0);
  assert.match(f.q('.ba-status').textContent,/先应用或放弃/); assert.equal(f.q('[data-ba-prompt]').value,'rename it');
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('conversations and unsent text return with their play; old drafts need an explicit fresh preview', async () => {
  const requests = []; let discarded = 0;
  const f = fixture(request => {
    requests.push(request);
    return {kind:'preview',stackable:true,message:'X slant',playerIds:['x'],operations:[{kind:'route',playerId:'x'}],discard() { discarded++; }};
  });
  f.type('[data-ba-prompt]','X slant'); f.click('send'); await flush();
  f.type('[data-ba-prompt]','two yards deeper');
  f.context.scope = 'book/b'; f.assistant.refresh();
  assert.equal(discarded,1); assert.equal(f.q('[data-ba=apply]'),null);
  assert.equal(f.q('.ba-history').hidden,true); assert.equal(f.q('[data-ba-prompt]').value,'');
  f.type('[data-ba-prompt]','B unsent text');
  f.context.scope = 'book/a'; f.assistant.refresh();
  assert.equal(f.q('[data-ba-prompt]').value,'two yards deeper');
  assert.match(f.q('.ba-history').textContent,/X slant/);
  assert.equal(f.q('.ba-turn-status').dataset.status,'stale');
  assert.equal(f.q('[data-ba=apply]'),null,'returning never silently reinstates an old write handle');
  f.click('repreview-turn'); await flush();
  assert.equal(requests[1].prompt,'X slant'); assert.equal(requests[1].previous[0].status,'stale');
  assert.ok(f.q('[data-ba=apply]'));
  f.context.scope = 'book/b'; f.assistant.refresh();
  assert.equal(f.q('[data-ba-prompt]').value,'B unsent text');
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('transaction receipts keep applied, undone and redone conversation state aligned across scopes', async () => {
  const requests = [];
  const f = fixture(request => {
    requests.push(request);
    return {kind:'preview',message:'Change X',playerIds:['x'],discard() {},apply() { return {kind:'edit',message:'Applied',transactionId:'tx-x',undo:()=>true}; }};
  });
  f.type('[data-ba-prompt]','change X'); f.click('send'); await flush(); f.click('apply'); await flush();
  assert.equal(f.q('.ba-turn-status').dataset.status,'applied');
  f.context.scope = 'book/b'; f.assistant.refresh();
  assert.equal(f.assistant.notifyTransaction({id:'tx-x',status:'undone'}),true);
  f.context.scope = 'book/a'; f.assistant.refresh();
  assert.equal(f.q('.ba-turn-status').dataset.status,'undone');
  f.assistant.notifyTransaction({id:'tx-x',status:'redone'});
  assert.equal(f.q('.ba-turn-status').dataset.status,'redone');
  f.type('[data-ba-prompt]','deeper'); f.click('send'); await flush();
  assert.equal(requests[1].previous[0].status,'redone');
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('failure recovery retries only the failed request and preserves an existing draft', async () => {
  let calls = 0, discarded = 0; const requests = [];
  const f = fixture(request => {
    requests.push(request); calls++;
    if (calls === 2) throw Error('Provider is temporarily unavailable');
    return {kind:'preview',stackable:true,message:'Draft',turns:[{instruction:'X slant',summary:'Draft',playerIds:['x']}],discard() { discarded++; }};
  });
  f.type('[data-ba-prompt]','X slant'); f.click('send'); await flush();
  f.type('[data-ba-prompt]','make it deeper'); f.click('send'); await flush();
  assert.equal(f.q('.ba-run-state').dataset.state,'failed'); assert.ok(f.q('[data-ba=apply]'));
  f.click('retry'); await flush();
  assert.equal(requests[2].prompt,'make it deeper'); assert.equal(discarded,0);
  assert.match(f.q('.ba-history').textContent,/Provider is temporarily unavailable/);
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('desktop docks beside the field, floating remains available, and touch uses a viewport sheet', async () => {
  const changes = [], selected = [];
  const f = fixture(() => ({kind:'answer',message:'Ready'}),undefined,undefined,{onPanelChange:change=>changes.push(change),onSelectTarget:id=>selected.push(id)});
  const dockHost = f.win.document.createElement('aside'); f.win.document.body.append(dockHost);
  f.context.dockHost = dockHost; f.assistant.refresh(); f.assistant.mount(f.host);
  assert.equal(f.q('.board-ai').parentElement,dockHost); assert.equal(f.q('.board-ai').classList.contains('ba-task-panel'),true);
  f.click('float'); assert.equal(f.q('.board-ai').parentElement,f.win.document.body);
  f.click('float'); assert.equal(f.q('.board-ai').parentElement,dockHost);
  f.win.happyDOM.setWindowSize({width:390,height:844}); f.win.dispatchEvent(new f.win.Event('resize'));
  assert.equal(f.q('.board-ai').classList.contains('ba-docked'),true);
  f.assistant.compose('X runs a post'); assert.equal(f.q('[data-ba-prompt]').value,'X runs a post');
  assert.equal(changes.at(-1).open,true);
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('ambiguous real candidates can be picked and become the next conversation focus', async () => {
  const requests = [], selected = [];
  const f = fixture(request => {
    requests.push(request);
    request.onEvent({type:'tool',name:'resolve_player',summary:JSON.stringify({status:'ambiguous',candidates:[{id:'left-dt',label:'DT',side:'defense'},{id:'right-dt',label:'DT',side:'defense'}]})});
    return {kind:'clarify',message:'Which DT?'};
  },undefined,undefined,{onSelectTarget:id=>selected.push(id)});
  f.type('[data-ba-prompt]','move DT left'); f.click('send'); await flush();
  const choices = f.win.document.querySelectorAll('[data-ba=choose-target]'); assert.equal(choices.length,2);
  choices[1].click(); assert.deepEqual(selected,['right-dt']);
  f.click('send'); await flush();
  assert.deepEqual(requests[1].previous.at(-1).playerIds,['right-dt']);
  f.assistant.destroy(); await f.win.happyDOM.abort();
});

test('same-side candidates use preview positions and assignments, preserving candidate order and identity', async t => {
  const outer = '1af15b45-99d8-418c-9822-38f605c80c07', inner = 'slot', selected = [], highlighted = [];
  const candidates = [inner,outer,inner].map(id=>({id,label:'Z',side:'offense',x:16}));
  const f = fixture(()=>({kind:'clarify',message:'Which Z?',candidates}),undefined,undefined,{
    onSelectTarget:id=>selected.push(id),onHighlight:ids=>highlighted.push(ids),
  });
  t.after(()=>f.assistant.destroy());
  const players = [{id:outer,x:93.75},{id:inner,x:72.25}].map(p=>({...p,label:'Z',side:'offense',y:67}));
  const route = {kind:'route',playerId:outer,points:[{x:93.75,y:67},{x:93.75,y:47}]};
  f.context.play = {players:players.map(p=>({...p,x:100-p.x})),routes:[]};
  f.context.previewPlay = {players,routes:[route,{...route,playerId:inner,optional:true}]};
  f.assistant.compose('Which Z?',{send:true}); await flush();
  const buttons = [...f.win.document.querySelectorAll('[data-ba="choose-target"]')];
  assert.equal(buttons.length,2);
  assert.equal(buttons[0].closest('[role="group"]').getAttribute('aria-label'),'Which Z?');
  assert.match(buttons[0].getAttribute('aria-label'),/无主路线.*场地右侧.*更靠中路|No primary route.*Field right.*Inside/);
  assert.match(buttons[1].getAttribute('aria-label'),/直线.*场地右侧.*更靠边线|Straight.*Field right.*Outside/);
  assert.doesNotMatch(f.q('.ba-candidates').outerHTML,/1af15b45|93\.75|72\.25|playerId/);
  buttons[1].focus();
  assert.deepEqual(highlighted.at(-1),[outer]);
  buttons[1].click();
  assert.deepEqual(selected,[outer]);
});

test('stacked defenders are distinguished by row even without route information', async t => {
  const players = [56,31].map((y,index)=>({id:'d'+index,label:'CB',side:'defense',x:82,y}));
  const f = fixture(()=>({kind:'clarify',message:'Which CB?',candidates:players}));
  t.after(()=>f.assistant.destroy());
  f.context.play = {players,routes:[]};
  f.assistant.compose('Which CB?',{send:true}); await flush();
  const choices = [...f.win.document.querySelectorAll('[data-ba="choose-target"]')];
  assert.match(choices[0].textContent,/从上第 2 排|Row 2 from top/);
  assert.match(choices[1].textContent,/从上第 1 排|Row 1 from top/);
});

test('choosing a subset recomputes a preview before Apply and settles the correct original turns', async () => {
  const turns = ['Add defenders','X slant','Y post'].map((summary,index)=>({instruction:summary,summary,playerIds:['p'+index]}));
  let applied = 0, selected;
  const make = groups => ({kind:'preview',stackable:true,message:'Proposal',turns:groups,changes:groups.map(turn=>turn.summary),discard() {},
    selectTurns(indices) { selected=indices; return make(indices.map(index=>groups[index])); },
    apply() { applied++; return {kind:'edit',message:'Applied',turns:groups,transactionId:'subset'}; }});
  const f = fixture(()=>make(turns));
  f.type('[data-ba-prompt]','three changes');f.click('send');await flush();
  const check=f.q('[data-ba-group="1"]');check.checked=false;check.dispatchEvent(new f.win.Event('change',{bubbles:true}));
  assert.equal(f.q('[data-ba=apply]').disabled,true);assert.equal(applied,0);
  f.click('update-groups');await flush();
  assert.deepEqual(selected,[0,2]);assert.equal(applied,0);
  assert.deepEqual([...f.q('.ba-output ul').children].map(node=>node.textContent),['Add defenders','Y post']);
  assert.equal(f.q('[data-ba=apply]').disabled,false);
  f.click('apply');await flush();
  assert.equal(applied,1);
  const states=[...f.win.document.querySelectorAll('.ba-turn')].map(node=>[node.querySelector('.ba-turn-user').textContent,node.querySelector('.ba-turn-status').dataset.status]);
  assert.deepEqual(states,[['Add defenders','applied'],['X slant','discarded'],['Y post','applied']]);
  f.assistant.destroy();await f.win.happyDOM.abort();
});

test('dependent group rejection and empty selection leave the original proposal untouched', async () => {
  let applied=0, selections=0;
  const f=fixture(()=>({kind:'preview',stackable:true,message:'Proposal',changes:['Add defender','Move that defender'],turns:[{instruction:'Add defender',summary:'Add defender'},{instruction:'Move it',summary:'Move that defender'}],discard(){},
    selectTurns(){selections++;throw Error('Keep group 1: this defender is created there.');},apply(){applied++;}}));
  f.type('[data-ba-prompt]','add and move');f.click('send');await flush();
  const toggle=(index,checked)=>{const input=f.q(`[data-ba-group="${index}"]`);input.checked=checked;input.dispatchEvent(new f.win.Event('change',{bubbles:true}));};
  toggle(0,false);f.click('update-groups');await flush();
  assert.match(f.q('.ba-group-error').textContent,/Keep group 1/);
  assert.equal(f.q('.ba-output ul').children.length,2);assert.equal(applied,0);
  assert.deepEqual([...f.win.document.querySelectorAll('.ba-turn-status')].map(node=>node.dataset.status),['pending','pending']);
  toggle(1,false);assert.equal(f.q('[data-ba=update-groups]').disabled,true);assert.match(f.q('.ba-group-error').textContent,/至少保留一组/);
  toggle(0,true);toggle(1,true);assert.equal(f.q('[data-ba=apply]').disabled,false);assert.equal(selections,1);
  f.assistant.destroy();await f.win.happyDOM.abort();
});

test('native conversion continuations acknowledge a trusted scope change and bind its transaction', async () => {
  let f;
  f=fixture(()=>({kind:'answer',message:'Ready to convert',action:{label:'Continue',run(){
    f.context.scope='book/copy';f.assistant.adoptScope(f.context.scope);
    return {kind:'edit',scope:f.context.scope,message:'Editable copy created',transactionId:'convert',undo:()=>true};
  }}}));
  f.type('[data-ba-prompt]','convert this diagram');f.click('send');await flush();f.click('continue');await flush();
  assert.match(f.q('.ba-output').textContent,/Editable copy created/);assert.ok(f.q('[data-ba=undo]'));
  assert.equal(f.q('.ba-turn-status').dataset.status,'applied');
  f.assistant.notifyTransaction({id:'convert',status:'undone'});
  assert.equal(f.q('.ba-turn-status').dataset.status,'undone');assert.equal(f.q('[data-ba=undo]'),null);
  f.assistant.destroy();await f.win.happyDOM.abort();
});
