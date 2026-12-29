import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeWorkspace, starterWorkspace } from '../web/model.js';
import { editor } from './helpers/coach-film-editor.mjs';

for (const locale of ['zh-CN','en']) {
  test('Flood on a touch screen: inspect, return and rehearse only selected turns · '+locale, async t => {
    const seed = starterWorkspace(), en = locale === 'en';
    [seed.plays[0],seed.plays[2]] = [seed.plays[2],seed.plays[0]];
    const f = await editor(t,{seed,device:'iphone',locale,reduced:true});
    f.win.happyDOM.setWindowSize({width:390,height:844});
    f.win.dispatchEvent(new f.win.Event('resize'));
    const original = f.raw(), button = action => f.node('[data-ba="'+action+'"]');
    const group = (index,checked) => {
      const input = f.node('[data-ba-group="'+index+'"]');
      input.checked = checked;
      f.emit(input,'change');
    };
    const send = async text => {
      const prompt = f.node('[data-ba-prompt]');
      prompt.value = text;
      f.emit(prompt,'input');
      button('send').click();
      await f.waitFor('[data-ba-prompt]:not([readonly])');
      assert.equal(prompt.value,'');
    };
    const inspect = async expected => {
      await send(en ? 'Show Y and Z routes' : '查看 Y 和 Z 的主路线');
      assert.equal(button('view-board').hidden,false);
      const answer = f.node('.ba-output').textContent;
      button('view-board').click();
      f.win.dispatchEvent(new f.win.Event('resize'));
      assert.ok(f.q('.ba-panel.ba-collapsed'));
      assert.equal(f.doc.querySelectorAll('.assistant-highlights [data-player]').length,2);
      assert.equal(f.node('.ba-field-summary').textContent,expected);
      assert.equal(f.doc.activeElement,button('return-answer'));
      button('return-answer').click();
      assert.equal(f.q('.ba-panel.ba-collapsed'),null);
      assert.equal(f.doc.activeElement,f.node('.ba-output'));
      assert.equal(f.node('.ba-output').textContent,answer);
    };

    button('open').click();
    assert.match(f.node('h1').textContent,/Flood/);
    assert.ok(button('view-board').hidden);
    await inspect(en ? 'Y right · Z straight' : 'Y 向右 · Z 直线');
    assert.equal(f.q('[data-ba=apply]'),null);
    assert.equal(f.node('.editor-status').dataset.state,'saved');
    await send(en ? 'Add 3-4 defense' : '添加防守阵型 3-4');
    await send(en ? 'Swap Y and Z routes' : '互换 Y 和 Z 的路线');
    await inspect(en ? 'Y straight · Z right' : 'Y 直线 · Z 向右');
    assert.match(f.node('.editor-status').textContent,en ? /2 AI turns not applied/ : /AI 2 轮未应用/);
    button('compare').click();
    button('jump-preview').click();
    assert.ok(f.q('.assistant-compare-layer'));
    group(0,false);
    assert.equal(f.q('.assistant-compare-layer'),null);
    assert.equal(f.q('[data-ba=rehearse]'),null);
    assert.match(f.node('.field-tag').textContent,en ? /Update needed/ : /待更新/);
    for (const action of ['apply','revert','compare','view-board']) assert.ok(button(action).disabled,action);
    assert.equal(button('update-rehearse').textContent,en ? 'Update and rehearse' : '更新并演练');
    group(1,false);
    assert.ok(button('update-rehearse').disabled);
    assert.ok(button('update-groups').disabled);
    group(0,true); group(1,true);
    button('rehearse').click();
    button('jump-preview').click();
    assert.ok(f.q('.assistant-rehearsal-time'));
    group(0,false);
    assert.equal(f.q('.assistant-rehearsal-time'),null);
    assert.equal(f.q('.assistant-rehearsal-range'),null);
    button('update-rehearse').click();
    await f.waitFor('.assistant-rehearsal-time');
    assert.ok(f.q('.ba-panel.ba-collapsed'));
    assert.match(f.node('.field-tag').textContent,en ? /Defense 0/ : /防守 0/);
    assert.equal(f.doc.querySelectorAll('.assistant-preview [data-player]').length,11);
    assert.equal(f.raw(),original);
    button('jump-preview').click();
    assert.equal(button('compare').disabled,false);
    button('apply').click();
    await f.waitFor('[data-ba=undo]');
    assert.equal(f.node('.editor-status').dataset.state,'saved');
    const applied = decodeWorkspace(f.raw()).plays[0];
    assert.equal(applied.players.length,11);
    assert.notDeepEqual(applied.routes,seed.plays[0].routes);
  });
}
