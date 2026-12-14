import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createBoardAssistant } from '../web/board-assistant.js';
import { setLocale } from '../web/i18n.js';

function setup(t) {
  const win = new Window(), host = win.document.body;
  const storage = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:win.localStorage});
  t.after(()=>{ if(storage) Object.defineProperty(globalThis,'localStorage',storage); else delete globalThis.localStorage; });
  setLocale('en');
  const ctx = {scope:'a', play:{title:'Mesh', players:[{id:'x',label:'X'},{id:'y',label:'Y'}], routes:[{playerId:'x'}]}};
  const requests = [], imports = [], reports = [];
  const ai = createBoardAssistant({host,getContext:()=>ctx,onOpenImport:()=>imports.push(true),onHandoff:r=>reports.push(r),
    onRequest:async request=>{ requests.push(request); return {kind:'preview',stackable:true,message:'Preview',operations:[]}; }});
  t.after(()=>{ ai.destroy(); win.close(); });
  ai.open();
  return {ai,ctx,requests,imports,reports,q:s=>host.querySelector(s),click:name=>host.querySelector(`[data-ba="${name}"]`).click()};
}

test('local facts follow live selection and contextual prompts name the players', t=>{
  const {ai,ctx,q,click,requests} = setup(t);
  click('facts');
  assert.match(q('.ba-facts').textContent,/2 players/);
  ctx.selectedPlayerIds = ['y','missing']; ai.refresh();
  assert.match(q('.ba-facts').textContent,/Y.*0 routes/);
  ctx.selectedPlayerIds = ['x','y','x']; ai.refresh();
  click('suggest');
  assert.match(q('[data-ba-prompt]').value,/X.*Y/);
  assert.equal(requests.length,0);
});

test('direct mirror bypasses setup, but cannot replace a staged preview or open import or analysis', async t=>{
  const {ai,requests,click,imports,reports,q} = setup(t);
  ai.compose('镜像当前战术',{send:true});
  await Promise.resolve();
  assert.equal(requests[0]?.localMirror,true);
  assert.ok(q('[data-ba="discard"]'));
  ai.compose('Mirror this play',{send:true}); click('attach'); click('analysis');
  assert.equal(requests.length,1);
  assert.equal(imports.length+reports.length,0);
});

test('import delegates, settings opens directly and noncommands still require configuration', t=>{
  const {ai,click,imports,q,requests,ctx} = setup(t);
  click('attach'); assert.equal(imports.length,1);
  ai.compose('Do not mirror this play',{send:true});
  assert.equal(q('.ba-config').hidden,false);
  ai.close(); ai.openSettings();
  assert.equal(q('.ba-panel').hidden,false);
  assert.equal(q('.ba-config').hidden,false);
  ctx.readOnly=true; ai.refresh(); ai.compose('Mirror this play',{send:true});
  assert.equal(requests.length,0);
});
