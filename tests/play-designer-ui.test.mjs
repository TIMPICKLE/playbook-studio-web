import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { openPlayDesigner } from '../web/play-designer.js';
import { clearModelCredential } from '../web/model-connection.js';

function fixture(t,overrides={}) {
  const win = new Window({url:'https://local.test/editor/index.html'});
  const restore = [];
  for (const name of ['window','document','localStorage']) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,value:win[name]});
    restore.push(()=>previous ? Object.defineProperty(globalThis,name,previous) : delete globalThis[name]);
  }
  const commits = [], requests = [];
  const designer = openPlayDesigner({
    initial:{instruction:'5v5 quick pass'},guard(){},workspace:()=>({id:'sample',revision:2}),
    commit:(play,ai)=>commits.push({play,ai}),
    async generate(input) {
      requests.push(input);
      const playerId = input.board.play.players.find(p=>p.label==='X').id;
      return {kind:'edit',operations:requests.length===1
        ? [{kind:'route',playerId,concept:'slant',depthYards:5},{kind:'play_update',patch:{title:'Slant',notes:'<img src=missing>'}}]
        : [{kind:'timing',playerId,delay:0.3,duration:3}]};
    },...overrides,
  });
  t.after(async()=>{
    try { designer.close(); clearModelCredential(); await win.happyDOM.abort(); }
    finally { for (const reset of restore) reset(); }
  });
  const q=s=>win.document.querySelector(s);
  const click=name=>q(`[data-pd="${name}"]`).click();
  function configure(){
    q('#pd-key').value='mock-credential-only';
    click('connect');
  }
  return {win,commits,requests,q,click,configure};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('browser Back asks before abandoning a generated version and reload warns only for unsaved work',async t=>{
  const {win,q,click,configure,commits}=fixture(t);
  const leave=()=>win.dispatchEvent(new win.Event('beforeunload',{cancelable:true}));
  assert.equal(leave(),true);
  configure();click('generate');await tick();
  assert.equal(leave(),false);
  let allow=false;
  win.confirm=()=>allow;
  win.dispatchEvent(new win.Event('popstate'));
  assert.match(q('.pd-meta strong').textContent,/V1/);
  allow=true;
  win.dispatchEvent(new win.Event('popstate'));
  assert.equal(q('.play-designer'),null);
  assert.equal(leave(),true);
  assert.equal(commits.length,0);
});

test('design dialog keeps model settings in memory, iterates on the preview and commits one reviewed play',async t=>{
  const {q,click,requests,commits,configure,win}=fixture(t);
  assert.equal(q('#pd-count').value,'5');
  assert.equal(q('[data-pd=save]').disabled,true);
  click('generate');
  assert.equal(requests.length,0);
  assert.ok(q('.pd-settings').open);
  configure();
  click('generate');await tick();
  assert.equal(requests.length,1);
  assert.equal(requests[0].designDraft,true);
  assert.equal(requests[0].editor,undefined);
  assert.equal(requests[0].board.play.routes.length,0);
  assert.equal(q('#pd-title').value,'Slant');
  assert.equal(q('.pd-notes img'),null);
  assert.match(q('.pd-notes').textContent,/img/);
  assert.doesNotMatch(win.localStorage.getItem('playbook-studio:model-connection:v1'),/mock-credential-only/);
  q('#pd-prompt').value='Start X later';
  click('generate');await tick();
  assert.equal(requests[1].board.play.routes.length,1);
  assert.equal(requests[1].previous.length,1);
  assert.match(q('.pd-meta strong').textContent,/V2/);
  click('undo');
  assert.match(q('.pd-meta strong').textContent,/V1/);
  assert.equal(q('#pd-prompt').value,'Start X later');
  assert.equal(commits.length,0);
  click('save');click('save');await tick();
  assert.equal(commits.length,1);
  assert.equal(commits[0].play.routes[0].delay,0);
  assert.equal(commits[0].ai,true);
  assert.equal(q('.play-designer'),null);
});

test('a generated alignment keeps its own name and undo returns to the original front', async t => {
  const {q,click,configure,commits} = fixture(t,{
    initial:{instruction:'自定义防守',count:11,book:'defense',formation:'3–4'},
    async generate({board}) {
      const players = board.play.players.map(({label,x,y},i)=>({label,x:i ? x : x-3,y}));
      return {kind:'edit',operations:[{kind:'defense_formation',mode:'reset',alignment:{name:'Spike front',players}}]};
    },
  });
  configure();
  click('generate');
  await tick();
  assert.equal(q('#pd-formation').value,'Spike front');
  assert.match(q('.pd-meta span').textContent,/11v11 · Spike front/);
  click('undo');
  assert.equal(q('#pd-formation').value,'3–4');
  assert.equal(commits.length,0);
});

test('cancelled generation cannot replace a later version and failures preserve the prompt and preview',async t=>{
  let finish, signal, n=0;
  const {q,click,configure,commits}=fixture(t,{async generate(input){
    if (++n===1) {
      signal=input.signal;
      return new Promise(resolve=>{finish=resolve;});
    }
    if(n===2) throw Error('Temporary failure');
    return {kind:'edit',operations:[{kind:'play_update',patch:{title:'Updated'}}]};
  }});
  configure();click('generate');click('generate');
  assert.ok(signal.aborted);
  click('generate');await tick();
  assert.equal(q('.pd-status').textContent,'Temporary failure');
  assert.equal(q('#pd-prompt').value,'5v5 quick pass');
  click('generate');await tick();
  finish({kind:'edit',operations:[{kind:'play_update',patch:{title:'Stale'}}]});await tick();
  assert.equal(q('#pd-title').value,'Updated');
  assert.equal(commits.length,0);
});

test('local example rehearses without inference, refuses stale access and can be dismissed without a write',async t=>{
  let allowed=true;
  const {q,click,requests,commits}=fixture(t,{initial:{example:'flag'},guard(){if(!allowed)throw Error('Access changed');}});
  click('play');click('play');
  assert.equal(requests.length,0);
  allowed=false;click('save');await tick();
  assert.match(q('.pd-status').textContent,/Access changed/);
  click('close');
  assert.equal(q('.play-designer'),null);
  assert.equal(commits.length,0);
});

test('a coach can inspect a draft pass and bring the measurement into a revision without sending it',t=>{
  const {q,requests,commits,win} = fixture(t,{initial:{example:'flag',instruction:'先看左边'}});
  const pass = q('[data-pd-moment=pass]');
  assert.ok(pass);
  pass.click();
  assert.equal(Number(q('.pd-transport input').value),1.8);
  assert.equal(pass.getAttribute('aria-pressed'),'true');
  assert.match(q('.pd-inspect').textContent,/1\.1/);
  q('[data-pd=ask]').click();
  assert.equal(q('.play-designer').dataset.view,'create');
  assert.match(q('#pd-prompt').value,/先看左边[\s\S]*QB[\s\S]*1\.8/);
  assert.equal(requests.length,0);
  assert.equal(commits.length,0);
  q('#pd-source').value='';
  q('#pd-source').dispatchEvent(new win.Event('change'));
  assert.equal(q('[data-pd-moment=pass]'),null);
  assert.equal(q('.pd-inspect').hidden,true);
  assert.equal(q('#pd-prompt').value,'先看左边');
});

test('protects manual notes and a renamed play before generation, even when switching examples',t=>{
  const {win,q,click}=fixture(t);
  let prompts=0;
  win.confirm=()=>{ prompts++;return false; };
  const leave=()=>win.dispatchEvent(new win.Event('beforeunload',{cancelable:true}));
  q('#pd-prompt').value='Use a late crossing route';
  q('dialog').dispatchEvent(new win.Event('cancel',{cancelable:true}));
  assert.equal(q('#pd-prompt').value,'Use a late crossing route');
  assert.equal(leave(),false);
  q('#pd-prompt').value='5v5 quick pass';
  assert.equal(leave(),true);
  q('#pd-title').value='Thursday install';
  q('#pd-source').value='flag';
  q('#pd-source').dispatchEvent(new win.Event('change'));
  assert.equal(q('#pd-title').value,'Thursday install');
  click('close');
  assert.ok(q('dialog'));
  assert.equal(prompts,2);
  assert.equal(leave(),false);
});

test('closing an in-flight first draft requires confirmation and aborts only on acceptance',t=>{
  let signal;
  const {win,click,configure,q}=fixture(t,{generate:input=>{
    signal=input.signal;
    return new Promise(()=>{});
  }});
  configure();click('generate');
  win.confirm=()=>false;
  win.dispatchEvent(new win.Event('popstate'));
  assert.equal(signal.aborted,false);
  win.confirm=()=>true;
  click('close');
  assert.equal(signal.aborted,true);
  assert.equal(q('dialog'),null);
});

test('changing speed preserves the clock on a local preview and leaves the source untouched',t=>{
  const {q,win,click,requests,commits}=fixture(t,{initial:{example:'flag'}});
  const speed=q('#pd-speed'), range=q('.pd-transport input');
  assert.equal(speed.value,'1');
  range.value='1.25';
  range.dispatchEvent(new win.Event('input'));
  click('play');
  speed.value='0.5';
  speed.dispatchEvent(new win.Event('change'));
  assert.ok(Number(range.value)>=1.25);
  click('play');
  assert.equal(q('.pd-transport').hidden,false);
  assert.equal(requests.length+commits.length,0);
});

test('moment focus marks only the relevant athletes, and prompt starters append without sending',t=>{
  const {win,q,requests}=fixture(t,{initial:{example:'flag',instruction:'Check right'}});
  const cue=q('.pd-cues button');
  cue.click(); cue.click();
  assert.deepEqual(q('#pd-prompt').value.split('\n'),['Check right',cue.title]);
  q('[data-pd-moment=pass]').click();
  const field=q('.pd-pitch');
  assert.equal(field.querySelectorAll('.pd-ring').length,2);
  assert.equal(field.querySelectorAll('[data-player].pd-dim').length,3);
  const range=q('.pd-transport input');
  range.value='0';
  range.dispatchEvent(new win.Event('input'));
  assert.equal(field.querySelector('.pd-ring,.pd-dim,.pd-focus'),null);
  assert.equal(requests.length,0);
});
