import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createBoardAssistant } from '../web/board-assistant.js';
import { setLocale } from '../web/i18n.js';
import { starterWorkspace } from '../web/model.js';

function setup(t) {
  const win = new Window(), host = win.document.body;
  const storage = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:win.localStorage});
  t.after(()=>{ if(storage) Object.defineProperty(globalThis,'localStorage',storage); else delete globalThis.localStorage; });
  setLocale('en');
  const ctx = {scope:'a', play:{title:'Mesh', players:[{id:'x',label:'X'},{id:'y',label:'Y'}], routes:[{playerId:'x'}]}};
  const requests = [], imports = [], reports = [], highlights = [];
  const ai = createBoardAssistant({host,getContext:()=>ctx,onOpenImport:()=>imports.push(true),onHandoff:r=>reports.push(r),
    onHighlight:(ids,time)=>highlights.push({ids,time}),
    onRequest:async request=>{ requests.push(request); return {kind:'preview',stackable:true,message:'Preview',operations:[],reviewPlay:()=>ctx.preview,isVisible:()=>!ctx.stale}; }});
  t.after(()=>{ ai.destroy(); win.close(); });
  ai.open();
  return {ai,ctx,requests,imports,reports,highlights,q:s=>host.querySelector(s),click:name=>host.querySelector(`[data-ba="${name}"]`).click()};
}

test('viewers and static source images receive contextual hints without edit or rehearsal promises',t=>{
  const {ai,ctx,q}=setup(t);
  ctx.readOnly=true;
  ai.refresh();
  assert.ok(q('.ba-safety-strip').hidden);
  assert.ok(q('[data-ba=edit]').hidden);
  assert.match(q('[data-ba-prompt]').placeholder,/assignments/);
  assert.doesNotMatch(q('[data-ba-prompt]').getAttribute('aria-label'),/edit/);
  assert.equal(q('.ba-review').hidden,false);
  ctx.readOnly=false;
  ctx.play.reference=true;
  ai.refresh();
  assert.ok(q('.ba-safety-strip').hidden);
  assert.ok(q('[data-ba=route-edit]').hidden);
  assert.ok(q('[data-ba=suggest]').hidden);
  assert.ok(q('.ba-review').hidden);
  assert.match(q('[data-ba-guide]').textContent,/source image/);
  assert.match(q('[data-ba-prompt]').placeholder,/details/);
  delete ctx.play.reference;
  ai.refresh();
  assert.equal(q('.ba-safety-strip').hidden,false);
  assert.equal(q('[data-ba=edit]').hidden,false);
  assert.match(q('[data-ba-prompt]').placeholder,/edit/);
});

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

test('local mirroring runs on its own and never replaces an unfinished message',async t=>{
  const {ai,click,requests,q}=setup(t);
  ai.compose('Hold the extra safety');
  click('mirror'); await Promise.resolve();
  assert.equal(requests.length,1);
  assert.equal(requests[0].localMirror,true);
  assert.equal(requests[0].prompt,'Mirror this play');
  assert.equal(q('[data-ba-prompt]').value,'Hold the extra safety');
  assert.ok(q('[data-ba=apply]'));
});

test('examples and analysis can add to a draft without silently discarding its text', t=>{
  const {ai,q,click,requests}=setup(t), field=q('[data-ba-prompt]');
  ai.compose('Keep X outside');
  click('suggest');
  assert.match(field.value,/^Keep X outside\n.*Mesh/);
  const first=field.value;
  click('suggest');
  assert.equal(field.value,first,'the same suggestion is not inserted twice');
  click('route-edit');
  assert.ok(field.value.startsWith(first+'\n'));
  const before=field.value;
  assert.equal(ai.compose('Read Z',{append:true}),true);
  assert.equal(field.value,before+'\nRead Z');
  field.value='X'.repeat(field.maxLength);
  assert.equal(ai.compose('No room',{append:true}),false);
  assert.equal(field.value,'X'.repeat(field.maxLength));
  assert.match(q('.ba-status').textContent,/shorten|space/i);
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

test('closing returns to the assistant tab even when a route toolbar hides the pitch shortcut', t=>{
  const {ai,q} = setup(t);
  const doc = q('.ba-panel').ownerDocument;
  const tab = doc.createElement('button');
  tab.dataset.action='assistant-task';
  doc.body.append(tab);
  ai.close();
  tab.focus();
  ai.open();
  ai.close();
  assert.ok(doc.activeElement === tab,'prefer the tab that opened the panel');
  q('[data-ba=open]').focus();
  ai.open();
  q('[data-ba=open]').getClientRects=()=>[];
  ai.close();
  assert.ok(doc.activeElement === tab,'fall back to the visible entry after a layout change');
});

test('opening after a collapsed preview restores the panel and closing returns to the mobile trigger', t=>{
  const {ai,q} = setup(t);
  const doc = q('.ba-panel').ownerDocument;
  doc.defaultView.happyDOM.setWindowSize({width:390,height:800});
  const nav = doc.createElement('nav'); nav.className = 'compact-nav';
  nav.innerHTML='<button data-action="assistant-task">AI</button>'; doc.body.append(nav);
  // happy-dom returns one synthetic rectangle even for display:none.
  q('[data-ba="open"]').getClientRects=()=>[];
  q('.ba-panel').classList.add('ba-collapsed');
  ai.close();
  assert.ok(doc.activeElement === nav.firstElementChild,'focus returns to the mobile assistant button');
  assert.equal(nav.firstElementChild.getAttribute('aria-expanded'),'false');
  ai.open();
  assert.equal(nav.firstElementChild.getAttribute('aria-expanded'),'true');
  assert.equal(q('.ba-panel').classList.contains('ba-collapsed'),false);
  assert.ok(doc.activeElement===q('#board-ai-heading'),'opening the touch sheet does not summon a keyboard');
  ai.compose('Review my release');
  assert.ok(doc.activeElement===q('[data-ba-prompt]'),'an explicit draft still focuses editing');
});

test('local review is available read-only with no key, highlights the chosen evidence and only prepares a question',t=>{
  const {ai,ctx,requests,highlights,q,click}=setup(t);
  ctx.play=starterWorkspace().plays[0]; ctx.readOnly=true;
  const receiver=ctx.play.players.find(p=>p.id===ctx.play.ball.receiverId);
  ai.close();
  ai.openReview();
  assert.equal(q('.ba-panel').hidden,false);
  assert.equal(q('.ba-review-body').hidden,false);
  assert.match(q('.ba-review').textContent,/local/i);
  assert.ok(q('[data-ba-review-kind="pass"]'));
  q('[data-ba-review-kind="pass"]').click();
  assert.ok(highlights.at(-1).ids.includes(receiver.id));
  assert.equal(highlights.at(-1).time,ctx.play.ball.arriveAt);
  const input=q('[data-ba-prompt]');
  assert.equal(input.value,'');
  input.value='Keep this question';
  click('review-ask');
  assert.match(input.value,/Keep this question/);
  assert.match(input.value,/3\.0 s/);
  assert.ok(q('.ba-config').hidden);
  assert.equal(requests.length,0);
  ctx.selectedPlayerIds=[ctx.play.players.find(p=>p.label==='X').id];
  setLocale('zh-CN'); ai.refresh();
  assert.match(q('.ba-review').textContent,/本地/);
  assert.match(q('.ba-review-body').textContent,/X/);
  assert.equal(q('[data-ba-review-kind="pass"]'),null);
  ctx.scope='other';ai.refresh();
  assert.ok(q('.ba-review-body').hidden);
});

test('a staged review uses only the visible proposal and never falls back to live data when stale',async t=>{
  const {ai,ctx,q,click,requests}=setup(t);
  ctx.play=starterWorkspace().plays[0];
  ctx.preview=structuredClone(ctx.play);
  ctx.preview.ball.arriveAt=3.8;
  ai.compose('Mirror this play',{send:true}); await Promise.resolve();
  ai.openReview();
  assert.match(q('.ba-review').textContent,/preview/i);
  assert.match(q('[data-ba-review-kind="pass"]').textContent,/3\.8 s/);
  ctx.stale=true;ai.refreshPreview();
  assert.equal(q('[data-ba-review-kind="pass"]'),null);
  assert.match(q('.ba-review').textContent,/preview/i);
  assert.equal(requests.length,1);
  click('discard');
  assert.match(q('[data-ba-review-kind="pass"]').textContent,/3\.0 s/);
  ai.setSharedLesson(true);
  assert.ok(q('.ba-review').hidden);
});

test('a floating panel reveals the field and returns to the chosen review moment',t=>{
  const {ai,ctx,q,click}=setup(t);
  ctx.play=starterWorkspace().plays[0];
  const doc=q('.ba-panel').ownerDocument;
  doc.defaultView.happyDOM.setWindowSize({width:390,height:844});
  ai.openReview();
  q('[data-ba-review-kind=pass]').click();
  assert.ok(q('.ba-panel').classList.contains('ba-review-moment'));
  assert.match(q('[data-ba=expand]').textContent,/3\.0 s/);
  click('expand');
  assert.ok(!q('.ba-panel').classList.contains('ba-review-moment'));
  assert.ok(doc.activeElement===q('[data-ba-review-kind=pass]'));
});

test('review questions stay grounded in the chosen players and stale measurements are stopped before sending',async t=>{
  const {ai,ctx,q,click,requests}=setup(t);
  ctx.play=starterWorkspace().plays[0];
  ai.openReview();
  q('[data-ba-review-kind=pass]').click(); click('expand');
  click('review-ask');
  q('[data-ba-key]').value='test-only';
  ctx.play.ball.arriveAt=3.8;
  click('send');
  assert.equal(requests.length,0);
  assert.match(q('.ba-status').textContent,/changed/i);
  q('[data-ba-review-kind=pass]').click(); click('expand'); click('review-ask');
  assert.doesNotMatch(q('[data-ba-prompt]').value,/3\.0 s/);
  click('send'); await Promise.resolve();
  assert.deepEqual(requests[0].reviewPlayerIds,[ctx.play.ball.holderId,ctx.play.ball.receiverId]);
});
