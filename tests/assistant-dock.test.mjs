import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createBoardAssistant } from '../web/board-assistant.js';

function fixture(t) {
  const win = new Window({ url:'https://playbook.test/editor/', width:1280, height:720 });
  const doc = win.document;
  doc.body.innerHTML = '<div class="editor-layout"><div id="field"></div><section class="inspector-panel"></section></div>';
  const q = selector => doc.querySelector(selector);
  const row = q('.editor-layout'), slot = q('.inspector-panel');
  let top = 260, width = 318, reads = 0;
  row.getBoundingClientRect = () => { reads++; return {top}; };
  Object.defineProperty(slot, 'clientWidth', { get:() => width });
  const assistant = createBoardAssistant({
    host:q('#field'),
    getContext:() => ({ scope:'team/mesh', title:'Mesh', dockHost:slot }),
    onRequest:({onEvent}) => {
      onEvent({type:'tool',name:'read_board',summary:'{}'});
      return {kind:'preview',stackable:true,message:'X inside',changes:['X inside'],apply:() => true};
    },
  });
  t.after(() => { assistant.destroy(); win.close(); });
  const scroll = async (y,w=width) => {
    top = y; width = w;
    win.dispatchEvent(new win.Event('scroll'));
    win.dispatchEvent(new win.Event('scroll'));
    await new Promise(resolve => win.requestAnimationFrame(resolve));
  };
  return { assistant, win, doc, q, slot, scroll, reads:() => reads, room:() => slot.style.getPropertyValue('--assistant-room') };
}

test('the desktop task panel fits the actual visible space and stops measuring on close', async t => {
  const {assistant, q, slot, scroll, reads, room} = fixture(t);
  assistant.open();
  assert.equal(q('.board-ai').parentElement, slot);
  assert.equal(room(), '448px');
  const before = reads();
  await scroll(67);
  assert.equal(room(), '641px');
  assert.equal(reads(), before+1, 'coalesce scroll events in one frame');
  await scroll(260);
  assert.equal(room(), '448px');
  assistant.close();
  assert.equal(room(), '');
  const closed = reads();
  await scroll(40);
  assert.equal(reads(), closed);
  assert.equal(room(), '');
});

test('long titles temporarily float the same preview and preserve draft, selection and scroll', async t => {
  const {assistant, doc, q, slot, scroll} = fixture(t);
  q('[data-ba-key]').value = 'fixture';
  assistant.compose('Move X', {send:true});
  await new Promise(resolve => setImmediate(resolve));
  const content = q('.ba-content'), prompt = q('[data-ba-prompt]'), apply = q('[data-ba="apply"]');
  assert.ok(apply && !apply.disabled);
  Object.defineProperty(content,'scrollHeight',{value:1000});
  Object.defineProperty(content,'clientHeight',{value:180});
  content.scrollTop = 134;
  prompt.value = 'Keep this draft';
  prompt.focus();
  prompt.setSelectionRange(2,5);
  for (const [top, width, parent] of [[460,318,doc.body],[260,318,slot],[340,218,doc.body],[120,218,slot]]) {
    await scroll(top,width);
    assert.equal(q('.board-ai').parentElement,parent);
    assert.equal(q('[data-ba="float"]').hidden,parent===doc.body);
    assert.equal(doc.activeElement,prompt);
    assert.equal(prompt.value,'Keep this draft');
    assert.deepEqual([prompt.selectionStart,prompt.selectionEnd],[2,5]);
    assert.equal(q('[data-ba="apply"]'),apply);
    assert.equal(content.scrollTop,134);
  }
});

test('reflow above a visible activity step does not move the step when switching hosts', async t => {
  const {assistant, doc, q, scroll} = fixture(t);
  q('[data-ba-key]').value = 'fixture';
  assistant.compose('Move X', {send:true});
  await new Promise(resolve => setImmediate(resolve));
  q('.ba-trace').open = true;
  const content = q('.ba-content'), step = q('.ba-trace-list li');
  Object.defineProperty(content,'scrollHeight',{value:1200});
  Object.defineProperty(content,'clientHeight',{value:230});
  content.scrollTop = 486;
  step.getBoundingClientRect = () => {
    const floating = q('.board-ai').parentElement === doc.body;
    const top = (floating ? 424 : 501) - content.scrollTop;
    return {top, height:26, bottom:top+26};
  };
  await scroll(530);
  assert.equal(content.scrollTop,409);
  assert.equal(step.getBoundingClientRect().top,15);
  await scroll(260);
  assert.equal(content.scrollTop,486);
  assert.equal(step.getBoundingClientRect().top,15);
});

test('a coach who chose floating mode stays there when space returns', async t => {
  const {assistant, doc, q, slot, scroll} = fixture(t);
  assistant.open();
  const toggle = q('[data-ba="float"]');
  toggle.click();
  assert.equal(q('.board-ai').parentElement,doc.body);
  await scroll(580);
  assert.equal(toggle.hidden,true);
  await scroll(100);
  assert.equal(toggle.hidden,false);
  assert.equal(q('.board-ai').parentElement,doc.body);
  toggle.click();
  assert.equal(q('.board-ai').parentElement,slot);
});
