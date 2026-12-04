import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { starterWorkspace, clone, formationPlayers, mirrorPlay } from '../web/model.js';
import { fieldSVG, updateAnimation, ballFlightPose, project } from '../web/field.js';
import { captureHistoryFrame, presentHistoryFrame, pairFormationPlayers } from '../web/history-transition.js';
import { morphPreviewField, pulseStarterLineup } from '../web/motion.js';

function makeDomFixture(t, { reduced = false } = {}) {
  const win = new Window({ width: 1440, height: 900 });
  const doc = win.document;
  const callbacks = new Map();
  let rafId = 0;
  win.requestAnimationFrame = fn => { callbacks.set(++rafId, fn); return rafId; };
  win.cancelAnimationFrame = id => callbacks.delete(id);
  const pref = { matches: reduced, addEventListener() {}, removeEventListener() {} };
  win.matchMedia = query => query.includes('prefers-reduced-motion')
    ? pref
    : { matches: false, addEventListener() {}, removeEventListener() {} };
  const recordedAnimations = [];
  win.Element.prototype.animate = function animateStub(frames, options = {}) {
    const entry = { target: this, frames, options, cancelled: false };
    recordedAnimations.push(entry);
    return { cancel() { entry.cancelled = true; }, finished: Promise.resolve() };
  };
  const step = now => {
    const pending = [...callbacks.values()];
    callbacks.clear();
    for (const fn of pending) fn(now);
  };
  t.after(() => win.happyDOM.abort());
  return { win, doc, pref, step, callbacks, recordedAnimations };
}

test('M1: pairFormationPlayers pairs matching labels left-to-right and role-switched backs by nearest spot', () => {
  const iForm = formationPlayers('I Formation', 11, 'offense').map((p, i) => ({ ...p, id: `old-${i}` }));
  const trips = formationPlayers('Gun Trips', 11, 'offense').map((p, i) => ({ ...p, id: `new-${i}` }));
  const paired = pairFormationPlayers(iForm, trips);
  assert.equal(paired.size, 11, 'all 11 offensive markers pair 1-to-1 across formations');

  const newQb = trips.find(p => p.label === 'QB');
  assert.equal(paired.get(newQb.id).label, 'QB');

  const newCenter = trips.find(p => p.label === 'C');
  assert.equal(paired.get(newCenter.id).label, 'C');

  const usedOldIds = new Set([...paired.values()].map(p => p.id));
  assert.equal(usedOldIds.size, 11, 'every outgoing marker is uniquely consumed without duplicates');
});

test('M1: presentHistoryFrame with pairPlayers glides replaced formation markers while keeping unchanged linemen still', t => {
  const f = makeDomFixture(t);
  const beforePlay = clone(starterWorkspace().plays[0]);
  beforePlay.routes = [];
  beforePlay.zones = [];
  beforePlay.annotations = [];

  const mountPlay = play => {
    const stage = f.doc.createElement('div');
    stage.className = 'pitch-stage';
    stage.innerHTML = fieldSVG(play);
    const field = f.doc.createElement('div');
    field.id = 'field';
    field.append(stage);
    f.doc.body.replaceChildren(field);
    return stage.querySelector('.pitch-svg');
  };

  let svg = mountPlay(beforePlay);
  const frame = captureHistoryFrame(svg, beforePlay);

  const afterPlay = clone(beforePlay);
  let seq = 0;
  afterPlay.players = formationPlayers('I Formation', 11, 'offense').map(p => ({ ...p, id: `iform-${++seq}` }));
  afterPlay.formation = 'I Formation';
  afterPlay.ball.holderId = afterPlay.players.find(p => p.label === 'QB').id;
  afterPlay.ball.receiverId = '';

  svg = mountPlay(afterPlay);
  const active = presentHistoryFrame(svg, afterPlay, frame, { pairPlayers: true, duration: 260 });
  assert.ok(active, 'formation replacement mounts a glide transition');

  // Stationary linemen whose (x, y, label, color, shape) are identical should not spawn redundant ghosts
  const ghosts = [...active.layer.querySelectorAll('[data-history-player]')];
  assert.ok(ghosts.length > 0 && ghosts.length < 11, 'only markers that actually changed position or badge animate');

  const newQb = afterPlay.players.find(p => p.label === 'QB');
  const qbGhost = active.layer.querySelector(`[data-history-player="${newQb.id}"]`);
  const qbFinal = svg.querySelector(`[data-player="${newQb.id}"]`);
  assert.ok(qbGhost && qbFinal);
  const startTransform = qbGhost.getAttribute('transform');
  const endTransform = qbFinal.getAttribute('transform');

  f.step(0);
  f.step(130);
  const midTransform = qbGhost.getAttribute('transform');
  assert.notEqual(midTransform, startTransform);
  assert.notEqual(midTransform, endTransform);

  f.step(300);
  assert.equal(qbGhost.getAttribute('transform'), endTransform);
  active.cancel();
});

test('M1: mirrorPlay glides all mirrored players and routes, and morphPreviewField preserves .pitch-svg identity', t => {
  const f = makeDomFixture(t);
  const play = clone(starterWorkspace().plays[0]);
  const mount = f.doc.createElement('div');
  mount.className = 'new-formation-preview';
  mount.innerHTML = fieldSVG(play, {}, { prefix: 'new-modal' });
  mount._previewPlay = play;
  f.doc.body.append(mount);

  const originalSvg = mount.querySelector('.pitch-svg');
  const mirrored = mirrorPlay(play);
  f.recordedAnimations.length = 0;
  morphPreviewField(mount, mirrored, fieldSVG(mirrored, {}, { prefix: 'new-modal' }));

  assert.equal(mount.querySelector('.pitch-svg'), originalSvg, '.pitch-svg root reference is preserved');
  assert.ok(f.recordedAnimations.some(a => a.target.classList.contains('player-symbol') && a.options.duration === 260));
});

test('M2: ballFlightPose and updateAnimation render QB release pulse, tangent lofted arc, shadow, and gold catch ripple', t => {
  const f = makeDomFixture(t);
  const play = clone(starterWorkspace().plays[0]);
  const { passAt, arriveAt } = play.ball;
  assert.ok(play.ball.holderId && play.ball.receiverId && arriveAt > passAt);

  f.doc.body.innerHTML = fieldSVG(play, { visualMode: 'traditional' });
  const svg = f.doc.querySelector('.pitch-svg');
  const fx = svg.querySelector('#pitch-ball-fx');
  const ball = svg.querySelector('#pitch-ball');
  assert.ok(fx && ball);
  assert.equal(fx.style.display, 'none', 'flight FX hidden at t = 0');
  assert.equal(ball.querySelector('ellipse').getAttribute('transform'), 'rotate(-35)');

  // 1. Release pulse right after passAt
  updateAnimation(svg, play, passAt + 0.05);
  assert.equal(fx.style.display, '');
  assert.equal(fx.querySelector('.ball-release-pulse').style.display, '');

  // 2. Mid-flight parabolic arc + tangent rotation + ground shadow + trail
  const mid = (passAt + arriveAt) / 2;
  const pose = ballFlightPose(play, mid);
  assert.equal(pose.inFlight, true);
  assert.ok(Math.abs(pose.arc - 1) < 1e-6, 'parabolic arc peaks at 1.0 at mid-flight');
  assert.ok(pose.liftY < -15 && pose.scale > 1.2);
  updateAnimation(svg, play, mid);
  assert.match(ball.getAttribute('transform'), /^translate\(/, 'outer #pitch-ball transform stays pure translate');
  assert.match(ball.querySelector('ellipse').getAttribute('transform'), /scale\(/, 'inner ball ellipse receives loft & tangent');
  assert.ok(Number(fx.querySelector('.ball-ground-shadow').getAttribute('opacity')) > 0.2);
  assert.ok(fx.querySelector('.ball-arc-trail').getAttribute('d').startsWith('M'));

  // 3. Catch target ripple right after arriveAt
  updateAnimation(svg, play, arriveAt + 0.1);
  assert.equal(ball.querySelector('ellipse').getAttribute('transform'), 'rotate(-35)', 'ball settles at catch');
  const catchRipple = fx.querySelector('.ball-catch-ripple');
  assert.equal(catchRipple.style.display, '');
  assert.ok(Number(catchRipple.querySelector('.catch-ripple-outer').getAttribute('r')) > 17);

  // 4. Settles cleanly after ripple window or under reduced motion
  updateAnimation(svg, play, arriveAt + 0.65);
  assert.equal(fx.style.display, 'none');

  f.pref.matches = true;
  updateAnimation(svg, play, mid);
  assert.equal(fx.style.display, 'none', 'reduced motion suppresses flight FX');
  assert.equal(ball.querySelector('ellipse').getAttribute('transform'), 'rotate(-35)');
});

test('M6: pulseStarterLineup sweeps staggered left-to-right gold rings and starter nameplate pills', t => {
  const f = makeDomFixture(t);
  const play = clone(starterWorkspace().plays[0]);
  const field = f.doc.createElement('div');
  field.id = 'field';
  field.innerHTML = `<div class="pitch-stage">${fieldSVG(play)}</div>`;
  f.doc.body.append(field);

  const assignments = play.players.slice(0, 4).map((p, idx) => ({
    id: p.id,
    x: p.x,
    y: p.y,
    number: 10 + idx,
    name: `Starter ${idx + 1}`,
  }));

  f.recordedAnimations.length = 0;
  const handle = pulseStarterLineup(field, assignments, { showNames: false, light: false });
  assert.ok(handle?.layer?.isConnected, 'starter-pulse-layer mounted inside .pitch-stage');

  const items = [...handle.layer.querySelectorAll('.starter-pulse-item')];
  assert.equal(items.length, 4);

  // Verify left-to-right sorting by projected X coordinate
  const xs = items.map(node => Number(node.getAttribute('transform').match(/translate\(([-+\d.]+)/)[1]));
  for (let i = 1; i < xs.length; i++) {
    assert.ok(xs[i] >= xs[i - 1], 'starter pulse sweeps left-to-right across the field');
  }

  // Verify name pills render when showNames is false
  const pills = items.map(node => node.querySelector('.starter-name-pill text')?.textContent);
  assert.ok(pills.every(text => text?.startsWith('#1')));

  // Verify 25ms stagger on token symbol pops
  const symbolDelays = f.recordedAnimations
    .filter(a => a.target.classList?.contains('player-symbol'))
    .map(a => a.options.delay);
  assert.deepEqual(symbolDelays, [0, 25, 50, 75]);

  handle.cancel();
  assert.equal(field.querySelector('.starter-pulse-layer'), null);

  // Reduced motion leaves zero overlay
  f.pref.matches = true;
  assert.equal(pulseStarterLineup(field, assignments, { showNames: false }), null);
});
