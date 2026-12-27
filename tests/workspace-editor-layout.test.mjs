import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { createBoardLayout } from '../web/board-layout.js';
import { SharedWorkspace } from '../web/cloud.js';

test('cloud editor measures the team bar on first entry and preserves manual height on reentry', async () => {
  const win = new Window({ width: 1440, height: 900 });
  const doc = win.document;
  const names = ['window', 'document', 'localStorage'];
  const previous = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, value: win[name] });
  try {
    doc.body.innerHTML = `<div id="cloud-root"><section class="home"></section></div>
      <nav class="workspace-nav"></nav><div class="workspace"><div id="field"></div></div>`;
    const cloudHeight = () => doc.querySelector('#cloud-root .cloud-bar') ? 57 : 1300;
    doc.querySelector('.workspace-nav').getBoundingClientRect = () => ({ bottom: cloudHeight() + 53 });
    doc.querySelector('#field').getBoundingClientRect = () => ({ top: cloudHeight() + 247 });
    const layout = createBoardLayout();
    const workspace = new SharedWorkspace({ showEditor: visible => { if (visible) layout.mount(); } });
    workspace.user = { id: 'coach', name: 'Coach', email: 'coach@example.test' };
    workspace.sync = { current: { id: 'book', title: 'Team', role: 'owner', revision: 1 }, canEdit: true };
    workspace.books = [workspace.current];
    workspace.renderHome = () => { doc.querySelector('#cloud-root').innerHTML = '<section class="home"></section>'; };

    const style = doc.querySelector('.workspace').style;
    workspace.setMode('editor');
    assert.equal(style.getPropertyValue('--workspace-document-top'), '110px');
    assert.equal(style.getPropertyValue('--board-height'), '492px');
    layout.setState({ height: 610 });
    workspace.setMode('home');
    workspace.setMode('editor');
    assert.equal(style.getPropertyValue('--workspace-document-top'), '110px');
    assert.equal(style.getPropertyValue('--board-height'), '610px');
  } finally {
    await win.happyDOM.abort();
    names.forEach((name, i) => {
      if (previous[i]) Object.defineProperty(globalThis, name, previous[i]);
      else delete globalThis[name];
    });
  }
});

test('desktop language controls follow the navigation only while the editor is visible', async () => {
  const win = new Window({ width: 1440, height: 900 });
  try {
    const doc = win.document;
    doc.body.dataset.workspaceMode = 'editor';
    doc.body.innerHTML = '<div id="workspace-navigation"></div><div id="app"></div><div class="locale-control"></div>';
    const controls = doc.querySelector('.locale-control');
    // happy-dom cannot evaluate the nested pointer query, so inspect the desktop rules directly.
    const sheet = new win.CSSStyleSheet();
    sheet.replaceSync(readFileSync(new URL('../web/theme.css', import.meta.url), 'utf8'));
    const desktop = [...sheet.cssRules].filter(rule => rule.conditionText?.includes('min-width:1181px'));
    const rule = desktop.flatMap(group => [...group.cssRules]).find(rule =>
      rule.selectorText?.includes('.locale-control') && controls.matches(rule.selectorText));
    assert.equal(rule?.style.position, 'absolute');
    assert.equal(rule.style.bottom, 'auto');
    doc.querySelector('#app').hidden = true;
    assert.equal(controls.matches(rule.selectorText), false, 'an empty team has no sticky header offset');
  } finally {
    await win.happyDOM.abort();
  }
});

test('compact drawers leave space for both undo and storage error notices', () => {
  const css = readFileSync(new URL('../web/theme.css', import.meta.url), 'utf8');
  assert.match(css, /\.compact-panel-open \.locale-control\[inert\]\s*\{\s*visibility:\s*hidden/, 'inactive landscape language controls cannot cover notices');
  for (const drawer of ['sidebar-open', 'inspector-open']) {
    const rules = css.split('}').filter(rule => rule.includes('.compact-panel-open') && rule.includes('.' + drawer));
    assert.ok(rules.some(rule => rule.includes('#toast') && rule.includes('left: calc(50%')), 'wide screens place the notice beside ' + drawer);
    assert.ok(rules.some(rule => rule.includes('#toast.visible') && rule.includes('var(--notice-space)')), 'small screens reserve space for visible notices in ' + drawer);
  }
});
