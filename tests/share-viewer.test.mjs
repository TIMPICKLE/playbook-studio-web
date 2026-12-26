import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';
import { proposeEdit } from '../web/assistant-proposal.js';
import { getLocale, setLocale, t as translate } from '../web/i18n.js';
import { makePlay, addRoute, starterWorkspace } from '../web/model.js';

const play = makePlay({title:'Trips <strong>Flood</strong>'});
addRoute(play, play.players[0].label, [[40, 14]]);
const share = {play, access:'public', createdAt:play.createdAt, expiresAt:new Date(Date.now()+86400000).toISOString()};

async function open(t, responses, hash = '#abc_X-1') {
  const initialLocale=getLocale();
  t.after(()=>setLocale(initialLocale,{persist:false}));
  const win = new Window({url:`https://example.org/editor/share.html${hash}`, settings:{disableJavaScriptEvaluation:true, disableCSSFileLoading:true}});
  t.after(async () => {
    await win.happyDOM.abort();
    await win.happyDOM.close();
  });
  const doc = win.document;
  doc.body.innerHTML = (await readFile(new URL('../web/share.html', import.meta.url),'utf8')).split('<body>')[1].split('</body>')[0];
  const calls = [];
  win.fetch = async (url, options) => {
    calls.push({url, options});
    const result = responses.shift();
    return typeof result === 'number' ? new Response(null,{status:result}) : Response.json(result);
  };
  const { mount } = await import('../web/share-viewer.js');
  await mount(win);
  return {win, calls, $:selector => doc.querySelector(selector)};
}

test('public play: real field, isolated position and animated seek', async t => {
  const {win, calls, $} = await open(t,[share]);
  assert.equal(calls[0].url,'/api/shares/abc_X-1');
  assert.equal(calls[0].options.cache,'no-store');
  assert.equal($('h1').textContent,play.title);
  assert.equal($('h1 strong'),null);
  const first = $('[data-player]');
  const start = first.getAttribute('transform');
  first.dispatchEvent(new win.Event('click',{bubbles:true}));
  assert.ok($('[data-player].dim'));
  assert.ok(!$('[data-route]').classList.contains('dim'));
  $('#seek').value = '2';
  $('#seek').dispatchEvent(new win.Event('input'));
  assert.notEqual($('[data-player]').getAttribute('transform'),start);
  $('#replay').click();
  assert.equal($('[data-player]').getAttribute('transform'),start);
  $('#toggle').click();
  $('#all').click();
  assert.equal($('.dim'),null);
  const lang = win.document.documentElement.lang;
  $('#language').click();
  assert.notEqual(win.document.documentElement.lang,lang);
  assert.equal(calls.length,1);
});

test('field labels follow the shared viewer language even when storage is unavailable',async t=>{
  const storage=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{setItem(){throw Error('Disabled');}}});
  t.after(()=>{if(storage) Object.defineProperty(globalThis,'localStorage',storage); else delete globalThis.localStorage;});
  const {win,$}=await open(t,[share]);
  const before=translate('support.direction');
  $('#language').click();
  assert.equal(win.document.documentElement.lang,getLocale());
  assert.notEqual(translate('support.direction'),before);
  assert.ok($('[data-player]').closest('svg').textContent.includes(translate('support.direction')));
});

test('401 prompts for credentials and retries the same share after login', async t => {
  const {$, calls} = await open(t,[401,200,{...share,access:'team'}]);
  assert.equal($('form').hidden,false);
  $('#username').value = 'player';
  $('#password').value = 'example-only';
  $('form').requestSubmit();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[1].url,'/api/auth/login');
  assert.equal(calls[1].options.method,'POST');
  assert.deepEqual(JSON.parse(calls[1].options.body),{username:'player',password:'example-only'});
  assert.equal($('#password').value,'');
  assert.equal(calls[2].url,calls[0].url);
  assert.ok($('#field svg'));
});

for (const [state,response] of [['expired',410],['expired',{...share,expiresAt:'2020-01-01T00:00:00Z'}],['missing',404],['denied',403],['failed',500],['invalid',{...share,play:{}}]]) {
  test(`no field for ${state} (${typeof response})`,async t => {
    const {$} = await open(t,[response]);
    assert.equal($('#status').dataset.state,state);
    assert.equal($('#field svg'),null);
  });
}

test('missing fragment never requests a share', async t => {
  const {calls,$} = await open(t,[],'');
  assert.equal(calls.length,0);
  assert.equal($('#status').dataset.state,'missing');
});

test('bad credentials leave login available without requesting the play again',async t => {
  const {$,calls} = await open(t,[401,401]);
  $('#username').value = 'player';
  $('#password').value = 'example-only';
  $('form').requestSubmit();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal($('#status').dataset.state,'credentials');
  assert.equal($('#viewer').hidden,true);
  assert.equal(calls.length,2);
});

test('expired on resume clears the field and stops playback',async t => {
  const {win,$} = await open(t,[share]);
  $('#positions [data-id]').click();
  $('#toggle').click();
  t.mock.method(Date,'now',() => Date.parse(share.expiresAt));
  win.dispatchEvent(new win.Event('pageshow'));
  assert.equal($('#status').dataset.state,'expired');
  assert.equal($('#field svg'),null);
  assert.equal($('#positions [data-id]'),null);
  assert.equal($('#focus').textContent,'');
  assert.equal($('#moments').childElementCount,0);
  assert.equal($('#time').textContent,'');
  assert.equal($('#expiry').textContent,'');
});

const moments = $ => [...$('#moments').children].map(button => Number(button.dataset.at));
const choose = ($, player) => $('#positions [data-id="' + player.id + '"]').click();

test('a receiver can study their start, release, catch and finish in either language',async t => {
  const mesh = starterWorkspace().plays[0];
  const {win,$,calls} = await open(t,[{...share, play:mesh}]);
  assert.ok($('#stage #positions'), 'role controls remain available in fullscreen');
  assert.deepEqual(moments($),[0,2,3,6]);
  choose($,mesh.players.find(p => p.label === 'Y'));
  assert.match($('#focus').textContent,/Y.*接球/);
  assert.deepEqual(moments($),[.2,2,3,4.4]);
  $('#toggle').click();
  $('#moments [data-at="3"]').click();
  assert.equal(Number($('#seek').value),3);
  assert.equal($('#toggle').getAttribute('aria-label'),'播放');
  assert.equal($('#moments [aria-current="true"]').dataset.at,'3');
  $('#language').click();
  assert.match($('#focus').textContent,/Y.*[Rr]eceiver/);
  assert.match($('#moments').textContent,/QB.*[Rr]elease.*Y.*[Cc]atch/);
  assert.equal($('#positions [aria-pressed="true"]').textContent,'Y');
  assert.equal($('#moments [aria-current="true"]').dataset.at,'3');
  assert.equal($('#seek').getAttribute('aria-valuetext'),'3.0 seconds');
  $('#seek').value = '1';
  $('#seek').dispatchEvent(new win.Event('input'));
  assert.equal($('#moments [aria-current="true"]'),null);
  $('#all').click();
  assert.deepEqual(moments($),[0,2,3,6]);
  assert.equal(calls.length,1);
});

test('motion, explicit intent and options only use authored movement and ball times',async t => {
  const p = makePlay();
  const x = p.players.find(p => p.label === 'X');
  addRoute(p,'X',[[19,67]],'motion',{delay:.25,duration:1});
  addRoute(p,'X',[[19,44]],'route',{delay:1.5,duration:2,intent:{concept:'go',depthYards:12}});
  addRoute(p,'X',[[25,52]],'route',{optional:true,delay:4,duration:5});
  addRoute(p,'QB',[[25,50]],'pass',{delay:3,duration:2});
  const {$} = await open(t,[{...share,play:p}]);
  choose($,x);
  assert.deepEqual(moments($),[.25,1.25,1.5,3.5]);
  assert.match($('#focus').textContent,/移位.*go.*开球线前 11\.5 码.*备选/i);
  assert.doesNotMatch($('#moments').textContent,/出手|接球/);
  choose($,p.players.find(player => player.label === 'QB'));
  assert.match($('#focus').textContent,/持球/);
  assert.doesNotMatch($('#moments').textContent,/出手|接球/);
  choose($,p.players.find(player => player.label === 'C'));
  assert.match($('#focus').textContent,/未标/);
});

for (const [concept,depthYards,depthLabel] of [['go',40,'开球线前 33.5 码'],['screen',12,'开球线后 2 码']]) {
  test(`the player sees the measured ${concept} endpoint even when the requested depth differs`,async t=>{
    const p=makePlay(), x=p.players.find(player=>player.label==='X');
    const {play}=proposeEdit(p,[{kind:'route',playerId:x.id,concept,depthYards}]);
    const {$}=await open(t,[{...share,play}]);
    choose($,x);
    assert.ok($('#focus').textContent.includes(depthLabel),$('#focus').textContent);
    assert.ok(!$('#focus').textContent.includes(`${depthYards} 码`));
  });
}

test('a flag diagram retains the route concept without uncalibrated yards',async t=>{
  const p=makePlay({count:5}), x=p.players.find(player=>player.label==='X');
  const {play}=proposeEdit(p,[{kind:'route',playerId:x.id,concept:'go',depthYards:40}]);
  const {$}=await open(t,[{...share,play}]);
  choose($,x);
  assert.match($('#focus').textContent,/go/);
  assert.doesNotMatch($('#focus').textContent,/码|yd/);
});

test('duplicate positions are identified by alignment and accessible from the keyboard',async t => {
  const p = starterWorkspace().plays.find(p => p.book === 'defense');
  const cb = p.players.filter(p => p.label === 'CB');
  const {win,$} = await open(t,[{...share,play:p}]);
  const node = id => $('[data-player="' + id + '"]');
  assert.match(node(cb[0].id).getAttribute('aria-label'),/CB.*左/);
  assert.match(node(cb[1].id).getAttribute('aria-label'),/CB.*右/);
  node(cb[1].id).dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  assert.equal(win.document.activeElement,node(cb[1].id));
  assert.match($('#positions [aria-pressed=true]').textContent,/CB.*右/);
  assert.match($('#focus').textContent,/CB.*右.*未标/);
  $('#language').click();
  assert.match($('#positions [aria-pressed=true]').textContent,/CB.*R/);
});

test('a still alignment has no six-second empty playback, including optional-only paths',async t => {
  const p = makePlay();
  addRoute(p,'X',[[10,44]],'route',{optional:true});
  const {$} = await open(t,[{...share,play:p}]);
  assert.equal($('#controls').classList.contains('still'),true);
  assert.deepEqual(moments($),[]);
  choose($,p.players.find(player => player.label === 'X'));
  assert.match($('#focus').textContent,/备选/);
  assert.deepEqual(moments($),[]);
  assert.equal($('#practice').hidden,true);
});

test('slow motion, loop and backgrounding preserve the exact frame without auto-resume',async t => {
  const {win,$} = await open(t,[share]);
  let wall = 0, frame;
  t.mock.method(win.performance,'now',() => wall);
  t.mock.method(win,'requestAnimationFrame',draw => { frame = draw; return 1; });
  t.mock.method(win,'cancelAnimationFrame',() => { frame = null; });
  const at = () => Number($('#seek').value);
  $('#toggle').click();
  wall = 1000;
  assert.ok($('#speed'));
  $('#speed').click();
  assert.equal(at(),1);
  assert.equal($('#speed').getAttribute('aria-pressed'),'true');
  frame(wall = 3000);
  assert.equal(at(),2);
  $('#loop').click();
  assert.equal($('#loop').getAttribute('aria-pressed'),'true');
  frame(wall = 12000);
  assert.equal(at(),.5);
  wall = 12500;
  Object.defineProperty(win.document,'hidden',{configurable:true,value:true});
  win.document.dispatchEvent(new win.Event('visibilitychange'));
  assert.equal(at(),.75);
  assert.equal(frame,null);
  wall = 16000;
  Object.defineProperty(win.document,'hidden',{configurable:true,value:false});
  win.document.dispatchEvent(new win.Event('visibilitychange'));
  assert.equal(at(),.75);
  assert.equal(frame,null);
  $('#toggle').click();
  wall = 17000;
  win.dispatchEvent(new win.Event('pagehide'));
  assert.equal(at(),1.25);
  assert.equal(frame,null);
});

test('drawn blocking and passing actions keep the exact authored time, independent of the slider step',async t => {
  const p = starterWorkspace().plays[0];
  p.ball.passAt = 2.125;
  const {$} = await open(t,[{...share,play:p}]);
  choose($,p.players.find(player => player.label === 'LT'));
  assert.match($('#focus').textContent,/LT.*阻挡/);
  assert.deepEqual(moments($),[0,2,2.125,3]);
  $('#moments [data-at="2.125"] span').click();
  assert.equal($('#seek').step,'any');
  assert.equal($('#seek').value,'2.125');
  assert.match($('#time').textContent,/^2\.125 /);
  assert.equal($('#seek').getAttribute('aria-valuetext'),'2.125 秒');
});

test('a failed fullscreen request cannot lock the page after expiry',async t => {
  const {win,$} = await open(t,[share]);
  let reject;
  $('#stage').requestFullscreen = () => new Promise((_,fail) => { reject = fail; });
  $('#fullscreen').click();
  t.mock.method(Date,'now',() => Date.parse(share.expiresAt));
  win.dispatchEvent(new win.Event('pageshow'));
  reject(new Error('Unavailable'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal($('#stage').classList.contains('expanded'),false);
  assert.equal($('#status').dataset.state,'expired');
});

test('fallback fullscreen restores keyboard access to the page and returns focus on Escape',async t => {
  const {win,$} = await open(t,[share]);
  $('#stage').requestFullscreen = async () => { throw new Error('Unavailable'); };
  $('#fullscreen').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok($('#stage').classList.contains('expanded'));
  assert.equal($('header').inert,true);
  $('#all').focus();
  win.document.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape'}));
  assert.equal($('header').inert,false);
  assert.equal(win.document.activeElement,$('#fullscreen'));
});

test('a phone tap uses the closest player centre at the current frame, not the top SVG node',async t => {
  const {win,$} = await open(t,[share]);
  const svg = $('#field svg');
  svg.getScreenCTM = () => ({a:.36,b:0,c:0,d:.36,e:12,f:112});
  const [a,b] = svg.querySelectorAll('[data-player]');
  a.setAttribute('transform','translate(200 100)');
  b.setAttribute('transform','translate(260 100)');
  // 16 CSS pixels above A and 4 right, outside its painted symbol.
  b.dispatchEvent(new win.PointerEvent('click',{bubbles:true,pointerType:'touch',clientX:88,clientY:132}));
  assert.equal($('#positions [aria-pressed=true]').dataset.id,a.dataset.player);
});

test('segment rehearsal highlights release and holds the exact catch before looping in slow motion',async t => {
  const mesh = starterWorkspace().plays[0];
  const {win,$} = await open(t,[{...share,play:mesh}]);
  let wall = 0, frame;
  t.mock.method(win.performance,'now',() => wall);
  t.mock.method(win,'requestAnimationFrame',draw => { frame = draw; return 1; });
  t.mock.method(win,'cancelAnimationFrame',() => { frame = null; });
  const at = () => Number($('#seek').value);
  choose($,mesh.players.find(p => p.label === 'Y'));
  assert.equal($('#practice').hidden,false);
  assert.equal($('#segment-name').textContent,'QB 出手 → Y 接球');
  $('#speed').click();
  $('#repeat-segment').click();
  assert.equal(at(),2);
  assert.equal($('#clip').hidden,false);
  assert.equal($('#repeat-segment').getAttribute('aria-pressed'),'true');
  frame(wall = 1000);
  assert.equal(at(),2.5);
  assert.equal($('#moments [aria-current=true]').dataset.at,'2');
  $('#language').click();
  assert.equal($('#segment-name').textContent,'QB release → Y catch');
  assert.equal($('#segment').getAttribute('aria-label'),'Choose a practice segment');
  frame(wall = 2200);
  assert.equal(at(),3);
  assert.equal($('#moments [aria-current=true]').dataset.at,'3');
  frame(wall = 3000);
  assert.equal(at(),2.25);
  $('#toggle').click();
  assert.equal(frame,null);
  $('#replay').click();
  assert.equal(at(),2);
  frame(wall = 3500);
  $('#loop').click();
  assert.equal(at(),2.25);
  assert.equal($('#repeat-segment').getAttribute('aria-pressed'),'false');
  assert.equal($('#loop').getAttribute('aria-pressed'),'true');
  frame(wall = 5500);
  assert.equal(at(),3.25);
});

test('drill selection follows the player, preserves authored timing and clears on an outside seek or expiry',async t => {
  const mesh = starterWorkspace().plays[0];
  mesh.ball.passAt = 2.125;
  const {win,$} = await open(t,[{...share,play:mesh}]);
  choose($,mesh.players.find(p => p.label === 'Y'));
  $('#repeat-segment').click();
  assert.equal($('#seek').value,'2.125');
  $('#segment').selectedIndex = 0;
  $('#segment').dispatchEvent(new win.Event('change'));
  assert.equal($('#seek').value,'0.2');
  $('#toggle').click();
  $('#segment').selectedIndex = 2;
  $('#segment').dispatchEvent(new win.Event('change'));
  assert.equal($('#seek').value,'3');
  assert.equal($('#toggle').getAttribute('aria-label'),'播放');
  $('#moments [data-at="2.125"]').click();
  assert.equal($('#clip').hidden,true);
  assert.equal($('#seek').value,'2.125');
  $('#repeat-segment').click();
  $('#all').click();
  assert.equal($('#clip').hidden,true);
  assert.equal($('#toggle').getAttribute('aria-label'),'播放');
  $('#repeat-segment').click();
  t.mock.method(Date,'now',() => Date.parse(share.expiresAt));
  win.dispatchEvent(new win.Event('pageshow'));
  assert.equal($('#segment').options.length,0);
  assert.equal($('#segment-name').textContent,'');
  assert.equal($('#practice').hidden,true);
  assert.equal($('#clip').hidden,true);
});

test('a pause between frames shows a compact clock and leaves the field at the sampled instant',async t => {
  const {win,$} = await open(t,[share]);
  let wall = 0;
  t.mock.method(win.performance,'now',() => wall);
  $('#toggle').click();
  wall = 234.756;
  $('#toggle').click();
  assert.match($('#time').textContent,/^0\.23 /);
  assert.ok(Math.abs(Number($('#seek').value)-.234756) < 1e-8);
});

test('an image-only share keeps image semantics and offers no position or playback cues',async t => {
  const p = makePlay();
  p.players = [];
  p.ball.holderId = '';
  p.reference = {
    provider:'huddle.gg', team:'demo', game:'Madden 25', catalogId:'demo-12345678901234567890',
    image:'data/huddle-art/12345678901234567890.jpg', sourceUrl:'https://huddle.gg/25/playbooks/demo-off/gun/mesh/'
  };
  const {$} = await open(t,[{...share,play:p}]);
  assert.equal($('#field svg').getAttribute('role'),'img');
  assert.ok($('#controls').classList.contains('still'));
  assert.ok($('#roles').hidden);
  assert.ok($('#review').hidden);
  assert.deepEqual(moments($),[]);
});

test('the same instant from a decimal route end and an authored catch has one button',async t => {
  const p = makePlay();
  const x = p.players.find(player => player.label === 'X');
  addRoute(p,'X',[[12,64]],'route',{delay:.1,duration:.2});
  Object.assign(p.ball,{receiverId:x.id,passAt:.15,arriveAt:.3});
  const {$} = await open(t,[{...share,play:p}]);
  choose($,x);
  assert.deepEqual(moments($),[.1,.15,.3]);
  assert.match($('#moments [data-at="0.3"]').textContent,/路线终点.*X 接球/);
});
