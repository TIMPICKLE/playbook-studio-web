import test from 'node:test';
import assert from 'node:assert/strict';
import { starterWorkspace, decodeWorkspace } from '../web/model.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { editor } from './helpers/coach-film-editor.mjs';

async function session(t,play) {
  const seed = starterWorkspace();
  seed.plays = [play];
  const f = await editor(t,{seed,locale:'zh-CN',reduced:true});
  const button = action => f.node('[data-ba="'+action+'"]');
  button('open').click();
  return {...f,button,read:()=>decodeWorkspace(f.raw()).plays[0],async send(text) {
    const prompt = f.node('[data-ba-prompt]');
    if (text) { prompt.value=text; f.emit(prompt,'input'); }
    button('send').click();
    await f.waitFor('[data-ba-prompt]:not([readonly])');
    await f.waitFor('.ba-checks');
  }};
}

test('coach can freeze the early catch, keep it or draft a timing change without applying',async t=>{
  const f = await session(t,starterWorkspace().plays.find(p=>p.title.startsWith('Mesh')));
  const before = f.raw();
  await f.send('Y 改成 8 码 dig，晚启动 4 秒');
  const issue = '[data-check="catch-before-start"]';
  assert.match(f.node(issue).textContent,/早到 1.2 秒/);
  f.node(issue+' [data-ba=check-focus]').click();
  assert.match(f.node('.assistant-rehearsal-time').textContent,/3.0/);
  assert.equal(f.doc.querySelectorAll('.assistant-highlights [data-player]').length,2);
  f.node('.assistant-rehearsal-play').click();
  assert.equal(f.doc.querySelectorAll('.assistant-highlights [data-player]').length,2);
  f.node('.assistant-rehearsal-play').click();
  f.button('check-keep').click();
  assert.equal(f.node('.ba-checks').open,false);
  assert.equal(f.raw(),before);
  f.node('.ba-checks').open = true;
  f.node(issue+' [data-ba=check-adjust]').click();
  assert.equal(f.node('[data-ba-prompt]').value,'传给 Y，4.2 秒出手、5.2 秒到达');
  await f.send();
  assert.equal(f.q(issue),null);
  assert.match(f.node('[data-check=pass]').textContent,/5.2 秒到达/);
  const group = f.node('[data-ba-group="1"]');
  group.checked=false; f.emit(group,'change');
  assert.equal(f.q('.ba-checks'),null);
  f.button('update-groups').click();
  await f.waitFor(issue);
  f.node(issue+' [data-ba=check-adjust]').click();
  f.button('discard').click();
  f.button('send').click();
  assert.equal(f.q('.ba-checks'),null);
  assert.match(f.node('.ba-status').textContent,/旧预览/);
  assert.equal(f.raw(),before);
});

test('reassigning a lost block previews a new contact and keeps one undo boundary',async t=>{
  const flood = starterWorkspace().plays.find(p=>p.title.startsWith('Flood'));
  const front = proposeEdit(flood,[{kind:'defense_formation',mode:'add',formation:'3-4'}]).play;
  const id = label=>front.players.find(p=>p.label===label).id;
  const play = proposeEdit(front,[{kind:'block',playerId:id('LT'),targetIds:[id('LE')]}]).play;
  const f = await session(t,play), before = f.raw();
  const block = ()=>f.read().routes.find(r=>r.playerId===id('LT')).blockTargets;
  await f.send('重设防守阵型 4-3');
  const row = '[data-check=block-target]';
  assert.match(f.node(row).textContent,/LT → LE/);
  await f.send('校验战术');
  assert.doesNotMatch(f.node('.ba-output').textContent,/未发现图面异常/);
  const select = f.node(row+' select'), next = select.options[1].value;
  select.value = next; f.emit(select,'change');
  f.button('check-target').click();
  assert.equal(f.q(row),null);
  assert.ok(f.q('[data-ba-group="1"]'));
  assert.equal(f.raw(),before);
  f.button('apply').click();
  await f.waitFor('[data-ba=undo]');
  assert.deepEqual(block(),[next]);
  f.button('undo').click();
  assert.deepEqual(block(),[id('LE')]);
});
