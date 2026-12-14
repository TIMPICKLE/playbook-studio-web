import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { firstTaskChecklist, studioHome } from '../web/studio-home.js';
import zh from '../web/locales/onboarding.zh-CN.js';
import en from '../web/locales/onboarding.en.js';
import { starterWorkspace } from '../web/model.js';
import { startGuestWorkspace } from '../web/guest-workspace.js';
import { SharedWorkspace } from '../web/cloud.js';

function host(t) {
  const win = new Window({url:'https://example.org/#home'});
  win.document.body.innerHTML = '<div id="cloud-root"></div>';
  for (const name of ['window','document','location']) {
    const old = Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,value:win[name]});
    t.after(() => { if (old) Object.defineProperty(globalThis,name,old); else delete globalThis[name]; });
  }
  return win;
}

test('guest filters real previews and dispatches the selected play after entry', t => {
  const win = host(t), data = starterWorkspace(), events = [];
  const recentPlay = data.plays.find(p => p.book === 'defense');
  const router = startGuestWorkspace({getHomeData:()=>data,getHomeContext:()=>({recentPlay}),
    showEditor(){},showRoster(){},showAnalysis(){},onLeaveEditor(){},canLeave:()=>true,
    onEnter:mode=>events.push(mode),homeAction:(...args)=>events.push(args)});
  const q = s => document.querySelector(s);
  assert.equal(q('.studio-choice-ai'),null);
  q('[data-cloud-action="enter-editor"]').click();
  assert.deepEqual(events,['home','editor']);
  router.open('home');
  assert.equal(q('[data-play-id]').dataset.playId,recentPlay.id);
  assert.ok(q('[data-play-id] .pitch-svg'));
  q('[data-home-filter="favorite"]').click();
  assert.equal(document.querySelectorAll('[data-play-id]').length,data.plays.filter(p=>p.favorite).length);
  const input = q('input[type=search]');
  input.value = recentPlay.title.toLowerCase();
  input.dispatchEvent(new win.Event('input',{bubbles:true}));
  q('[data-home-filter="offense"]').click();
  assert.equal(q('[data-play-id]'),null);
  q('[data-home-filter="defense"]').click();
  q('[data-play-id]').click();
  assert.deepEqual(events.slice(-2),['editor',['open',recentPlay.id]]);
  for (const action of ['new','import']) {
    router.open('home');
    q(`[data-home-action="${action}"]`).click();
    assert.deepEqual(events.slice(-2),['editor',[action,undefined]]);
  }
});

test('cloud viewers can open plays, never create or import, and see no stale data without a book', async t => {
  host(t);
  const data = starterWorkspace(), events = [];
  const cloud = new SharedWorkspace({getHomeData:()=>data, getHomeContext:()=>({recentPlay:data.plays[0]}),
    showEditor:visible=>events.push(visible),homeAction:(...args)=>events.push(args)});
  cloud.user = {name:'Coach'};
  cloud.renderHome();
  assert.equal(document.querySelectorAll('.pitch-svg').length,0);
  cloud.sync = {current:{role:'viewer',title:'Varsity'},canEdit:false};
  cloud.renderHome();
  assert.equal(document.querySelector('[data-home-action="new"],[data-home-action="import"]'),null);
  cloud.renderBar = () => {};
  const card = document.querySelector('[data-play-id]');
  await cloud.handleAction(card);
  assert.deepEqual(events,[true,['open',card.dataset.playId]]);
});

test('recent play creates a direct editing path and escapes imported titles', () => {
  const win = new Window();
  win.document.body.innerHTML = studioHome({recentPlay:{title:'<img src=x onerror=alert(1)>',formation:'Flag Spread',league:5}});
  const editor = win.document.querySelector('.studio-choice-editor');
  assert.match(editor.querySelector('h2').textContent,/继续编辑/);
  assert.match(editor.querySelector('strong').textContent,/<img src=x/);
  assert.match(editor.querySelector('.home-meta').textContent,/5 人／每方/);
  assert.equal(editor.querySelector('img'),null);
  assert.equal(editor.querySelector('button').dataset.cloudAction,'enter-editor');
  assert.match(editor.querySelector('button').getAttribute('aria-label'),/继续编辑: <img src=x/);
  assert.equal(win.document.querySelector('.home-first-task'),null,'practice is opt-in at the host');
});

test('optional first-play checklist only reports completed host events without creating actions', () => {
  const win = new Window();
  const progress={createdPlay:true,routeAdded:true,rehearsed:false,exported:false};
  const before=JSON.stringify(progress);
  win.document.body.innerHTML=firstTaskChecklist(progress);
  const details=win.document.querySelector('details');
  assert.equal(details.open,false,'the task list never forces an overlay');
  assert.equal(win.document.querySelectorAll('[data-complete=true]').length,2);
  assert.match(details.querySelector('summary').textContent,/2 \/ 4/);
  assert.equal(details.querySelector('button').dataset.cloudAction,'enter-editor');
  assert.equal(details.querySelector('[data-action]'),null,'the tutorial cannot issue an editor mutation');
  assert.equal(JSON.stringify(progress),before);
  win.document.body.innerHTML=firstTaskChecklist(progress,'en');
  assert.match(win.document.body.textContent,/Optional practice/);
  assert.match(win.document.body.textContent,/Completed/);
  assert.deepEqual(Object.keys(en).sort(),Object.keys(zh).sort());
});
