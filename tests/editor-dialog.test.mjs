import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { STORAGE_KEY, decodeWorkspace, encodeWorkspace, starterWorkspace } from '../web/model.js';
import { getLocale, setLocale } from '../web/i18n.js';

let fixtureId = 0;
async function fixture(t, {width=1440, raw=encodeWorkspace(starterWorkspace()), native=true}={}) {
  const win = new Window({url:'http://localhost:3000/local.html', width, height:1000});
  win.document.body.innerHTML=readFileSync(new URL('../web/index.html',import.meta.url),'utf8').split('<body>')[1].split('</body>')[0];
  win.localStorage.setItem(STORAGE_KEY,raw);
  if (!native) {
    // happy-dom shares its element prototype across the test windows.
    const proto=win.HTMLDialogElement.prototype, original=proto.showModal;
    proto.showModal=undefined;
    t.after(()=>{ proto.showModal=original; });
  }
  const names=['window','document','navigator','localStorage','location','history','Image','Blob','requestAnimationFrame','cancelAnimationFrame'];
  const previous=Object.fromEntries(names.map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)]));
  for(const name of names)Object.defineProperty(globalThis,name,{configurable:true,value:['requestAnimationFrame','cancelAnimationFrame'].includes(name)?win[name].bind(win):win[name]});
  t.after(async()=>{
    await win.happyDOM.abort();
    for(const name of names){if(previous[name])Object.defineProperty(globalThis,name,previous[name]);else delete globalThis[name];}
  });
  await import(`../web/app.js?editor-dialog=${++fixtureId}`);
  const q=selector=>win.document.querySelector(selector);
  const click=action=>{const node=q(`[data-action="${action}"]`);assert.ok(node,action);node.click();};
  const key=(node,value,extra={})=>{
    const event=new win.KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true,...extra});
    node.dispatchEvent(event);return event;
  };
  const change = (selector, value) => {
    const input = q(selector);
    input.value = value;
    input.dispatchEvent(new win.Event('change',{bubbles:true}));
  };
  return {win,q,click,key,change,saved:()=>win.localStorage.getItem(STORAGE_KEY),data:()=>decodeWorkspace(win.localStorage.getItem(STORAGE_KEY))};
}

function openAnnotation(f) {
  f.click('tool:text');
  const svg=f.q('#field svg');
  svg.getBoundingClientRect=()=>({left:0,top:0,width:1000,height:800});
  svg.dispatchEvent(new f.win.PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,pointerId:1,clientX:600,clientY:300}));
  f.q('#field').dispatchEvent(new f.win.PointerEvent('pointerup',{bubbles:true,cancelable:true,button:0,pointerId:1,clientX:600,clientY:300}));
}

test('a help dialog from a compact menu restores focus to the visible summary',async t=>{
  const f=await fixture(t,{width:390});
  const menu=f.q('.play-more-menu'), help=menu.querySelector('[data-action=help]');
  menu.open=true;help.focus();help.click();
  assert.equal(menu.open,false);
  f.click('close-modal');
  assert.ok(f.win.document.activeElement===menu.querySelector('summary'));
});

test('switching, duplicating and removing a play land on the field and deletion offers immediate undo',async t=>{
  const f=await fixture(t);
  const choice=f.q('.play-list .play-card:not(.active):not([aria-current=true])');
  choice.focus();choice.click();
  const onField=()=>f.win.document.activeElement===f.q('#field .pitch-svg');
  assert.ok(onField(),'focus moves to the newly selected field');
  f.click('duplicate');
  assert.ok(onField(),'the new copy is ready to edit');
  const copy=f.data();
  f.click('delete-play'); f.click('confirm-delete');
  assert.equal(f.data().plays.length,copy.plays.length-1);
  assert.ok(onField(),'the replacement play is focused');
  f.click('undo-transaction');
  assert.deepEqual(f.data(),copy);
});

test('IME candidate confirmation never saves a new play, custom formation or text annotation',async t=>{
  const f=await fixture(t);
  const scenarios=[
    {open:()=>f.click('new'),input:'#new-title',value:'浅交叉',count:data=>data.plays.length},
    {open:()=>f.click('save-formation'),input:'#formation-name',value:'四三防守',count:data=>data.formations.length},
    {open:()=>openAnnotation(f),input:'#annotation-text',value:'观察弱侧',count:data=>data.plays.at(-1).annotations.length},
  ];
  for(const scenario of scenarios){
    scenario.open();
    const input=f.q(scenario.input);assert.ok(input,scenario.input);input.value=scenario.value;
    const before=f.saved(),count=scenario.count(f.data());
    for(const composition of [{isComposing:true},{isComposing:false,keyCode:229}]){
      for(const key of ['Enter','Escape']){
        const event=f.key(input,key,composition);
        assert.equal(event.defaultPrevented,false,'IME keeps its own candidate confirmation/cancellation');
        assert.ok(f.q('dialog.editor-dialog[open]'),'composition does not dismiss the dialog');
        assert.equal(f.saved(),before,'composition never creates a history or storage write');
      }
    }
    f.key(input,'Enter');
    assert.equal(f.q('.modal'),null,'ordinary Enter still confirms the dialog');
    assert.equal(scenario.count(f.data()),count+1,scenario.input);
  }
});

test('native cancel and close share cleanup, keep browser modality, and restore the original opener',async t=>{
  const f=await fixture(t),opener=f.q('[data-action="new"]');opener.focus();f.click('new');
  const dialog=f.q('dialog.editor-dialog');
  assert.equal(dialog.open,true);assert.equal(dialog.dataset.nativeModal,'true');
  assert.ok(dialog.getAttribute('aria-label'));
  assert.equal(f.q('.modal').getAttribute('role'),null,'only the native outer dialog owns dialog semantics');
  assert.equal(f.q('#app').inert,false,'native modality does not write app inert state');
  assert.equal(f.win.document.activeElement.id,'new-title');
  const cancel=new f.win.Event('cancel',{cancelable:true});dialog.dispatchEvent(cancel);
  assert.equal(cancel.defaultPrevented,true,'cancel is routed through app cleanup');
  assert.equal(f.q('.modal'),null);assert.equal(f.win.document.body.classList.contains('modal-open'),false);
  assert.ok(f.win.document.activeElement===opener,'native cancellation returns to the opener');

  let closed=0;f.win.document.addEventListener('playbook:modal-closed',()=>closed++);
  f.click('print');assert.ok(f.q('#print-root .print-card'));
  f.q('dialog.editor-dialog').close();
  assert.equal(f.q('.modal'),null);assert.equal(f.q('#print-root').childElementCount,0);
  assert.equal(closed,1,'native close only dispatches one lifecycle completion');
});

test('a delayed close event from a replaced recovery step cannot dismiss the new step',async t=>{
  const f=await fixture(t,{raw:'{"partiallyRecoverable":'}),previous=f.q('dialog.editor-dialog');
  assert.ok(previous?.open);
  f.click('replace-local-workspace');
  const next=f.q('dialog.editor-dialog');assert.ok(next&&next!==previous);
  previous.dispatchEvent(new f.win.Event('close'));
  assert.ok(f.q('dialog.editor-dialog')===next,'the replacement still owns the modal root');
  assert.ok(f.q('[data-action="confirm-replace-local-workspace"]'));
  f.click('local-recovery');
  assert.ok(f.q('dialog.editor-dialog[open]'));
  f.q('dialog.editor-dialog').dispatchEvent(new f.win.Event('cancel',{cancelable:true}));
  assert.equal(f.q('.modal'),null);assert.equal(f.saved(),'{"partiallyRecoverable":');
});

test('closing a native dialog inside a mobile drawer preserves drawer focus and inert state',async t=>{
  const f=await fixture(t,{width:390});
  f.q('.compact-nav [data-action="sidebar"]').click();
  const opener=f.q('.sidebar [data-action="new"]');opener.focus();opener.click();
  assert.ok(f.q('dialog.editor-dialog[open]'));
  f.q('dialog.editor-dialog').dispatchEvent(new f.win.Event('cancel',{cancelable:true}));
  assert.equal(f.q('.modal'),null);
  assert.equal(f.q('.sidebar').inert,false);assert.equal(f.q('.main').inert,true);
  assert.ok(f.win.document.activeElement===opener);
});

for(const [width,native] of [[390,true],[1024,false]]) {
  test(`creating a play from a ${width}px drawer returns keyboard control to the new board`,async t=>{
    const f=await fixture(t,{width,native}),before=f.data().plays.length;
    f.q('.compact-nav [data-action="sidebar"]').click();
    f.q('.sidebar [data-action="new"]').click();
    f.q('#new-title').value='手机新战术';
    f.click('create-play');
    assert.equal(f.q('.modal'),null);
    assert.equal(f.data().plays.length,before+1);
    assert.match(f.q('.play-header h1').textContent,/手机新战术/);
    assert.equal(f.q('.main').inert,false);
    assert.equal(f.q('.compact-nav').inert,false);
    assert.equal(f.q('.sidebar').inert,true);
    assert.equal(f.q('.compact-nav [data-action="sidebar"]').getAttribute('aria-expanded'),'false');
    assert.ok(f.win.document.activeElement===f.q('#field .pitch-svg'));
  });
}

for(const [inputId,submit,value] of [
  ['new-title','create-play','边线突击'],
  ['formation-name','confirm-formation','阵型一'],
  ['annotation-text','create-text','向内转身']
]) {
  test(`${inputId} reports whitespace in the dialog, then accepts correction without losing context`,async t=>{
    const f=await fixture(t,{width:390}),before=f.saved();
    if(inputId==='annotation-text') openAnnotation(f);
    else if(inputId==='new-title') {
      f.q('.compact-nav [data-action="sidebar"]').click();
      f.q('.sidebar [data-action="new"]').click();
    } else {
      f.q('.compact-nav [data-action="inspector-panel"]').click();
      f.click('save-formation');
    }
    const input=f.q('#'+inputId),dialog=f.q('dialog.editor-dialog');
    input.value='   ';
    dialog.querySelector('footer .primary').focus();
    f.click(submit);
    assert.equal(f.saved(),before);
    assert.ok(dialog.open);
    const alert=dialog.querySelector('.form-feedback[role="alert"]:not([hidden])');
    assert.ok(alert?.textContent.trim());
    assert.ok(f.win.document.activeElement===input);
    assert.equal(input.getAttribute('aria-invalid'),'true');
    assert.ok(alert.id && input.getAttribute('aria-describedby')===alert.id);
    if(inputId==='new-title') assert.equal(f.q('.sidebar').inert,false);
    input.value=value;
    input.dispatchEvent(new f.win.Event('input',{bubbles:true}));
    assert.equal(input.hasAttribute('aria-invalid'),false);
    assert.equal(input.hasAttribute('aria-describedby'),false);
    assert.ok(alert.hidden);
    f.key(input,'Enter');
    assert.equal(f.q('.modal'),null);
    assert.ok(f.saved().includes(value));
  });
}

test('play, formation and annotation limits keep the dialog and draft, with reachable feedback',async t=>{
  const data=starterWorkspace(),original=data.plays[0],players=original.players.slice(0,1);
  original.annotations=Array.from({length:100},(_,i)=>({id:'note-'+i,text:'note',x:20,y:20}));
  const spare={...original,players,routes:[],zones:[],annotations:[],ball:{...original.ball,holderId:players[0].id,receiverId:''}};
  data.plays=[original,...Array.from({length:499},(_,i)=>({...spare,id:'play-'+i,book:'defense'}))];
  data.formations=Array.from({length:100},(_,i)=>({id:'formation-'+i,book:'defense',name:'Formation '+i,players}));
  const f=await fixture(t,{width:1024,raw:encodeWorkspace(data)}),before=f.saved();
  for(const [open,inputId,submit,limit] of [
    [()=>f.click('new'),'new-title','create-play',500],
    [()=>f.click('save-formation'),'formation-name','confirm-formation',100],
    [()=>openAnnotation(f),'annotation-text','create-text',100]
  ]) {
    open();
    const input=f.q('#'+inputId);
    input.value='保留输入';
    f.click(submit);
    const alert=f.q('dialog[open] .form-feedback[role="alert"]:not([hidden])');
    assert.ok(alert?.textContent.includes(String(limit)),inputId);
    assert.ok(f.win.document.activeElement===alert);
    assert.ok(input.isConnected && input.value==='保留输入');
    assert.equal(f.saved(),before);
    f.click('close-modal');
  }
});

for (const [locale,suffix] of [['zh-CN',' · 自定义'],['en',' · Custom']]) {
  test(`the suggested ${locale} formation name is valid at the title limit`,async t=>{
    const previous=getLocale(),data=starterWorkspace();
    setLocale(locale,{persist:false});
    t.after(()=>setLocale(previous,{persist:false}));
    data.plays[0].formation=('X'.repeat(99-suffix.length)+'🏈').padEnd(100,'Y');
    const f=await fixture(t,{raw:encodeWorkspace(data)});
    f.click('save-formation');
    const input=f.q('#formation-name'),suggestion=input.value;
    assert.ok(suggestion.length<=input.maxLength && suggestion.isWellFormed());
    assert.ok(suggestion.endsWith(suffix));
    f.key(input,'Enter');
    assert.equal(f.q('.modal'),null);
    assert.equal(f.data().formations.at(-1).name,suggestion);
  });
}

function rejectWorkspaceWrites(f) {
  const storage=f.win.localStorage;
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>storage.getItem(key),removeItem:key=>storage.removeItem(key),
    setItem(key,value){if(key===STORAGE_KEY) throw new Error('quota');storage.setItem(key,value);}
  }});
  return ()=>Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage});
}

const saveActions = {
  formation(f) {
    f.click('save-formation');
    f.q('#formation-name').value='Quota test';
    f.click('confirm-formation');
  },
  replacement(f) {
    const selector=f.q('#apply-formation');
    selector.value='builtin:I Formation';
    selector.dispatchEvent(new f.win.Event('change',{bubbles:true}));
    f.click('confirm-apply-formation');
  },
  defense(f) { f.click('defense-formation'); f.q('#defense-apply').click(); },
  personnel(f) {
    const selector=f.q('#personnel-group');
    selector.value='spread';
    selector.dispatchEvent(new f.win.Event('change',{bubbles:true}));
    f.click('apply-personnel');
  },
  async import(f) {
    const data=f.data(),input=f.q('#import-input');
    const raw=encodeWorkspace({...data,plays:[data.plays[0]],formations:[],roster:[],depthChart:{groups:[]}});
    Object.defineProperty(input,'files',{value:[{size:raw.length,text:async()=>raw}],configurable:true});
    input.dispatchEvent(new f.win.Event('change',{bubbles:true}));
    await new Promise(resolve=>setImmediate(resolve));
    f.click('confirm-import');
  }
};
for(const [name,run] of Object.entries(saveActions)) {
  test(`${name} preserves backup on a failed write and offers undo on success`,async t=>{
    const f=await fixture(t,{raw:encodeWorkspace(starterWorkspace({demoDepth:true}))}),before=f.data();
    const allowWrites=rejectWorkspaceWrites(f);
    await run(f);
    assert.deepEqual(f.data(),before);
    assert.equal(f.q('.editor-status').dataset.state,'error');
    assert.ok(f.q('#toast[data-type="error"] [data-action="download-json"]'));
    assert.equal(f.q('#toast [data-action="undo-transaction"]'),null);
    allowWrites();
    f.click('retry-save');
    assert.notDeepEqual(f.data(),before);
    f.click('undo');
    assert.deepEqual(f.data(),before);
    await run(f);
    assert.notDeepEqual(f.data(),before);
    assert.ok(f.q('#toast [data-action="undo-transaction"]')?.dataset.transactionId);
    f.click('undo-transaction');
    assert.deepEqual(f.data(),before);
  });
}

async function openDesigner(f) {
  f.click('design-play');
  assert.equal(f.q('#new-formation'),null,'the initial creation dialog closed');
  await import('../web/play-designer.js');
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(f.q('#pd-formation'),f.q('#toast')?.textContent || 'designer failed to open');
}

test('reduced defenses agree across the new-play preview, inspector, AI designer and saved play', async t => {
  const f = await fixture(t);
  const {change} = f;
  const values = selector => [...f.q(selector).options].map(item=>item.value);
  f.click('new');
  change('#new-book','defense');
  for (const [count,first] of [[6,'2–2–2'],[8,'3–2–3'],[9,'3–3–3'],[7,'2–3–2']]) {
    change('#new-count',String(count));
    assert.equal(f.q('#new-formation').value,first);
    assert.equal(values('#new-formation').includes('4–3'),false);
    assert.equal(f.q('#new-formation-preview').querySelectorAll('[data-player]').length,count);
    assert.equal(f.q('[data-action="design-play"]').hidden,false);
  }
  const options = values('#new-formation');
  assert.deepEqual(options,['2–3–2','2–2–3']);
  const labels = node => [...node.querySelectorAll('.player-label')].map(item=>item.textContent);
  const preview = labels(f.q('#new-formation-preview'));
  f.q('#new-title').value='Small defense';
  f.click('create-play');
  const created = f.data();
  const play = created.plays.find(item=>item.title==='Small defense');
  assert.equal(play.formation,'2–3–2');
  assert.deepEqual(play.players.map(p=>p.label),preview);
  assert.deepEqual(values('#apply-formation'),['', ...options.map(item=>'builtin:'+item)]);
  change('#apply-formation','builtin:2–2–3');
  const modified = f.data().plays.find(item=>item.id===play.id);
  assert.equal(modified.formation,'2–2–3');
  assert.equal(modified.players.length,7);
  assert.notDeepEqual(modified.players.map(p=>p.label),preview);
  f.click('undo');
  assert.deepEqual(f.data(),created);
  f.click('new');
  assert.equal(f.q('#new-formation').value,'2–3–2');
  await openDesigner(f);
  assert.deepEqual(values('#pd-formation'),options);
  change('#pd-formation','2–2–3');
  assert.deepEqual(labels(f.q('.pd-pitch')),modified.players.map(p=>p.label));
  f.q('[data-pd="close"]').click();
  assert.deepEqual(f.data(),created);
});

test('saved single-unit geometries enter the designer without silently dropping opponents from a paired template', async t => {
  const data = starterWorkspace();
  const defense = data.plays.find(play=>play.book==='defense');
  defense.players[0].label = 'EDGE';
  const saved = {id:'custom-one', name:'Nickel', book:'defense',league:11,players:defense.players};
  const tight = structuredClone(saved);
  tight.id = 'tight';
  tight.players[0].x = tight.players[1].x + 1;
  tight.players[0].y = tight.players[1].y;
  data.formations = [saved,tight,{...saved,id:'paired',name:'Pair',players:[...defense.players,...data.plays[0].players]}];
  const f = await fixture(t,{raw:encodeWorkspace(data)});
  const original = f.saved();
  const {change} = f;
  f.click('new');
  change('#new-book','defense');
  change('#new-formation','custom:paired');
  const design = f.q('[data-action="design-play"]');
  assert.equal(design.hidden,true);
  assert.equal(f.q('#new-formation-preview').querySelectorAll('[data-player]').length,22);
  change('#new-formation','custom:tight');
  assert.equal(design.hidden,true);
  assert.equal(f.q('#new-formation-preview').querySelectorAll('[data-player]').length,11);
  change('#new-formation','custom:custom-one');
  assert.equal(design.hidden,false);
  await openDesigner(f);
  const customValue = f.q('#pd-formation').value;
  assert.notEqual(customValue,'Nickel');
  assert.equal(f.q('.pd-pitch .player-label').textContent,'EDGE');
  change('#pd-formation','Nickel');
  assert.notEqual(f.q('.pd-pitch .player-label').textContent,'EDGE');
  change('#pd-formation',customValue);
  assert.equal(f.q('.pd-pitch .player-label').textContent,'EDGE');
  f.q('[data-pd="close"]').click();
  assert.equal(f.saved(),original);
});

test('a newer edit invalidates a pending inspector replacement',async t=>{
  const f = await fixture(t);
  const {change} = f;
  change('#apply-formation','builtin:I Formation');
  assert.ok(f.q('[data-action="confirm-apply-formation"]'));
  change('[data-prop="title"]','Newer revision');
  const fresh = f.data();
  assert.equal(fresh.plays[0].title,'Newer revision');
  f.click('confirm-apply-formation');
  assert.deepEqual(f.data(),fresh);
  assert.match(f.q('#toast').textContent,/变化|changed/);
});

test('without showModal the fallback isolates all background roots and restores their prior inert state',async t=>{
  const f=await fixture(t,{native:false}),background=f.q('#cloud-root');
  background.inert=true;
  f.click('new');
  assert.equal(f.q('dialog.editor-dialog').dataset.nativeModal,'false');
  for(const selector of ['#app','#cloud-root','.locale-control'])assert.equal(f.q(selector).inert,true,selector);
  const first=f.q('.modal header button'),last=f.q('.modal footer .primary');
  first.focus();f.key(first,'Tab',{shiftKey:true});assert.ok(f.win.document.activeElement===last);
  f.key(last,'Escape');
  assert.equal(f.q('.modal'),null);assert.equal(f.q('#app').inert,false);
  assert.equal(f.q('.locale-control').inert,false);assert.equal(background.inert,true,'pre-existing inert is retained');
});
