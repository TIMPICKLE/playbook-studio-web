import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { STORAGE_KEY, decodeWorkspace, encodeWorkspace, starterWorkspace } from '../web/model.js';

test('local editor supports a complete staged defense, read, swap, confirm and undo without a configured model', {timeout:30000}, async () => {
  const win=new Window({url:'http://localhost:3000/',width:1440,height:1000});
  win.document.body.innerHTML=readFileSync(new URL('../web/index.html',import.meta.url),'utf8').split('<body>')[1].split('</body>')[0];
  const names=['window','document','navigator','localStorage','location','history','Image','Blob','requestAnimationFrame','cancelAnimationFrame'];
  const previous=Object.fromEntries(names.map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)]));
  const originalFetch=globalThis.fetch;
  const seed=starterWorkspace();
  [seed.plays[0],seed.plays[2]]=[seed.plays[2],seed.plays[0]];
  win.localStorage.setItem(STORAGE_KEY,encodeWorkspace(seed));
  for(const name of names)Object.defineProperty(globalThis,name,{configurable:true,value:typeof win[name]==='function'&&['requestAnimationFrame','cancelAnimationFrame'].includes(name)?win[name].bind(win):win[name]});
  const q=selector=>win.document.querySelector(selector),ba=action=>q(`[data-ba="${action}"]`);
  const saved=()=>decodeWorkspace(win.localStorage.getItem(STORAGE_KEY));
  const until=async predicate=>{
    const deadline=Date.now()+5000;
    while(!predicate()&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
    assert.ok(predicate(),'expected AI editor state: '+(q('.ba-output')?.textContent||q('.ba-status')?.textContent||''));
  };
  const calls=[];
  globalThis.fetch=async () => {calls.push('network'); throw Error('No HTTP request permitted');};
  const players=(p,side)=>p.players.filter(m=>m.side===side);
  const route=(p,label)=>p.routes.find(r=>r.playerId===p.players.find(m=>m.label===label).id && r.kind==='route');
  const output=()=>q('.ba-output').textContent;
  async function send(text){
    const input=q('[data-ba-prompt]');
    input.value=text;
    input.dispatchEvent(new win.Event('input',{bubbles:true}));
    assert.equal(ba('send').disabled,false);
    ba('send').click();
    await until(()=>input.value==='' && !input.readOnly);
    assert.equal(q('.ba-config').hidden,true);
    assert.equal(ba('retry'),null);
  }
  try {
    await import('../web/app.js?local-board-regression');
    q('[data-cloud-action="enter-editor"]').click();
    ba('open').click();
    const original=saved(),selected=original.plays[0];
    assert.match(q('h1').textContent,/Flood/);
    await send('只试算，先把 Y 的路线复制给 H，然后互换 H 和 Z 的路线。传球目标保持不变。不修改战术。最终谁跑直线？另两人向哪边折？');
    assert.match(output(),/未改图[\s\S]*Z.*13 码.*向右[\s\S]*H.*直线.*22 码/);
    assert.equal(ba('apply'),null);
    assert.deepEqual(saved(),original);
    await send('让两个互换路线');
    const candidate = label=>[...win.document.querySelectorAll('[data-ba=choose-target]')]
      .find(button=>button.textContent.includes('. '+label+' ·'));
    assert.ok(candidate('Y'));
    assert.ok(candidate('Z'));
    assert.equal(candidate('H'),undefined,'no assignment to swap');
    candidate('Y').click();
    await until(()=>output().includes('谁和 Y'));
    assert.equal(candidate('Y'),undefined);
    assert.equal(ba('apply'),null);
    candidate('Z').click();
    await until(()=>!!ba('apply'));
    assert.match(output(),/Y ↔ Z/);
    ba('discard').click();
    assert.deepEqual(saved(),original);
    await send('添加防守阵型');
    const pick=[...win.document.querySelectorAll('[data-ba=local-suggestion]')].find(b=>b.textContent==='3–4');
    assert.ok(pick);
    assert.equal(ba('apply'),null);
    pick.click();
    await until(()=>!!ba('apply'));
    assert.match(output(),/3–4/);
    assert.equal(q('.assistant-preview').querySelectorAll('[data-player]').length,11);

    await send('只试算，互换 Y 和 Z 的路线');
    assert.match(output(),/基于待应用预览的试算[\s\S]*Y.*直线.*23\.5/);
    assert.ok(ba('apply'));
    assert.match(ba('jump-preview').textContent,/待应用 · 1 轮/);
    assert.equal(q('.assistant-preview').querySelectorAll('[data-player]').length,11);
    assert.deepEqual(saved(),original);

    await send('互换 Y 和 Z 的路线');
    assert.match(output(),/Y ↔ Z/);
    assert.equal(win.document.querySelectorAll('[data-ba-group]').length,2);
    await send('查看 Y 和 Z 的主路线');
    assert.match(output(),/待应用预览[\s\S]*Y.*直线.*23\.5/);
    assert.ok(q('.assistant-highlights'));
    assert.ok(ba('apply'));
    assert.deepEqual(saved(),original);

    await send('添加 3-3-5 防守');
    assert.match(output(),/图上已有防守球员/);
    assert.ok(ba('local-suggestion'));
    assert.ok(ba('apply'));
    assert.deepEqual(saved(),original);
    ba('local-suggestion').click();
    await until(()=>win.document.querySelectorAll('[data-ba-group]').length===3);
    assert.match(output(),/重置 3–3–5/);
    ba('revert').click();
    await until(()=>win.document.querySelectorAll('[data-ba-group]').length===2);
    assert.match(output(),/添加 3–4 防守/);
    assert.doesNotMatch(output(),/重置 3–3–5/);
    assert.deepEqual(saved(),original);

    ba('apply').click();
    await until(()=>!!ba('undo'));
    const edited=saved().plays[0];
    assert.deepEqual(players(edited,'offense'),selected.players);
    assert.equal(players(edited,'defense').length,11);
    assert.equal(players(edited,'defense').filter(p=>/^(OLB|MLB)$/.test(p.label)).length,4);
    assert.equal(route(edited,'Y').points.length,2);
    assert.equal(route(edited,'Z').points.length,3);
    assert.deepEqual(edited.ball,selected.ball);
    assert.deepEqual(route(edited,'X'),route(selected,'X'));
    ba('undo').click();
    assert.deepEqual(saved(),original);

    await send('添加 3-4 防守，然后互换 Y 和 Z 的路线');
    assert.match(output(),/3–4[\s\S]*Y ↔ Z/);
    assert.equal(ba('revert'),null,'one utterance produces one undo unit');
    ba('discard').click();
    assert.deepEqual(saved(),original);

    // Opening the local chooser after a search cannot accidentally leave
    // the next turn in search mode or forward an incomplete reply.
    const input=q('[data-ba-prompt]');
    ba('search').click();
    input.value='';
    input.dispatchEvent(new win.Event('input',{bubbles:true}));
    ba('edit').click();
    await until(()=>!!ba('local-suggestion'));
    assert.equal(ba('clear-mode').hidden,true);
    await send('2-4-5');
    assert.match(output(),/2–4–5/);
    await send('这套防守阵型有几名线卫？');
    assert.match(output(),/待应用预览[\s\S]*线卫 4 人/);
    await send('查看 CB 的路线');
    assert.equal(win.document.querySelectorAll('[data-ba=choose-target]').length,2);
    ba('choose-target').click();
    await until(()=>output().includes('暂无主路线'));
    assert.ok(ba('apply'),'selecting one of the new CBs reads the pending board');
    await send('查看 Y 和 Z 的主路线');
    await send('让他们俩互换路线');
    assert.match(output(),/Y ↔ Z/);
    ba('compare').click();
    assert.equal(ba('compare').getAttribute('aria-pressed'),'true');
    await send('查看 Y 和 Z 的主路线');
    assert.equal(ba('compare').getAttribute('aria-pressed'),'false');
    assert.match(output(),/Y.*直线.*23\.5/);
    ba('revert').click();
    await until(()=>!ba('revert'));
    assert.doesNotMatch(output(),/Y.*直线.*23\.5/);
    assert.match(q('.ba-history-list').textContent,/基于先前画板/);
    await send('添加防守阵型');
    assert.ok(ba('local-suggestion'));
    ba('discard').click();
    assert.equal(ba('local-suggestion'),null);
    assert.equal(q('.assistant-highlights'),null);
    assert.deepEqual(saved(),original);

    await send('互换 Y 和 Z 的路线');
    ba('apply').click();
    await until(()=>!!ba('undo'));
    await send('查看 Y 和 Z 的主路线');
    assert.match(output(),/Y.*直线.*23\.5/);
    q('[data-action="undo"]').click();
    await until(()=>!output().includes('23.5'));
    assert.deepEqual(saved(),original);
    await send('查看 Y 和 Z 的主路线');
    assert.match(output(),/Y.*11\.5/);
    await send('X 改成 5 码 slant');
    await send('把那条路线改成 Post，再晚启动半秒');
    assert.equal(win.document.querySelectorAll('[data-ba-group]').length,2);
    assert.deepEqual(saved(),original);
    ba('apply').click();
    await until(()=>!!ba('undo'));
    const post=route(saved().plays[0],'X');
    assert.equal(post.intent.concept,'post');
    assert.equal(post.intent.depthYards,5);
    assert.equal(post.delay,route(selected,'X').delay+.5);
    assert.equal(post.duration,route(selected,'X').duration);
    ba('undo').click();
    assert.deepEqual(saved(),original);

    const choose = index => q('[data-action="choose:'+seed.plays[index].id+'"]').click();
    for (const text of ['3-3-5','添加防守阵型 3-3-5']) {
      input.value=text;
      input.dispatchEvent(new win.Event('input',{bubbles:true}));
      ba('edit').click();
      await until(()=>!!ba('apply'));
      assert.match(output(),/3–3–5/);
      assert.equal(input.value,'');
      ba('discard').click();
    }
    input.value='明天要检查右侧深区';
    input.dispatchEvent(new win.Event('input',{bubbles:true}));
    ba('edit').click();
    await until(()=>!!ba('local-suggestion'));
    assert.equal(input.value,'明天要检查右侧深区');
    await send('3-4');
    await send('互换 Y 和 Z 的路线');
    choose(1);
    assert.equal(ba('apply'),null);
    choose(0);
    assert.match(output(),/已保留离开前的方案/);
    assert.match(output(),/3–4[\s\S]*Y ↔ Z/);
    assert.equal(ba('apply').textContent,'重新预览');
    assert.equal(ba('repreview-turn'),null,'no independent regeneration of dependent turns');
    // An intervening play switch must not make the old commit available.
    choose(1);choose(0);
    ba('apply').click();
    await until(()=>win.document.querySelectorAll('[data-ba-group]').length===2);
    assert.equal(ba('apply').textContent,'应用修改');
    assert.deepEqual(saved(),original);
    assert.ok(q('.assistant-preview'));
    assert.ok(q('.ba-checks [data-check=boundary]'),'resuming recomputes checks from the replayed group');
    await send('查看 Y 和 Z 的主路线');
    assert.match(output(),/待应用预览[\s\S]*Y.*直线.*23\.5/);
    ba('apply').click();
    await until(()=>!!ba('undo'));
    assert.deepEqual(saved().plays[0].routes.map(r=>r.points),edited.routes.map(r=>r.points));
    assert.equal(players(saved().plays[0],'defense').length,11);
    ba('undo').click();
    assert.deepEqual(saved(),original);

    await send('添加3-4');
    await send('互换 Y 和 Z 的路线');
    choose(1);choose(0);
    q('[data-action="mirror"]').click();
    const manual=saved();
    assert.notDeepEqual(manual,original);
    ba('apply').click();
    await until(()=>q('.ba-recovery')?.textContent.includes('冲突'));
    assert.deepEqual(saved(),manual,'a conflicting manual edit cannot be overwritten');
    ba('discard').click();
    q('[data-action="undo"]').click();
    assert.deepEqual(saved(),original);
    assert.deepEqual(calls,[]);
    assert.doesNotMatch(q('.ba-trace').textContent,/JSON|route_exchange|internal|defense_formation/);
  } finally {
    ba('close')?.click(); globalThis.fetch=originalFetch;
    await win.happyDOM.abort();
    for(const name of names){if(previous[name])Object.defineProperty(globalThis,name,previous[name]);else delete globalThis[name];}
  }
});
