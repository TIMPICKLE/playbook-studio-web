import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { firstTaskChecklist, playMatcher, studioHome } from '../web/studio-home.js';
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

test('returning to a long library restores the same page, card, position and filter without retaining the AI prompt',async t=>{
  const win=host(t), q=selector=>document.querySelector(selector);
  const data={plays:Array.from({length:26},(_,i)=>({id:'p'+i,book:'defense',title:'Practice '+i,notes:'Nickel'}))};
  let recentPlay;
  const router=startGuestWorkspace({getHomeData:()=>data,getHomeContext:()=>({recentPlay}),
    showEditor(){},showRoster(){},showAnalysis(){},onLeaveEditor(){},canLeave:()=>true,onEnter(){},
    homeAction:(_,id)=>{recentPlay=data.plays.find(p=>p.id===id);}});
  q('[data-home-filter=defense]').click();
  q('.home-tools input').value='nickel';
  q('.home-tools input').dispatchEvent(new win.Event('input'));
  q('#home-prompt').value='Private draft';
  q('.home-more').click();
  win.scrollTo(0,680);
  q('[data-play-id="p18"]').click();
  router.open('home',true);
  await new Promise(resolve=>win.requestAnimationFrame(resolve));
  assert.equal(q('.home-tools input').value,'nickel');
  assert.equal(q('#home-prompt').value,'');
  assert.equal(q('[data-home-filter=defense]').getAttribute('aria-pressed'),'true');
  assert.equal(document.querySelectorAll('.home-play').length,24);
  assert.equal(document.querySelectorAll('[data-play-id]')[18].dataset.playId,'p18');
  assert.equal(document.activeElement.dataset.playId,'p18');
  assert.equal(win.scrollY,680);
});

test('format matching supports both locales and preserves numbered play names',()=>{
  const play={title:'Practice 21',league:5,notes:'Quick read',personnel:'Two backs'};
  for (const term of ['5 vs. 5','5-a-side','５×５ Quick','5人腰旗','5 人／每方','5v5 two backs']) {
    assert.ok(playMatcher(term)(play),term);
  }
  for (const term of ['5v7','7 人制','Practice 1']) assert.equal(playMatcher(term)(play),false,term);
});

test('home separates local examples and play reviews, and clears filters without losing a design prompt', t => {
  const win=host(t), data=starterWorkspace(), events=[];
  startGuestWorkspace({getHomeData:()=>data,getHomeContext:()=>({onDesign:initial=>events.push(initial)}),
    showEditor(){},showRoster(){},showAnalysis(){},onLeaveEditor(){},canLeave:()=>true,
    onEnter(){},homeAction:(...args)=>events.push(args)});
  const q=s=>document.querySelector(s);
  const prompt=q('#home-prompt');
  prompt.value='5v5 short pass';
  prompt.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));
  assert.equal(events.length,0);
  q('[data-home-filter=special]').click();
  assert.equal(document.querySelectorAll('.home-play').length,1);
  const search=q('input[type=search]');
  search.value='unmatched';
  search.dispatchEvent(new win.Event('input',{bubbles:true}));
  q('[data-home-reset]').click();
  assert.equal(document.querySelectorAll('.home-play').length,data.plays.length);
  q('[data-design-start="flag"]').click();
  assert.deepEqual(events[0],{example:'flag',instruction:'5v5 short pass'});
  const review=document.querySelectorAll('.home-review')[1];
  review.click();
  assert.deepEqual(events[1],['review',data.plays[1].id]);
});

test('team refresh preserves a coach’s prompt, cursor, search and filter only for this book and account',t=>{
  const win=host(t),data=starterWorkspace();
  const cloud = new SharedWorkspace({getHomeData:()=>data});
  cloud.user={id:'coach1',name:'Coach'};
  cloud.sync={current:{id:'book-a',title:'Team A',role:'owner'},canEdit:true};
  cloud.renderHome();
  const q=selector=>document.querySelector(selector);
  q('[data-home-filter=defense]').click();
  q('input[type=search]').value='Nickel';
  q('input[type=search]').dispatchEvent(new win.Event('input'));
  const input=q('#home-prompt');
  input.value='7v7 zone defense';
  input.focus();
  input.setSelectionRange(4,8);
  cloud.renderHome();
  assert.equal(q('#home-prompt').value,'7v7 zone defense');
  assert.equal(document.activeElement,q('#home-prompt'));
  assert.equal(q('#home-prompt').selectionStart,4);
  assert.equal(q('#home-prompt').selectionEnd,8);
  assert.equal(q('input[type=search]').value,'Nickel');
  assert.equal(q('[data-home-filter=defense]').getAttribute('aria-pressed'),'true');
  cloud.sync.current.id='book-b';
  cloud.renderHome();
  assert.equal(q('#home-prompt').value,'');
  assert.equal(q('input[type=search]').value,'');
  q('#home-prompt').value='Only for this coach';
  cloud.user={id:'coach2',name:'Coach'};
  cloud.renderHome();
  assert.equal(q('#home-prompt').value,'');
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
  assert.equal(document.querySelector('.home-design'),null);
  cloud.renderBar = () => {};
  const card = document.querySelector('[data-play-id]');
  const review = document.querySelector('.home-review');
  await cloud.handleAction(card);
  assert.deepEqual(events,[true,['open',card.dataset.playId]]);
  await cloud.handleAction(review);
  assert.deepEqual(events.at(-1),['review',card.dataset.playId]);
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
