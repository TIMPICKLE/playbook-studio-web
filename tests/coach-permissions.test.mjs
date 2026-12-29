import test from 'node:test';
import assert from 'node:assert/strict';
import { starterWorkspace } from '../web/model.js';
import { editor } from './helpers/coach-film-editor.mjs';

const early = '[data-check="catch-before-start"]';
const retime = '传给 Y，4 秒出手、5 秒到达';

async function cloudBoard(t,role) {
  const data = starterWorkspace();
  const play = data.plays.find(p=>p.title.startsWith('Mesh'));
  play.routes.find(r=>r.playerId===play.ball.receiverId).delay=4.2;
  data.plays=[play];
  const team = {id:'club-a',title:'Practice',role,revision:1,data};
  const writes = [];
  const cloud = {async fetch(path,options={}) {
    if ((options.method || 'GET')!=='GET') {
      writes.push(path);
      return Response.json({error:'Read only'},{status:403});
    }
    if (path==='/api/session') return Response.json({user:{id:'member',name:'Member'}});
    if (path==='/api/workspaces') return Response.json({workspaces:[{id:team.id,title:team.title,role:team.role}]});
    if (path.split('?')[0]==='/api/workspaces/club-a') return Response.json(team);
    throw Error('Unexpected request '+path);
  }};
  const f = await editor(t,{cloud,locale:'zh-CN',reduced:true});
  async function enter() {
    const open = await f.waitFor('[data-cloud-action="enter-editor"]');
    open.click();
    await f.waitFor('[data-action="coach-film"]');
    f.click('[data-ba=open]');
  }
  async function send(text) {
    const prompt=f.node('[data-ba-prompt]');
    prompt.value=text;
    f.emit(prompt,'input');
    f.click('[data-ba=send]');
    await f.waitFor('[data-ba-prompt]:not([readonly])');
  }
  await enter();
  return {...f,enter,send,team,writes};
}

test('viewers can check the current play and inspect the catch without receiving edit controls',async t=>{
  const f=await cloudBoard(t,'viewer');
  assert.equal(f.node('[data-prop=title]').disabled,true);
  await f.send('校验战术');
  assert.equal(f.q('[data-ba=check-adjust]'),null);
  f.click(early+' [data-ba=check-focus]');
  assert.equal(Number(f.node('#timeline').value),3);
  await f.send(retime);
  assert.equal(f.q('[data-ba=apply]'),null);
  assert.equal(f.q('[data-ba=undo]'),null);
  assert.deepEqual(f.writes,[]);
});

test('a role-only downgrade at Apply invalidates a pending correction and reloads the original play',async t=>{
  const f=await cloudBoard(t,'editor');
  await f.send(retime);
  assert.equal(f.node('[data-ba=apply]').disabled,false);
  assert.equal(f.q(early),null);
  // Keep the revision and diagram identical. The last pre-commit check must
  // revalidate the role even though the editor still shows the preview.
  f.team.role='viewer';
  f.click('[data-ba=apply]');
  const reload=await f.waitFor('[data-cloud-action="reload-cloud"]');
  assert.equal(f.node('#app').hidden,true);
  reload.click();
  await f.waitFor('#modal-root:empty');
  await f.enter();
  assert.equal(f.node('[data-prop=title]').disabled,true);
  assert.equal(f.q('[data-ba=apply]'),null);
  assert.equal(f.q('[data-ba=undo]'),null);
  await f.send('校验战术');
  assert.ok(f.q(early));
  assert.equal(f.q('[data-ba=check-adjust]'),null);
  assert.deepEqual(f.writes,[]);
});
