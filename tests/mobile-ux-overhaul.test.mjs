import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { readFileSync } from 'node:fs';
import { STORAGE_KEY } from '../web/model.js';

function readWeb(rel) {
  return readFileSync(new URL(`../web/${rel}`, import.meta.url), 'utf8');
}

test('mobile-studio.css is loaded after component-layout.css and cached by sw.js', () => {
  const html = readWeb('index.html');
  const compIdx = html.indexOf('./component-layout.css');
  const mobileIdx = html.indexOf('./mobile-studio.css');
  assert.ok(compIdx > 0, 'component-layout.css should be linked in index.html');
  assert.ok(mobileIdx > compIdx, 'mobile-studio.css must load after component-layout.css');

  const sw = readWeb('sw.js');
  assert.ok(sw.includes("'./mobile-studio.css'"), 'sw.js must precache ./mobile-studio.css');

  const css = readWeb('mobile-studio.css');
  assert.ok(css.includes('.stage-dock .draw-tools'), 'mobile-studio.css defines horizontal draw-tools rail');
  assert.ok(css.includes('scroll-snap-type: x proximity'), 'draw-tools uses smooth scroll-snap on phone');
  assert.ok(css.includes('.sheet-handle'), 'bottom sheet drag handle is styled');
  assert.ok(css.includes('[data-has-selection]'), 'compact-nav selection dot indicator is styled');

  const zh = readWeb('locales/zh-CN.js');
  const en = readWeb('locales/en.js');
  assert.ok(zh.includes('"editor.ball_movement": "橄榄球移动轨迹"'), 'zh-CN.js uses 橄榄球移动轨迹 for ball movement');
  assert.equal(zh.includes('画清路线'), false, 'zh-CN.js omits retired 画清路线 tagline');
  assert.equal(zh.includes('editor.draw_the_routes_understand_the_game'), false);
  assert.equal(en.includes('editor.draw_the_routes_understand_the_game'), false);
});

test('mobile gestures, quick inspector entry, AI tab transition, and pinch-to-zoom work cleanly on phone', async t => {
  const win = new Window({ url: 'http://localhost:3000/local.html', width: 390, height: 844 });
  win.document.body.innerHTML = readWeb('index.html').split('<body>')[1].split('</body>')[0];
  const names = ['window', 'document', 'navigator', 'localStorage', 'location', 'Image', 'Blob', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const previous = Object.fromEntries(names.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)]));
  for (const n of names) {
    Object.defineProperty(globalThis, n, {
      configurable: true,
      value: ['requestAnimationFrame', 'cancelAnimationFrame'].includes(n) ? win[n].bind(win) : win[n],
    });
  }
  const doc = win.document;
  const q = s => doc.querySelector(s);
  const pointer = (node, type, x, y, { id = 1, primary = true } = {}) =>
    node.dispatchEvent(new win.PointerEvent(type, {
      bubbles: true, cancelable: true, button: 0,
      pointerId: id, pointerType: 'touch', isPrimary: primary, clientX: x, clientY: y,
    }));

  try {
    await import(`../web/app.js?mobileUx=${Date.now()}`);

    await t.test('a single tap opens the assistant from the rail without opening Properties', () => {
      const open = q('.compact-nav [data-action="assistant-task"]');
      assert.ok(open, 'the assistant is a permanent action on the compact rail');
      assert.equal(open.getAttribute('aria-controls'), q('.ba-panel').id);
      assert.equal(open.getAttribute('aria-expanded'), 'false');
      open.click();
      assert.equal(q('.ba-panel').hidden, false);
      assert.equal(open.getAttribute('aria-expanded'), 'true');
      assert.equal(q('.workspace').classList.contains('inspector-open'), false);
      q('[data-ba="close"]').click();
      assert.equal(open.getAttribute('aria-expanded'), 'false');
    });

    await t.test('the comparison slider and a two-finger zoom leave the local AI proposal intact', async () => {
      const before = win.localStorage.getItem(STORAGE_KEY);
      q('[data-ba="open"]').click();
      try {
        q('[data-ba="mirror"]').click();
        for (let i=0; i<20 && !q('[data-ba="compare"]'); i++) await new Promise(resolve=>setImmediate(resolve));
        const preview = q('#field .assistant-preview');
        assert.ok(preview, 'the built-in mirror action creates a real preview');
        q('[data-ba="compare"]').click();
        const slider = q('.assistant-compare-range');
        pointer(slider, 'pointerdown', 185, 150);
        slider.value = '75';
        slider.dispatchEvent(new win.Event('input', { bubbles: true }));
        pointer(slider, 'pointerup', 255, 150);
        assert.ok(slider.isConnected, 'touching the slider must not dismiss comparison');
        assert.equal(q('.pitch-stage').style.getPropertyValue('--compare-split'), '75%');
        q('[data-ba="compare"]').click();
        const pitch = q('.pitch-viewport');
        pointer(pitch, 'pointerdown', 100, 110);
        pointer(pitch, 'pointerdown', 200, 110, {id:2,primary:false});
        pointer(pitch, 'pointermove', 255, 110, {id:2,primary:false});
        pointer(pitch, 'pointerup', 255, 110, {id:2,primary:false});
        pointer(pitch, 'pointerup', 100, 110);
        assert.equal(q('#board-zoom-value').textContent, '155%');
        assert.ok(preview.isConnected, 'zooming is a view change');
        assert.ok(q('[data-ba="rehearse"]'));
        assert.equal(win.localStorage.getItem(STORAGE_KEY),before);
      } finally {
        q('[data-ba="discard"]')?.click();
        q('[data-ba="close"]').click();
        q('[data-board-action="fit"]').click();
      }
    });

    await t.test('touching the field during rehearsal does not raise an edit warning', () => {
      q('.editor-mode [data-action="rehearse-mode"]').click();
      try {
        const toast = q('#toast');
        toast.classList.remove('visible');
        pointer(q('.pitch-viewport'), 'pointerdown', 110, 100);
        pointer(q('.pitch-viewport'), 'pointerup', 110, 100);
        assert.equal(toast.classList.contains('visible'), false);
        assert.ok(q('#field').classList.contains('is-rehearsal'));
      } finally {
        q('.editor-mode [data-action="edit-mode"]').click();
      }
    });

    await t.test('rehearsal budgets its taller transport before the next orientation change', () => {
      const field = q('#field'), dock = q('.stage-dock'), nav = q('.compact-nav');
      const height = () => parseFloat(q('.workspace').style.getPropertyValue('--board-height'));
      const measure = (node, read) => {
        const original = node.getBoundingClientRect;
        node.getBoundingClientRect = read;
        return () => { node.getBoundingClientRect = original; };
      };
      const restore = [
        measure(field, () => ({top: 410})),
        measure(dock, () => ({height: field.classList.contains('is-rehearsal') ? 170 : 56})),
        measure(nav, () => ({height: 60})),
      ];
      try {
        win.happyDOM.setWindowSize({width: 768, height: 1024});
        win.dispatchEvent(new win.Event('resize'));
        const initial = height();
        q('.editor-mode [data-action="rehearse-mode"]').click();
        assert.ok(height() < initial);
        assert.ok(410 + height() + 170 + 60 <= 1024, 'the transport clears the fixed rail');
        q('.editor-mode [data-action="edit-mode"]').click();
        assert.equal(height(), initial);
      } finally {
        restore.forEach(reset => reset());
        q('.editor-mode [data-action="edit-mode"]').click();
        win.happyDOM.setWindowSize({width: 390, height: 844});
        win.dispatchEvent(new win.Event('resize'));
      }
    });

    await t.test('swipe left dismisses sidebar drawer; short swipe keeps it open', () => {
      q('.compact-nav [data-action="sidebar"]').click();
      assert.equal(q('.workspace').classList.contains('sidebar-open'), true);

      // Short swipe (-24px) must not dismiss
      const sidebar = q('.sidebar');
      pointer(sidebar, 'pointerdown', 240, 220);
      pointer(sidebar, 'pointermove', 216, 222);
      pointer(sidebar, 'pointerup', 216, 222);
      assert.equal(q('.workspace').classList.contains('sidebar-open'), true);

      // Full left swipe (-96px) dismisses cleanly and clears inline styles
      pointer(sidebar, 'pointerdown', 240, 220);
      pointer(sidebar, 'pointermove', 144, 224);
      pointer(sidebar, 'pointerup', 144, 224);
      assert.equal(q('.workspace').classList.contains('sidebar-open'), false);
      assert.equal(sidebar.style.transform, '');
    });

    await t.test('swipe down from bottom sheet header dismisses inspector; scrolled content does not', () => {
      q('.compact-nav [data-action="inspector-panel"]').click();
      assert.equal(q('.workspace').classList.contains('inspector-open'), true);
      assert.ok(q('.inspector-panel .sheet-handle'), 'sheet handle should exist in inspector panel header');

      // When inspector content is scrolled down, dragging inside content should NOT dismiss
      const inspector = q('.inspector-panel .inspector');
      inspector.scrollTop = 120;
      pointer(inspector, 'pointerdown', 180, 420);
      pointer(inspector, 'pointermove', 182, 540);
      pointer(inspector, 'pointerup', 182, 540);
      assert.equal(q('.workspace').classList.contains('inspector-open'), true);

      // Dragging down from panel heading dismisses even when content is scrolled
      const heading = q('.inspector-panel .panel-heading');
      pointer(heading, 'pointerdown', 180, 260);
      pointer(heading, 'pointermove', 182, 360);
      pointer(heading, 'pointerup', 182, 360);
      assert.equal(q('.workspace').classList.contains('inspector-open'), false);
    });

    await t.test('switching to AI Assistant tab from mobile inspector closes sheet so assistant is visible', () => {
      q('.compact-nav [data-action="inspector-panel"]').click();
      assert.equal(doc.body.classList.contains('compact-panel-open'), true);

      const aiTab = q('[data-action="assistant-task"]');
      assert.ok(aiTab, 'assistant-task button should exist');
      aiTab.click();

      assert.equal(doc.body.classList.contains('compact-panel-open'), false, 'compact-panel-open must be removed so docked AI panel is not hidden');
      assert.equal(q('.workspace').classList.contains('inspector-open'), false);
      const aiPanel = q('.board-ai .ba-panel');
      assert.ok(aiPanel && !aiPanel.hidden, 'board assistant panel should be open and unhidden');

      // Close assistant cleanly
      q('.board-ai [data-ba="close"]')?.click();
    });

    await t.test('selecting a player exposes quick Properties button in field context and toggles compact-nav selection dot', () => {
      const nav = q('.compact-nav');
      assert.equal(nav.hasAttribute('data-has-selection'), false);

      const svg = q('#field .pitch-svg');
      svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 });
      svg.getScreenCTM = () => ({ inverse: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) });

      pointer(q('#field [data-player]'), 'pointerdown', 300, 400);
      pointer(q('#field'), 'pointerup', 300, 400);

      assert.equal(nav.hasAttribute('data-has-selection'), true, 'compact-nav should show selection indicator');
      const quickProps = q('#field-context [data-action="inspector-panel"]');
      assert.ok(quickProps, 'field-context should include compact quick Properties trigger');

      quickProps.click();
      assert.equal(q('.workspace').classList.contains('inspector-open'), true);
      q('.inspector-panel .panel-close').click();
      q('[data-action="clear-selection"]').click();
      assert.equal(nav.hasAttribute('data-has-selection'), false);
    });

    await t.test('two-finger pinch on empty pitch zooms smoothly within 100-300%', () => {
      const viewport = q('.pitch-viewport');
      viewport.getBoundingClientRect = () => ({ left: 0, top: 0, width: 370, height: 320 });
      assert.equal(q('#board-zoom-value').textContent, '100%');

      // Two fingers start 100px apart on empty viewport, then spread to 180px apart (1.8x)
      pointer(viewport, 'pointerdown', 120, 160, { id: 10, primary: true });
      pointer(viewport, 'pointerdown', 220, 160, { id: 11, primary: false });
      pointer(viewport, 'pointermove', 80, 160, { id: 10, primary: true });
      pointer(viewport, 'pointermove', 260, 160, { id: 11, primary: false });
      pointer(viewport, 'pointerup', 80, 160, { id: 10, primary: true });
      pointer(viewport, 'pointerup', 260, 160, { id: 11, primary: false });

      assert.equal(q('#board-zoom-value').textContent, '180%');

      // Reset to 100% via fit
      q('[data-board-action="fit"]').click();
      assert.equal(q('#board-zoom-value').textContent, '100%');
    });

    await t.test('copy polish and play-more-menu progressive disclosure work and auto-close on item click', () => {
      const footer = q('.app-footer');
      assert.ok(footer, '.app-footer should exist');
      assert.equal(footer.textContent.includes('画清路线'), false, '.app-footer must not contain 画清路线');
      assert.ok(q('.inspector').textContent.includes('橄榄球移动轨迹'), 'inspector uses 橄榄球移动轨迹 copy');

      const moreMenu = q('.play-actions .play-more-menu');
      assert.ok(moreMenu, '.play-more-menu should exist inside .play-actions');
      for (const action of ['mirror', 'duplicate', 'madden-library', 'export', 'print', 'help']) {
        assert.ok(moreMenu.querySelector(`[data-action="${action}"]`), `play-more-menu includes ${action}`);
      }

      moreMenu.open = true;
      moreMenu.querySelector('[data-action="help"]').click();
      assert.equal(moreMenu.open, false, '.play-more-menu must auto-close when a menu item is clicked');
      q('[data-action="close-modal"]')?.click();

      moreMenu.open = true;
      q('.play-header h1').click();
      assert.equal(moreMenu.open, false, '.play-more-menu auto-closes on outside click');
    });
  } finally {
    await win.happyDOM.abort();
    for (const n of names) {
      if (previous[n]) Object.defineProperty(globalThis, n, previous[n]);
      else delete globalThis[n];
    }
  }
});
