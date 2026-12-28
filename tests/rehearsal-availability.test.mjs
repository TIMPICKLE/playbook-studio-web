import test from 'node:test';
import assert from 'node:assert/strict';
import { makePlay, starterWorkspace } from '../web/model.js';
import { editor } from './helpers/coach-film-editor.mjs';

const progress = f => JSON.parse(f.win.localStorage.getItem('playbook-ui-progress:v1:local') || '{}');

test('an alignment with only optional routes never starts empty playback or marks rehearsal complete',async t=>{
  const seed=starterWorkspace(), play=seed.plays[0];
  play.routes=play.routes.filter(r=>r.kind==='route');
  for(const route of play.routes) route.optional=true;
  play.ball.receiverId='';
  const f=await editor(t,{seed,device:'iphone',locale:'en'});
  f.action('play');
  assert.match(f.node('#toast').textContent,/primary route/);
  assert.equal(f.node('#field').classList.contains('is-running'),false);
  assert.ok(!progress(f).rehearsed);
  assert.equal(f.node('.play-more-menu [data-action="switch-language"]').textContent.trim(),'简体中文');
});

test('switching into a static play cannot show a completed rehearsal and adding a pass restores the controls',async t=>{
  const seed=starterWorkspace(), blank=makePlay();
  seed.plays.push(blank);
  const f=await editor(t,{seed,locale:'en'});
  f.action('rehearse-mode');
  f.action('choose:'+blank.id);
  f.action('rehearse-mode');
  const controls=['#timeline','#speed','.playback [data-action="reset"]','.playback [data-action="loop"]'];
  for (const selector of controls) assert.ok(f.node(selector).disabled,selector);
  assert.equal(f.node('#timeline').max,'0');
  f.change('#timeline',6);
  assert.equal(Number(f.node('#timeline').value),0);
  assert.equal(f.node('#playback-phase').textContent,'Static alignment');
  assert.equal(f.node('.editor-mode [data-action="rehearse-mode"]').getAttribute('aria-pressed'),'false');
  assert.doesNotMatch(f.node('#field-context').textContent,/complete|replay/i);
  assert.ok(!progress(f).rehearsed);
  f.change('[data-ball="receiverId"]',blank.players.find(p=>p.label==='X').id);
  for (const selector of controls) assert.ok(!f.node(selector).disabled,selector);
  f.action('play');
  assert.equal(progress(f).rehearsed,true);
  assert.ok(f.node('#field').classList.contains('is-running'));
});

test('one confirmed assistant request can finish the first route and rehearse the resulting play',async t=>{
  const seed=starterWorkspace();
  seed.plays=[makePlay()];
  const actions=[{kind:'draft_action',action:'finish'},{kind:'playback_set',playing:true}];
  const steps=[
    ['read_editor',{}],
    ['preview_actions',{actions}],
    ['submit_result',{result:{kind:'editor',summary:'Finish and play',actions}}]
  ];
  const fetchImpl=async (_,options)=>{
    const round=JSON.parse(options.body).messages.filter(message=>message.role==='tool').length;
    const [name,args]=steps[round];
    const call={id:'draft-'+round,type:'function',function:{name,arguments:JSON.stringify(args)}};
    return Response.json({choices:[{message:{role:'assistant',content:null,tool_calls:[call]}}]});
  };
  const f=await editor(t,{seed,fetchImpl,locale:'en'});
  f.key(f.node('#field [data-player]'),'Enter');
  f.action('tool:route');
  f.node('#field svg').getBoundingClientRect=()=>({left:0,top:0,width:1000,height:800});
  f.node('#field').dispatchEvent(new f.win.PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:1,clientX:405,clientY:195}));
  assert.ok(!f.node('[data-action="finish-route"]').disabled);
  f.click('[data-ba="open"]');
  f.click('[data-ba="settings"]');
  f.node('[data-ba-key]').value='local-test-key';
  f.click('[data-ba="done"]');
  const prompt=f.node('[data-ba-prompt]');
  prompt.value='Finish this route and play it';
  f.emit(prompt,'input');
  f.click('[data-ba="send"]');
  await f.waitFor('[data-ba="apply"]');
  assert.equal(f.node('#field').classList.contains('is-running'),false);
  assert.ok(!f.node('[data-action="finish-route"]').disabled,'the draft must survive until confirmation');
  assert.match(f.node('.ba-output').textContent,/Finish drawing/);
  f.click('[data-ba="apply"]');
  await f.waitFor('#field.is-running');
  assert.ok(!f.node('#timeline').disabled);
  assert.equal(f.node('#field').querySelectorAll('[data-route]').length,1);
  assert.equal(progress(f).routeAdded,true);
  assert.equal(progress(f).rehearsed,true);
});
