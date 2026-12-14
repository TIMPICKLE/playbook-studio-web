import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';
import { makePlay, addRoute } from '../web/model.js';

const play = makePlay({title:'Trips <strong>Flood</strong>'});
addRoute(play, play.players[0].label, [[40, 14]]);
const share = {play, access:'public', createdAt:play.createdAt, expiresAt:new Date(Date.now()+86400000).toISOString()};

async function open(t, responses, hash = '#abc_X-1') {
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
  $('#toggle').click();
  t.mock.method(Date,'now',() => Date.parse(share.expiresAt));
  win.dispatchEvent(new win.Event('pageshow'));
  assert.equal($('#status').dataset.state,'expired');
  assert.equal($('#field svg'),null);
});
