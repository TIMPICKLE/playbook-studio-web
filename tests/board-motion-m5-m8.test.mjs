import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { starterWorkspace, encodeWorkspace, decodeWorkspace, STORAGE_KEY } from '../web/model.js';
import { MADDEN_DRAG_TYPE, loadEditableEntries } from '../web/madden-model.js';
import { ONBOARDING_STORAGE_KEY } from '../web/onboarding.js';
import {
  snapMaddenDropTarget,
  landImportedPlayCard,
  capturePrintPreviewState,
  morphPrintPreview,
} from '../web/motion.js';

const catalog = JSON.parse(readFileSync(new URL('../web/data/huddle-catalog.json', import.meta.url), 'utf8'));

function makeDomFixture(t, { reduced = false } = {}) {
  const win = new Window({ width: 1440, height: 900 });
  const doc = win.document;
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
  t.after(() => win.happyDOM.abort());
  return { win, doc, pref, recordedAnimations };
}

test('M5: snapMaddenDropTarget & landImportedPlayCard animate drop snap and scroll/sheen newly imported cards', async t => {
  const f = makeDomFixture(t);
  const drop = f.doc.createElement('div');
  drop.className = 'madden-drop-target';
  const playList = f.doc.createElement('div');
  playList.className = 'play-list';
  playList.innerHTML = `
    <button class="play-card play-card-landed" data-action="choose:old-play">Old</button>
    <button class="play-card active" data-action="choose:new-play-42">Z Spot &amp; Corner</button>
  `;
  f.doc.body.append(drop, playList);

  const scrollCalls = [];
  const newCard = playList.querySelector('[data-action="choose:new-play-42"]');
  newCard.scrollIntoView = opts => scrollCalls.push(opts);

  const snapped = snapMaddenDropTarget(drop);
  assert.equal(snapped, drop);
  assert.equal(drop.classList.contains('is-drop-snap'), true);
  assert.ok(f.recordedAnimations.some(a => a.target === drop && a.options.duration === 280));

  const landed = landImportedPlayCard(playList, 'new-play-42');
  assert.equal(landed?.animated, true);
  assert.equal(landed?.card, newCard);
  assert.equal(scrollCalls.length, 1);
  assert.equal(scrollCalls[0].behavior, 'smooth');
  assert.equal(playList.querySelector('[data-action="choose:old-play"]').classList.contains('play-card-landed'), false);
  assert.equal(newCard.classList.contains('play-card-landed'), true);
  assert.ok(f.recordedAnimations.some(a => a.target === newCard && a.options.duration === 320));

  // Reduced motion still scrolls instantly without adding motion classes or Web Animations
  f.pref.matches = true;
  f.recordedAnimations.length = 0;
  newCard.classList.remove('play-card-landed');
  assert.equal(snapMaddenDropTarget(drop), null);
  const reducedLand = landImportedPlayCard(playList, 'new-play-42');
  assert.equal(reducedLand?.animated, false);
  assert.equal(scrollCalls.at(-1).behavior, 'instant');
  assert.equal(newCard.classList.contains('play-card-landed'), false);
  assert.equal(f.recordedAnimations.length, 0);
});

test('M8: capturePrintPreviewState and morphPrintPreview FLIP shared cards and cascade new wristband/callsheet slots', t => {
  const f = makeDomFixture(t);
  const preview = f.doc.createElement('div');
  preview.id = 'print-preview';
  preview.dataset.layout = 'playbook';
  preview.innerHTML = `
    <article class="print-page playbook" data-print-layout="playbook">
      <div class="print-heading"><strong>Eagles</strong><span>PLAYBOOK · Offense</span></div>
      <div class="print-cards">
        <section class="print-card" data-print-play="p1">01 Mesh</section>
        <section class="print-card" data-print-play="p2">02 Flood</section>
      </div>
    </article>
  `;
  f.doc.body.append(preview);

  // Stub real 2-up playbook card boxes before switching to 3x3 wristband
  const p1Before = preview.querySelector('[data-print-play="p1"]');
  const p2Before = preview.querySelector('[data-print-play="p2"]');
  p1Before.getBoundingClientRect = () => ({ left: 40, top: 60, width: 520, height: 220 });
  p2Before.getBoundingClientRect = () => ({ left: 40, top: 300, width: 520, height: 220 });

  const snap1 = capturePrintPreviewState(preview);
  assert.ok(snap1);
  assert.equal(snap1.prevLayout, 'playbook');
  assert.equal(snap1.items.size, 2);

  // Switch to 9-up wristband grid
  preview.dataset.layout = 'wristband';
  preview.innerHTML = `
    <article class="print-page wristband" data-print-layout="wristband">
      <div class="print-heading"><strong>Eagles</strong><span>WRISTBAND · Offense</span></div>
      <div class="print-cards">
        ${Array.from({ length: 9 }, (_, i) => `<section class="print-card" data-print-play="p${i + 1}">0${i + 1}</section>`).join('')}
      </div>
    </article>
  `;
  preview.querySelectorAll('.print-card').forEach((card, i) => {
    const col = i % 3, row = Math.floor(i / 3);
    card.getBoundingClientRect = () => ({ left: 40 + col * 176, top: 60 + row * 120, width: 164, height: 108 });
  });

  f.recordedAnimations.length = 0;
  const result = morphPrintPreview(preview, snap1, { layout: 'wristband' });
  assert.equal(result.morphedCount, 2, 'shared plays p1 and p2 FLIP-morph from 2-up into 3x3 cells');
  assert.equal(result.enteredCount, 7, 'newly visible wristband cells p3..p9 cascade in');
  assert.ok(f.recordedAnimations.some(a => a.options.duration === 280 && String(a.frames[0]?.transform).includes('scale(')));

  // Switch from wristband cards to Call Sheet table rows
  const snap2 = capturePrintPreviewState(preview);
  preview.dataset.layout = 'callsheet';
  preview.innerHTML = `
    <article class="print-page callsheet" data-print-layout="callsheet">
      <div class="print-heading"><strong>Eagles</strong><span>CALL SHEET · Offense</span></div>
      <table><tbody>
        ${Array.from({ length: 9 }, (_, i) => `<tr data-print-play="p${i + 1}"><td>${i + 1}</td><td>Play ${i + 1}</td></tr>`).join('')}
      </tbody></table>
    </article>
  `;
  preview.querySelectorAll('tbody tr').forEach((row, i) => {
    row.getBoundingClientRect = () => ({ left: 40, top: 70 + i * 28, width: 520, height: 26 });
  });
  const rowResult = morphPrintPreview(preview, snap2, { layout: 'callsheet' });
  assert.equal(rowResult.morphedCount, 9, 'all 9 wristband plays condense smoothly into call-sheet rows');

  // Reduced motion suppresses snapshot & morph completely
  f.pref.matches = true;
  assert.equal(capturePrintPreviewState(preview), null);
});

test('M5 & M8 live editor integration: drag-drop Madden landing + print layout quick-switch bar', async t => {
  const sample = catalog.plays.find(p => p.team === 'eagles');
  await loadEditableEntries([sample.id]);
  const win = new Window({ url: 'http://localhost:3000/local.html', width: 1440, height: 960 });
  const doc = win.document;
  doc.body.innerHTML = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8').split('<body>')[1].split('</body>')[0];
  win.localStorage.setItem(STORAGE_KEY, encodeWorkspace(starterWorkspace()));
  win.localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify({ dismissed: true, completed: [] }));
  win.Element.prototype.animate = () => ({ cancel() {}, finished: Promise.resolve() });

  const globals = ['window', 'document', 'navigator', 'localStorage', 'location', 'history', 'Image', 'Blob', 'requestAnimationFrame', 'cancelAnimationFrame', 'fetch'];
  const prior = Object.fromEntries(globals.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)]));
  for (const n of globals) {
    Object.defineProperty(globalThis, n, {
      configurable: true,
      value: n === 'fetch'
        ? async () => new Response(JSON.stringify(catalog), { headers: { 'Content-Type': 'application/json' } })
        : ['requestAnimationFrame', 'cancelAnimationFrame'].includes(n) ? win[n].bind(win) : win[n],
    });
  }
  t.after(async () => {
    win.dispatchEvent(new win.Event('pagehide'));
    await win.happyDOM.abort();
    for (const [n, d] of Object.entries(prior)) {
      if (d) Object.defineProperty(globalThis, n, d);
      else delete globalThis[n];
    }
  });

  await import(`../web/app.js?m5-m8-integration=${Date.now()}`);
  const q = s => doc.querySelector(s);

  // --- M5: Drag & drop Madden card onto .madden-drop-target ---
  q('[data-action="madden-library"]').click();
  const deadline = Date.now() + 3000;
  while (!q('.madden-card') && Date.now() < deadline) await new Promise(r => setTimeout(r, 15));
  const maddenCard = q('.madden-card');
  assert.ok(maddenCard);

  const transfer = new win.DataTransfer();
  const dragEv = type => {
    const ev = new win.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'dataTransfer', { value: transfer });
    return ev;
  };
  maddenCard.dispatchEvent(dragEv('dragstart'));
  assert.equal(maddenCard.classList.contains('is-dragging'), true);
  assert.equal(doc.body.classList.contains('madden-dragging'), true);

  const dropzone = q('.madden-drop-target');
  dropzone.dispatchEvent(dragEv('drop'));
  assert.equal(doc.body.classList.contains('madden-dragging'), false);
  assert.equal(dropzone.classList.contains('is-drop-snap'), true);

  while (q('.madden-panel')?.getAttribute('aria-busy') === 'true' && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 15));
  }
  const saved = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY));
  const importedPlay = saved.plays.at(-1);
  const landedCard = q(`[data-action="choose:${importedPlay.id}"]`);
  assert.ok(landedCard);
  assert.equal(landedCard.classList.contains('play-card-landed'), true, 'imported play card receives golden landing sweep');
  q('[data-madden="close"]').click();

  // --- M8: Print modal segmented layout quick-switch & synchronous #print-root ---
  q('[data-action="print"]').click();
  const scopeSelect = q('#print-scope');
  scopeSelect.value = 'all';
  scopeSelect.dispatchEvent(new win.Event('change', { bubbles: true }));

  assert.equal(q('.print-layout-bar').dataset.activeLayout, 'playbook');
  q('[data-print-layout-pick="wristband"]').click();
  assert.equal(q('#print-layout').value, 'wristband');
  assert.equal(q('.print-layout-bar').style.getPropertyValue('--print-layout-index'), '1');
  assert.equal(q('[data-print-layout-pick="wristband"]').getAttribute('aria-pressed'), 'true');
  assert.equal(q('#print-preview').dataset.layout, 'wristband');
  assert.equal(doc.querySelectorAll('#print-root .wristband .print-card').length, 9);

  q('[data-print-layout-pick="callsheet"]').click();
  assert.equal(q('#print-layout').value, 'callsheet');
  assert.equal(q('.print-layout-bar').style.getPropertyValue('--print-layout-index'), '2');
  assert.equal(doc.querySelectorAll('#print-root .callsheet tbody tr').length, saved.plays.length);
  q('[data-action="close-modal"]').click();
});
