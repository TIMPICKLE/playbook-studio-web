import test from 'node:test';
import assert from 'node:assert/strict';
import { starterWorkspace, decodeWorkspace } from '../web/model.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { editor } from './helpers/coach-film-editor.mjs';

const lead = name => starterWorkspace().plays.find(p=>p.title.startsWith(name));
const id = (play,label)=>play.players.find(p=>p.label===label).id;
const delay = 'Y 改成 8 码 dig，晚启动 4 秒';
const original = lead('Mesh');
const delayed = structuredClone(original);
delayed.routes.find(r=>r.playerId===delayed.ball.receiverId).delay=4.2;
const issue = '[data-check=catch-before-start]';
const count = (text,part)=>text.split(part).length-1;

async function open(t,play,{device,locale='zh-CN',others=[]}={}) {
  const seed=starterWorkspace();seed.plays=[play,...others];
  const f=await editor(t,{seed,locale,device,reduced:true});
  const button=action=>f.node('[data-ba="'+action+'"]');
  const setDraft=value=>{const prompt=f.node('[data-ba-prompt]');prompt.value=value;f.emit(prompt,'input');};
  button('open').click();
  return {...f,button,setDraft,
    read:()=>decodeWorkspace(f.raw()).plays[0],
    async send(value) {
      if (value) setDraft(value);
      button('send').click();
      await f.waitFor('[data-ba-prompt]:not([readonly])');
    },
  };
}
test('checking the committed board offers an actionable, read-only catch frame and a separate editable draft',async t=>{
  const f=await open(t,delayed);
  const before=f.raw();
  await f.send('校验战术');
  assert.ok(f.q(issue),'current play has the same controls as its preview');
  assert.equal(f.q('[data-ba=apply]'),null);
  assert.equal(count(f.node('.ba-output').textContent,'早到 1.2 秒'),1);
  f.node(issue+' [data-ba=check-focus]').click();
  assert.equal(f.doc.querySelectorAll('.assistant-highlights [data-player]').length,2);
  assert.equal(Number(f.node('#timeline').value),3);
  f.node(issue+' [data-ba=check-adjust]').click();
  assert.equal(f.node('[data-ba-prompt]').value,'传给 Y，4.2 秒出手、5.2 秒到达');
  assert.equal(before,f.raw());
  await f.send();
  assert.ok(f.q('[data-ba=apply]'));
  assert.equal(f.q(issue),null);
  assert.equal(before,f.raw());
  f.button('apply').click();
  await f.waitFor('[data-ba=undo]');
  assert.equal(f.read().ball.arriveAt,5.2);
  f.button('undo').click();
  assert.equal(f.read().ball.arriveAt,3);
});
test('the shortcut never sends an unfinished prompt or requires a model, even on a clean diagram',async t=>{
  const f=await open(t,lead('Four Verticals'),{locale:'en'});
  const before=f.raw();
  f.setDraft('Do not send this unfinished draft');
  f.button('play-check').click();
  await f.waitFor('[data-ba-prompt]:not([readonly])');
  assert.equal(f.node('[data-ba-prompt]').value,'Do not send this unfinished draft');
  assert.ok(f.node('.ba-checks').open);
  assert.equal(f.q('[data-ba=apply]'),null);
  assert.ok(f.node('.ba-config').hidden);
  assert.equal(f.raw(),before);
});
test('rechecking a preview shows one report; returning from a phone freeze restores the exact control',async t=>{
  const f=await open(t,original,{device:'iphone'});
  f.win.happyDOM.setWindowSize({width:390,height:844});
  f.win.dispatchEvent(new f.win.Event('resize'));
  await f.send(delay);
  await f.send('校验战术');
  assert.equal(count(f.node('.ba-output').textContent,'早到 1.2 秒'),1);
  const focus=f.node(issue+' [data-ba=check-focus]');
  focus.focus();focus.click();
  assert.ok(f.q('.ba-review-moment'));
  assert.match(f.button('expand').textContent,/返回校验/);
  f.button('expand').click();
  assert.ok(f.doc.activeElement===f.node(issue+' [data-ba=check-focus]'));
  f.node('.ba-checks').open=false;
  f.button('compare').click();
  assert.equal(f.node('.ba-checks').open,false,'comparison does not reopen warnings');
});
function withBlocks(sample=lead('Flood')) {
  const front=proposeEdit(sample,[{kind:'defense_formation',mode:'add',formation:'3-4'}]).play;
  return proposeEdit(front,['LT','LG'].map((label,i)=>({
    kind:'block',playerId:id(front,label),targetIds:[id(front,i?'NT':'LE')],
  }))).play;
}
test('two lost matchups can be previewed together without silently applying a partial selection',async t=>{
  const source=withBlocks(), f=await open(t,source);
  const before=f.raw();
  await f.send('重设防守阵型 4-3');
  const picks=()=>[...f.doc.querySelectorAll('[data-check=block-target] select')];
  assert.equal(picks().length,2);
  const targets=picks().map((s,i)=>s.options[i+1].value);
  const choose=(index,value)=>{const s=picks()[index];s.value=value;f.emit(s,'change');};
  choose(0,targets[0]);
  assert.ok(!f.q('[data-ba=apply]') || f.q('[data-ba=apply]').disabled);
  choose(1,targets[1]);
  assert.deepEqual(picks().map(p=>p.value),targets);
  f.button('check-target').click();
  assert.equal(picks().length,0);
  assert.equal(f.doc.querySelectorAll('[data-ba-group]').length,2);
  assert.equal(f.raw(),before);
  f.button('apply').click();await f.waitFor('[data-ba=undo]');
  const applied=f.read();
  for (const [i,label] of ['LT','LG'].entries())
    assert.deepEqual(applied.routes.find(r=>r.playerId===id(source,label)).blockTargets,[targets[i]]);
  f.button('undo').click();
  for(const label of ['LT','LG']) {
    const find=board=>board.routes.find(r=>r.playerId===id(source,label)).blockTargets;
    assert.deepEqual(find(f.read()),find(source));
  }
});

test('the visible summary precedes automatic checks; explicit checks take priority and are never duplicated',async t=>{
  const f=await open(t,original);
  await f.send(delay);
  const order=()=>[...f.node('.ba-output').children].map(node=>node.className);
  assert.ok(order().indexOf('ba-changes')<order().findIndex(n=>n.includes('ba-checks')));
  f.node('.ba-checks').open=false;
  f.button('jump-check').click();
  assert.equal(f.node('.ba-checks').open,true);
  assert.ok(f.doc.activeElement===f.node('.ba-checks summary'));
  await f.send('校验战术');
  assert.equal(f.doc.querySelectorAll('.ba-checks').length,1);
  assert.equal(f.q('[data-ba=jump-check]'),null);
  assert.ok(order().findIndex(n=>n.includes('ba-checks'))<order().indexOf('ba-changes'));
  assert.equal(f.q('.ba-answer'),null);
});

test('a phone can inspect selected matchups on the field, return, clear and preview without losing the selection',async t=>{
  const f=await open(t,withBlocks(),{device:'iphone'});
  const before=f.raw();
  await f.send('重设防守阵型 4-3');
  const pick=()=>{
    const selection=f.node('[data-check=block-target] select');
    const target=selection.options[1].value;
    selection.value=target;f.emit(selection,'change');
    return target;
  };
  const target=pick();
  f.button('view-board').click();
  assert.ok(f.q('.ba-panel.ba-collapsed'));
  assert.ok(f.doc.activeElement===f.button('jump-matchups'));
  assert.equal(f.doc.querySelectorAll('.assistant-highlights [data-player]').length,2);
  f.button('jump-matchups').click();
  assert.equal(f.q('.ba-panel.ba-collapsed'),null);
  assert.ok(f.doc.activeElement===f.node('[data-check=block-target] select'));
  assert.equal(f.doc.activeElement.value,target);
  f.button('view-board').click();
  f.button('clear-matchups').click();
  assert.equal(f.q('.ba-panel.ba-collapsed'),null);
  assert.equal(f.node('[data-check=block-target] select').value,'');
  assert.ok(f.button('apply'));
  pick();
  f.button('view-board').click();
  f.button('check-target').click();
  assert.equal(f.q('.ba-panel.ba-collapsed'),null);
  assert.ok(f.q('[data-ba-group="1"]'));
  assert.equal(f.raw(),before);
});
test('repairing a committed diagram keeps free legs, supports one-pass review and has a single undo',async t=>{
  const front=proposeEdit(lead('Flood'),[{kind:'defense_formation',mode:'add',formation:'3-4'}]).play;
  const blocked=proposeEdit(front,[{kind:'block',playerId:id(front,'LT'),targetIds:[id(front,'LE'),id(front,'NT')]}]).play;
  const play=proposeEdit(blocked,[{kind:'defense_formation',mode:'reset',formation:'4-3'}]).play;
  const block=p=>p.routes.find(r=>r.playerId===id(front,'LT'));
  const path=block(play);
  path.points.splice(2,0,{x:21,y:59});
  path.blockTargets.splice(1,0,null);
  path.lostContacts[1].index=2;
  const f=await open(t,play);
  const before=f.raw();
  await f.send('校验战术');
  const choices=()=>[...f.doc.querySelectorAll('[data-check=block-target] select')];
  assert.equal(choices().length,2);
  const choose=index=>{
    const select=choices()[index], target=select.options[1].value;
    select.value=target;f.emit(select,'change');
    return target;
  };
  const first=choose(0);
  assert.ok(![...choices()[1].options].some(option=>option.value===first));
  const second=choose(1);
  assert.notEqual(second,first);
  f.button('check-target').click();
  assert.equal(choices().length,0);
  assert.equal(f.raw(),before);
  f.button('apply').click();
  await f.waitFor('[data-ba=undo]');
  assert.deepEqual(block(f.read()).blockTargets,[first,null,second]);
  assert.equal(block(f.read()).lostContacts,undefined);
  assert.deepEqual(block(f.read()).points[2],{x:21,y:59});
  f.button('undo').click();
  assert.deepEqual(block(f.read()),path);
});

function selectFirst(f,index=0) {
  const select=f.doc.querySelectorAll('[data-check=block-target] select')[index];
  const target=select.options[1].value;
  select.value=target;f.emit(select,'change');
  return target;
}
test('unpreviewed matchups follow their play across suspension and are restored only after a new preview',async t=>{
  const source=withBlocks(), second=lead('Four Verticals');
  const f=await open(t,source,{others:[second]});
  await f.send('重设防守阵型 4-3');
  const target=selectFirst(f);
  const visit=play=>{
    f.button('close').click();
    f.action('choose:'+play.id);
    f.button('open').click();
  };
  visit(second);
  assert.ok(!f.q('[data-ba=check-target]'));
  assert.ok(!f.q('[data-ba=apply]'));
  visit(source);
  assert.ok(!f.q('[data-ba=check-target]'));
  assert.match(f.button('apply').textContent,/预览/);
  f.button('apply').click();
  await f.waitFor('[data-check=block-target] select');
  assert.equal(f.node('[data-check=block-target] select').value,target);
  assert.ok(f.q('[data-ba=check-target]'));
  assert.ok(!f.q('[data-ba=apply]'));
  assert.deepEqual(f.read().routes,source.routes);
});
test('a kept check leaves no pending warning on the heading, and an explicit check can reopen it',async t=>{
  const f=await open(t,original);
  await f.send(delay);
  f.button('check-keep').click();
  assert.equal(f.node('.ba-checks').open,false);
  assert.doesNotMatch(f.node('.ba-staged-title').textContent,/待核对/);
  assert.match(f.node('.ba-checks summary').textContent,/已保留/);
  await f.send('校验战术');
  assert.equal(f.node('.ba-checks').open,true);
  assert.match(f.node('.ba-checks summary').textContent,/待核对/);
});
test('clearing hidden picks reopens the report and returns focus to an actionable control',async t=>{
  const f=await open(t,withBlocks());
  await f.send('重设防守阵型 4-3');
  selectFirst(f);
  f.node('.ba-checks').open=false;
  f.button('clear-matchups').click();
  assert.equal(f.node('.ba-checks').open,true);
  assert.ok(f.doc.activeElement===f.node('[data-check=block-target] select'));
  assert.equal(f.doc.activeElement.value,'');
});
test('committed matchup drafts alone still trigger a leave warning on a different play',async t=>{
  const second=lead('Four Verticals');
  const source=proposeEdit(withBlocks(),[{kind:'defense_formation',mode:'reset',formation:'4-3'}]).play;
  const f=await open(t,source,{others:[second],locale:'en'});
  await f.send('Check this play');
  const target=selectFirst(f);
  f.button('close').click();
  f.action('choose:'+second.id);
  assert.match(f.node('.editor-status').textContent,/AI drafts on other plays/);
  f.action('choose:'+source.id);
  f.button('open').click();
  assert.equal(f.node('[data-check=block-target] select').value,target);
});

test('an unchanged current play can be checked twice without expiring a matching draft',async t=>{
  const f=await open(t,delayed);
  const check=async()=>{
    f.button('play-check').click();
    await f.waitFor('[data-ba-prompt]:not([readonly])');
  };
  await check();
  f.node(issue+' [data-ba=check-adjust]').click();
  const text=f.node('[data-ba-prompt]').value;
  await check();
  assert.equal(f.node('[data-ba-prompt]').value,text);
  await f.send();
  assert.ok(f.q('[data-ba=apply]'));
  assert.ok(!f.q(issue));
  assert.equal(f.read().ball.arriveAt,3);
});

test('long checks page through the entire report, keeping choices across pages and a keyboard route back',async t=>{
  const front=proposeEdit(lead('Flood'),[{kind:'defense_formation',mode:'add',formation:'3-4'}]).play;
  const defense=front.players.filter(p=>p.side==='defense');
  const players=front.players.filter(p=>p.side==='offense' && p.label!=='QB').slice(0,9);
  const blocked=proposeEdit(front,players.map((p,i)=>({kind:'block',playerId:p.id,targetIds:[defense[i].id]}))).play;
  const f=await open(t,blocked);
  await f.send('重设防守阵型 4-3');
  const selects=()=>[...f.doc.querySelectorAll('[data-check=block-target] select')];
  assert.ok(selects().length>0 && selects().length<players.length);
  const first=selectFirst(f);
  f.button('check-next').click();
  assert.ok(selects().length && selects()[0].value==='');
  assert.ok(f.doc.activeElement===f.node('.ba-checks summary'));
  f.button('jump-matchups').click();
  assert.equal(selects()[0].value,first);
  assert.ok(f.doc.activeElement===selects()[0]);
  f.button('check-next').click();
  selectFirst(f);
  f.button('check-prev').click();
  assert.equal(selects()[0].value,first);
  assert.match(f.button('jump-matchups').textContent,/2/);
  f.button('check-target').click();
  assert.match(f.node('.ba-checks summary').textContent,/7 项待核对/);
  assert.ok(f.q('[data-ba=apply]'));
});

test('a static preview after a catch inspection realigns the field, actors and rings to one time',async t=>{
  const play=withBlocks(delayed), f=await open(t,play,{device:'iphone'});
  const fieldActor=()=>f.node('#field .pitch-stage > svg:not(.assistant-preview):not(.assistant-highlights) [data-player="'+id(play,'LT')+'"]');
  const start=fieldActor().getAttribute('transform');
  await f.send('校验战术');
  f.node('[data-check=pass] [data-ba=check-focus]').click();
  assert.ok(Number(f.node('#timeline').value)>0);
  assert.notEqual(fieldActor().getAttribute('transform'),start);
  if (f.q('.ba-review-moment')) f.button('expand').click();
  await f.send('重设防守阵型 4-3');
  selectFirst(f);
  f.button('view-board').click();
  const ring=f.node('.assistant-highlights [data-player="'+id(play,'LT')+'"]');
  assert.ok(f.q('.assistant-highlights .assistant-matchups line'));
  assert.equal(ring.getAttribute('transform'),fieldActor().getAttribute('transform'));
  assert.equal(fieldActor().getAttribute('transform'),start);
  assert.equal(Number(f.node('#timeline').value),0);
});

test('a field layout refresh does not close the selected matchup view on a saved play',async t=>{
  const play=proposeEdit(withBlocks(),[{kind:'defense_formation',mode:'reset',formation:'4-3'}]).play;
  const f=await open(t,play,{device:'iphone'});
  await f.send('校验战术');
  const target=selectFirst(f);
  f.button('view-board').click();
  f.win.dispatchEvent(new f.win.Event('resize'));
  assert.ok(f.q('.ba-panel.ba-collapsed'));
  f.button('jump-matchups').click();
  assert.equal(f.node('[data-check=block-target] select').value,target);
});
test('leaving a preview cannot trap a pending matchup behind an unusable preview button',async t=>{
  const f=await open(t,withBlocks());
  await f.send('重设防守阵型 4-3');
  const target=selectFirst(f),before=f.raw();
  f.action('reset');
  assert.ok(!f.q('.assistant-preview'));
  assert.ok(!f.q('[data-ba=check-target]'));
  assert.match(f.button('apply').textContent,/预览/);
  f.button('apply').click();
  await f.waitFor('[data-check=block-target] select');
  assert.equal(f.node('[data-check=block-target] select').value,target);
  assert.ok(f.q('[data-ba=check-target]'));
  assert.equal(before,f.raw());
});
