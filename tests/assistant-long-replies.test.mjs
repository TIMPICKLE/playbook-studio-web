import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createBoardAssistant } from '../web/board-assistant.js';
import { makePlay } from '../web/model.js';

const analysis = [
  '## 先读安全卫', '**X** 跑 Post，Z 拉开。', '1. 先看中路', '2. 再看外侧',
  '球员 | 路线 | 深度', '---|---|---', 'X | Post | 14 码', 'Z | Go | 20 码',
  '单高时留意弱侧的轮转。'.repeat(38), '最后检查保护。'
].join('\n');

function fixture(t, ...responses) {
  const win = new Window({url:'https://playbook.test/local.html'}), doc = win.document;
  const context = {scope:'book/a', title:'Mesh', play:makePlay({count:11})}, requests = [];
  const assistant = createBoardAssistant({
    host:doc.body, getContext:()=>context, recognizeLocal:()=>({kind:'inspect'}),
    onRequest(request) {
      requests.push(request);
      const result = responses.shift();
      return typeof result === 'string' ? {kind:'answer', message:result} : result;
    }
  });
  t.after(async () => { assistant.destroy(); await win.happyDOM.abort(); });
  const q = selector => doc.querySelector(selector);
  const say = async text => {
    assistant.compose(text, {send:true});
    await new Promise(resolve=>setImmediate(resolve));
  };
  return {q, say, requests, doc, assistant, context};
}

test('a long answer has one visible copy and preserves the complete formatted reply and keyboard focus', async t => {
  const {q, say, doc, assistant, requests, context} = fixture(t, analysis);
  await say('解释这个战术');
  const more = q('[data-ba=toggle-answer]');
  assert.equal(more.getAttribute('aria-expanded'), 'false');
  assert.ok(doc.getElementById(more.getAttribute('aria-controls')).contains(q('.ba-answer')));
  assert.equal(q('.ba-answer h4').textContent, '先读安全卫');
  assert.equal(q('.ba-answer strong').textContent, 'X');
  assert.doesNotMatch(q('.ba-answer').textContent, /最后检查保护/);
  q('.ba-history').open = true;
  assert.equal(q('.ba-history .ba-turn-answer'), null);
  assert.match(q('.ba-turn-user').textContent, /解释这个战术/);
  q('[data-ba=jump-answer]').click();
  assert.equal(doc.activeElement, q('.ba-output'));
  more.focus(); more.click();
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  assert.equal(doc.activeElement, more);
  assert.equal(q('.ba-answer ol').children.length, 2);
  assert.equal(q('.ba-answer tbody tr:last-child td:last-child').textContent, '20 码');
  assert.equal(q('.ba-content').textContent.match(/最后检查保护/g).length, 1);
  assistant.refresh();
  assert.equal(doc.activeElement, q('[data-ba=toggle-answer]'));
  assert.match(q('.ba-answer').textContent, /最后检查保护/);
  context.scope = 'book/b'; assistant.refresh();
  assert.equal(q('.ba-answer'), null);
  context.scope = 'book/a'; assistant.refresh();
  assert.match(q('.ba-answer').textContent, /最后检查保护/);
  q('[data-ba=toggle-answer]').click();
  assert.doesNotMatch(q('.ba-answer').textContent, /最后检查保护/);
  assert.equal(requests.length, 1);
});

test('past answers expand independently, including an older identical reply, without altering follow-up context', async t => {
  const {q, say, doc, assistant, requests} = fixture(t, analysis, analysis, '收到');
  await say('First'); await say('Second');
  q('.ba-history').open = true;
  const earlier = q('[data-ba=toggle-history-answer]');
  assert.match(earlier.getAttribute('aria-label'), /1/);
  earlier.focus(); earlier.click();
  assert.match(q('.ba-history').textContent, /最后检查保护/);
  assert.equal(q('[data-ba=toggle-answer]').getAttribute('aria-expanded'), 'false');
  assistant.refresh();
  assert.equal(doc.activeElement, q('[data-ba=toggle-history-answer]'));
  assert.equal(doc.activeElement.getAttribute('aria-expanded'), 'true');
  await say('Third');
  assert.equal(q('[data-ba=jump-answer]'), null);
  assert.equal(q('[data-ba=toggle-answer]'), null);
  assert.deepEqual(requests[2].previous.map(r=>r.message), [analysis, analysis]);
  assert.equal(q('.ba-answer').textContent, '收到');
  assert.deepEqual([...doc.querySelectorAll('[data-ba=toggle-history-answer]')].map(b=>b.getAttribute('aria-expanded')), ['true','false']);
  for (const {localCommand,apiKey} of requests) { assert.equal(localCommand,true); assert.equal(apiKey,undefined); }
});

test('long clarifications, actions, and short structured answers stay fully visible', async t => {
  const {q, say} = fixture(t, '## Route\n- **X** first\n- Then Z', {kind:'clarify',message:analysis},
    {kind:'answer',message:analysis,action:{label:'Continue',run(){}}});
  await say('Simple');
  assert.equal(q('.ba-answer ul').children.length, 2);
  assert.equal(q('[data-ba=toggle-answer]'), null);
  for (const text of ['Which?', 'Next']) {
    await say(text);
    assert.equal(q('[data-ba=toggle-answer]'), null);
    assert.match(q('.ba-answer').textContent, /最后检查保护/);
  }
  assert.ok(q('[data-ba=continue]'));
});

test('the decision bar remains independent of a long follow-up and a stale answer remains readable in history', async t => {
  let applied = 0, discarded = 0;
  const preview = {kind:'preview', stackable:true, message:'3–4', changes:['3–4'], operations:[],
    apply(){ applied++; return {kind:'edit',message:'Applied'}; }, discard(){ discarded++; }};
  const {q, say, doc} = fixture(t, preview, analysis);
  await say('3–4'); await say('Read it');
  const apply = q('.ba-footer [data-ba=apply]'), discard = q('.ba-footer [data-ba=discard]');
  for (let i = 0; i < 3; i++) {
    q('[data-ba=toggle-answer]').click();
    assert.equal(q('[data-ba=apply]'), apply);
    assert.equal(q('[data-ba=discard]'), discard);
    assert.equal(doc.querySelectorAll('[data-ba=apply]').length, 1);
    assert.equal(apply.disabled, false);
    assert.equal(applied + discarded, 0);
  }
  discard.click();
  assert.equal(discarded, 1);
  assert.equal(q('[data-ba=jump-answer]'), null);
  assert.equal(q('[data-ba=toggle-answer]'), null);
  q('.ba-history').open = true;
  q('[data-ba=toggle-history-answer]').click();
  assert.match(q('.ba-history').textContent,/最后检查保护/);
});

test('single-block replies preserve table headers, numbered items and every character after expansion', async t => {
  const table = ['Player | Depth', '---|---', ...Array.from({length:15},(_,i)=>'Receiver '+i+' | '+i+' yards')].join('\n');
  const list = Array.from({length:14},(_,i)=>(i+4)+'. **X** outside the numbers').join('\n');
  const prose = 'Check the weak side. '.repeat(50)+'🏈 end.';
  const {q, say} = fixture(t,table,list,prose);
  await say('Table');
  assert.equal(q('.ba-answer table thead th').textContent,'Player');
  assert.equal(q('.ba-answer tbody').children.length,2);
  q('[data-ba=toggle-answer]').click();
  assert.equal(q('.ba-answer tbody').children.length,15);
  await say('List');
  assert.equal(q('.ba-answer ol').start,4);
  assert.equal(q('.ba-answer ol').children.length,2);
  q('[data-ba=toggle-answer]').click();
  assert.equal(q('.ba-answer ol').children.length,14);
  await say('Prose');
  assert.ok(q('.ba-answer').textContent.length < 230);
  q('[data-ba=toggle-answer]').click();
  assert.equal(q('.ba-answer').textContent, prose);
});

test('an oversized first bullet or table cell has a bounded lead but never loses its original structure', async t => {
  const note = '先看强侧安全卫。'.repeat(60) + '再读弱侧。';
  const list = '- **X** ' + note + '\n  - **nested** Y';
  const wide = '球员 | 路线 | 深度 | 说明\n---|---|---|---\nX | Post | 14 码 | ' + note;
  const {q, say} = fixture(t, list, wide);
  await say('List');
  assert.ok(q('.ba-answer li').textContent.length < 100);
  q('[data-ba=toggle-answer]').click();
  assert.equal(q('.ba-answer li li strong').textContent, 'nested');
  assert.ok(q('.ba-answer li').textContent.includes(note));
  await say('Notes');
  assert.ok(q('.ba-answer dd:last-child').textContent.length < 40);
  q('[data-ba=toggle-answer]').click();
  assert.equal(q('.ba-answer dd:last-child').textContent, note);
});

test('an open simulation keeps board measurements separate, keyboard accessible and out of the next prompt',async t=>{
  const reply={kind:'answer',message:'Y 更靠近中路。',measurements:'### 基于当前战术的试算 · 未改图\n- **Y** · 直线 · 终点在场地中轴右侧 11.73 码 · 终点在争球线前 10 码\n<button id="unsafe">apply</button>'};
  const {say,q,assistant,requests,doc}=fixture(t,reply,'知道了');
  await say('只试算并给我建议');
  assert.equal(q('.ba-trial').open,false);
  assert.equal(q('.ba-output > .ba-answer').textContent,'Y 更靠近中路。');
  const heading=q('[data-ba="trial-measurements"]');
  assert.equal(heading.textContent,'核对试算数据');
  heading.focus();
  const details=q('.ba-trial');
  details.open=true;
  details.dispatchEvent(new doc.defaultView.Event('toggle'));
  assert.equal(q('#unsafe'),null);
  assert.match(q('.ba-trial .ba-answer').textContent,/中轴右侧 11\.73 码/);
  assert.equal(q('[data-ba=apply]'),null);
  assistant.refresh();
  assert.equal(q('.ba-trial').open,true);
  assert.equal(doc.activeElement,q('[data-ba="trial-measurements"]'));
  await say('下一轮');
  assert.equal(q('.ba-trial'),null);
  assert.equal(requests[1].previous[0].message,reply.message);
  assert.doesNotMatch(JSON.stringify(requests[1].previous),/11\.73|measurements/);
});
