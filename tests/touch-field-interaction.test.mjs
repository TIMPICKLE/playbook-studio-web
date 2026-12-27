import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {editor} from './helpers/coach-film-editor.mjs';
import {decodeWorkspace} from '../web/model.js';
import {project} from '../web/field.js';

async function phone(t) {
  const f = await editor(t, {device:'iphone', reduced:true});
  const {win, node, raw} = f;
  win.happyDOM.setWindowSize({width:375,height:667});
  const play = () => decodeWorkspace(raw()).plays[0];
  const field = node('#field'), svg = node('#field .pitch-svg');
  const box = {left:10, top:100, width:355, height:284};
  // Happy DOM supplies an identity transform even for a scaled mobile field.
  svg.getScreenCTM = () => null;
  svg.getBoundingClientRect = () => box;
  const player = label => play().players.find(item => item.label === label);
  const marker = label => node(`#field [data-player="${player(label).id}"] .player-body > *`);
  function pointer(target, type, at, id = 1) {
    const p = project(at);
    target.dispatchEvent(new win.PointerEvent(type, {
      bubbles:true, cancelable:true, pointerType:'touch', pointerId:id, isPrimary:id === 1, button:0,
      clientX:box.left + p.x * box.width / 1000, clientY:box.top + p.y * box.height / 800,
    }));
  }
  function touchStart(target, contacts = 1) {
    // The browser dispatches touchstart to the original hit node, even if the
    // pointerdown redraw has already replaced that child of the SVG.
    const touches = Array.from({length:contacts}, (_, identifier) => ({identifier, target}));
    const event = new win.TouchEvent('touchstart', {bubbles:true,cancelable:true,touches});
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }
  return {...f, field, svg, play, player, marker, pointer, touchStart};
}

test('one finger can drag a player after selection redraw, and a canceled drag never commits', async t => {
  const f = await phone(t);
  const before = f.play(), origin = f.player('X'), end = {x:18,y:61};
  const twoContacts = f.marker('X');
  f.pointer(twoContacts,'pointerdown',origin);
  assert.equal(f.touchStart(twoContacts,2),false,'never suppress a two-finger touch');
  f.pointer(f.field,'pointercancel',origin);
  for (const release of ['pointercancel','pointerup']) {
    const target = f.marker('X');
    f.pointer(target,'pointerdown',origin);
    assert.equal(f.touchStart(target),true,'keep the browser from stealing a vertical drag');
    assert.equal(f.touchStart(target),false,'the claim only lasts for the first touchstart');
    f.pointer(f.field,'pointermove',end);
    f.pointer(f.field,release,end);
    if (release === 'pointercancel') {
      f.pointer(f.field,'pointerup',end);
      assert.deepEqual(f.play(),before);
    }
  }
  assert.ok(Math.abs(f.player('X').y - end.y) < 1e-6);
  f.action('undo');
  assert.deepEqual(f.play(),before);
});

test('touch selection leaves the route stroke navigable and claims its draggable waypoint', async t => {
  const f = await phone(t);
  const before = f.play(), route = before.routes.find(r => r.playerId === f.player('X').id);
  const stroke = f.node(`#field [data-route="${route.id}"] .route-hit`), at = {x:13,y:38};
  f.pointer(stroke,'pointerdown',at);
  assert.equal(f.touchStart(stroke),false);
  f.pointer(f.field,'pointerup',at);
  const handle = f.node(`#field .point-hit[data-route-id="${route.id}"][data-point="1"]`);
  const end = {x:18,y:25};
  f.pointer(handle,'pointerdown',route.points[1]);
  assert.equal(f.touchStart(handle),true);
  f.pointer(f.field,'pointermove',end);
  f.pointer(f.field,'pointerup',end);
  const moved = f.play().routes.find(r => r.id === route.id).points[1];
  assert.ok(Math.abs(moved.x - end.x) < 1e-6 && Math.abs(moved.y - end.y) < 1e-6);
  assert.deepEqual(f.play().players,before.players);
  f.action('undo');
  assert.deepEqual(f.play(),before);
});

test('empty turf leaves page scrolling available and still supports two-finger zoom', async t => {
  const f = await phone(t);
  const before = f.play(), left = {x:30,y:10}, right = {x:60,y:10}, out = {x:75,y:10};
  const target = f.marker('X');
  f.pointer(target,'pointerdown',f.player('X'));
  f.touchStart(target);
  f.pointer(f.field,'pointerup',f.player('X'));
  // Fingers land on painted lines and turf, not the viewport element itself.
  const turf = f.node('#field .pitch-svg .yard-lines rect');
  f.pointer(turf,'pointerdown',left);
  assert.equal(f.touchStart(turf),false);
  const line = f.node('#field .pitch-svg .yard-lines line');
  f.pointer(line,'pointerdown',right,2);
  assert.equal(f.touchStart(line,2),false);
  f.pointer(f.svg,'pointermove',out,2);
  f.pointer(f.svg,'pointerup',left);
  f.pointer(f.svg,'pointerup',out,2);
  assert.equal(f.node('#board-zoom-value').textContent,'150%');
  assert.deepEqual(f.play(),before);
});

test('narrow phone group selection retains a live count and moves together with one undo', async t => {
  const f = await phone(t);
  const style = f.doc.createElement('style');
  style.textContent = readFileSync(new URL('../web/mobile-studio.css',import.meta.url),'utf8');
  f.doc.head.append(style);
  const before = f.play();
  f.action('multi-select');
  for (const label of ['X','Z']) {
    const target = f.marker(label), at = f.player(label);
    f.pointer(target,'pointerdown',at);
    assert.equal(f.touchStart(target),false);
    f.pointer(f.field,'pointerup',at);
  }
  f.action('multi-select');
  const count = f.node('.canvas-heading .selection-count[role="status"]');
  assert.match(count.textContent,/2/);
  assert.equal(f.win.getComputedStyle(count).position,'absolute','the count must not expand the toolbar');
  assert.match(f.node('#field-context').textContent,/2/);
  const target = f.marker('X'), end = {x:17,y:62};
  f.pointer(target,'pointerdown',f.player('X'));
  assert.equal(f.touchStart(target),true);
  f.pointer(f.field,'pointermove',end);
  f.pointer(f.field,'pointerup',end);
  for (const label of ['X','Z']) assert.ok(Math.abs(f.player(label).y - end.y) < 1e-6);
  f.action('undo');
  assert.deepEqual(f.play(),before);
});
