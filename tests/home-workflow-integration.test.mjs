import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { STORAGE_KEY, starterWorkspace, encodeWorkspace, decodeWorkspace } from '../web/model.js';
import { ONBOARDING_STORAGE_KEY } from '../web/onboarding.js';

function fixture(t, data = starterWorkspace(), hash = '') {
  const win=new Window({url:'http://localhost:3000/local.html'+hash,width:1440,height:1000});
  win.document.body.innerHTML=readFileSync(new URL('../web/index.html',import.meta.url),'utf8').split('<body>')[1].split('</body>')[0];
  win.localStorage.setItem(STORAGE_KEY,encodeWorkspace(data));
  win.localStorage.setItem(ONBOARDING_STORAGE_KEY,JSON.stringify({dismissed:true,completed:[]}));
  const names=['window','document','navigator','localStorage','location','history','Image','Blob','requestAnimationFrame','cancelAnimationFrame'];
  const prior=Object.fromEntries(names.map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)]));
  for(const name of names)Object.defineProperty(globalThis,name,{configurable:true,value:['requestAnimationFrame','cancelAnimationFrame'].includes(name)?win[name].bind(win):win[name]});
  const oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL,oldClick=win.HTMLAnchorElement.prototype.click;
  URL.createObjectURL=()=> 'blob:workflow-export';URL.revokeObjectURL=()=>{};win.HTMLAnchorElement.prototype.click=()=>{};
  t.after(async()=>{
    win.dispatchEvent(new win.Event('pagehide'));await win.happyDOM.abort();
    URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;win.HTMLAnchorElement.prototype.click=oldClick;
    for(const name of names){if(prior[name])Object.defineProperty(globalThis,name,prior[name]);else delete globalThis[name];}
  });
  const q=selector=>win.document.querySelector(selector);
  const click=action=>{const node=q(`[data-action="${action}"]`);assert.ok(node,action);node.click();};
  return {win,q,click};
}

test('home resumes the saved play, searches the same fields as the sidebar and creates from the selected unit', async t => {
  const data=starterWorkspace(), recent=data.plays[2];
  recent.notes='Two minute drill';
  const {win,q,click}=fixture(t,data,'#home');
  const original = win.localStorage.getItem(STORAGE_KEY);
  win.localStorage.setItem('playbook-ui-session:v1:local',JSON.stringify({selectedId:recent.id,query:'Two minute'}));
  await import(`../web/app.js?resume=${Date.now()}`);
  const search=(selector,value)=>{
    const input=q(selector);
    input.value=value;
    input.dispatchEvent(new win.Event('input',{bubbles:true}));
  };
  assert.equal(q('.studio-choice-editor [data-play-id]').dataset.playId,recent.id);
  search('.home-tools input','１１ × １１ two minute');
  assert.equal(win.document.querySelectorAll('.home-play').length,1);
  q('.home-play button').click();
  assert.equal(q('[data-prop="title"]').value,recent.title);
  assert.equal(q('#search').value,'Two minute');
  search('#search','11 人制 two minute');
  assert.equal(win.document.querySelectorAll('.play-card').length,1);
  q('[data-cloud-action="home"]').click();
  assert.equal(q('.home-tools input').value,'１１ × １１ two minute');
  search('.home-tools input','');
  q('[data-home-filter="defense"]').click();
  q('[data-home-action="new"]').click();
  assert.equal(q('#new-book').value,'defense');
  assert.equal(q('#new-formation').value,'4–3');
  click('close-modal');
  assert.equal(q('[data-prop="title"]').value,recent.title);
  q('[data-cloud-action="home"]').click();
  assert.equal(q('[data-home-filter="defense"]').getAttribute('aria-pressed'),'true');
  assert.equal(win.localStorage.getItem(STORAGE_KEY),original);
});

test('a deleted play in a saved session does not mark the first card as recently opened', async t=>{
  const {win,q}=fixture(t,starterWorkspace(),'#home');
  win.localStorage.setItem('playbook-ui-session:v1:local',JSON.stringify({selectedId:'removed-play',query:'obsolete'}));
  await import(`../web/app.js?stale=${Date.now()}`);
  assert.ok(q('.home-play'));
  assert.equal(q('.home-play h2'),null);
  q('[data-cloud-action="enter-editor"]').click();
  assert.equal(q('#search').value,'');
});

test('first-play progress follows real actions while module navigation preserves the working play', {timeout:15000}, async t => {
  const {win,q,click}=fixture(t);
  const progress=()=>JSON.parse(win.localStorage.getItem('playbook-ui-progress:v1:local')||'{}');
  const navigate=mode=>{const node=q(`.workspace-nav button[data-workspace-mode="${mode}"]`);assert.ok(node);node.click();};
  await import(`../web/app.js?home-workflow-integration=${Date.now()}`);
  assert.equal(win.document.body.dataset.workspaceMode,'editor');
  assert.equal(progress().createdPlay,undefined,'opening a sample is not a completed creation task');
  click('new');q('#new-title').value='First Workflow';q('#new-count').value='5';
  q('#new-count').dispatchEvent(new win.Event('change',{bubbles:true}));click('create-play');
  assert.equal(progress().createdPlay,true);assert.notEqual(progress().routeAdded,true);
  const title=q('#main-content h1').textContent;
  const raw=win.localStorage.getItem(STORAGE_KEY);
  navigate('roster');assert.equal(win.document.body.dataset.workspaceMode,'roster');
  assert.equal(win.localStorage.getItem(STORAGE_KEY),raw,'module navigation cannot mutate football data');
  navigate('editor');click('assistant-task');q('[data-ba="analysis"]').click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(win.document.body.dataset.workspaceMode,'analysis');
  navigate('editor');assert.equal(win.document.body.dataset.workspaceMode,'editor');
  assert.equal(q('#main-content h1').textContent,title);
  const play=decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays.find(item=>item.title==='First Workflow');
  const marker=play.players.find(player=>player.label==='X');
  q(`#field [data-player="${marker.id}"]`).dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  click('tool:route');
  q('#field .pitch-svg').getBoundingClientRect=()=>({left:0,top:0,right:1000,bottom:800,width:1000,height:800});
  q('#field').dispatchEvent(new win.PointerEvent('pointerdown',{bubbles:true,button:0,clientX:550,clientY:300,pointerId:1}));
  click('finish-route');assert.equal(progress().routeAdded,true);
  click('play');click('play');assert.equal(progress().rehearsed,true);
  assert.notEqual(progress().exported,true);
  click('export');click('download-play');
  assert.notEqual(progress().exported,true,'a single-play export is not a full playbook backup');
  click('download-json');assert.equal(progress().exported,true);click('close-modal');
  q('[data-cloud-action="home"]').click();
  assert.match(q('.studio-choice-editor strong').textContent,/First Workflow/);
  assert.match(q('.home-first-task summary').textContent,/4 \/ 4/);
  assert.equal(q('.home-first-task').open,false);
});
