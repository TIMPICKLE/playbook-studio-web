import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';

const styles = ['cloud.css', 'book-switcher.css'].map(name =>
  readFileSync(new URL('../web/' + name, import.meta.url), 'utf8').replace(/@import[^;]+;/g, '')
).join('\n');

for (const width of [601, 720, 1041, 1181, 1200, 1251, 1280, 1440]) {
  test(`cloud header at ${width}px reserves Save now and lets long labels shrink`, async () => {
    const win = new Window({ width, height: 768 });
    try {
      const doc = win.document;
      const style = doc.createElement('style');
      style.textContent = styles;
      doc.head.append(style);
      doc.body.className = 'cloud-enabled';
      doc.body.innerHTML = `<header class="cloud-bar">
        <button class="workspace-picker workspace-current-card"><span class="workspace-current-copy"><small>Current playbook</small></span></button>
        <div class="cloud-sync">
          <button class="cloud-status"><i></i><span>Cloud workspace update failed. A local copy has been saved.</span></button>
          <button class="save-now">Save now</button>
        </div>
        <nav class="cloud-bar-actions"><button>← Workspace</button></nav>
      </header>`;
      const css = selector => win.getComputedStyle(doc.querySelector(selector));
      assert.equal(css('.save-now').flexShrink, '0');
      assert.equal(parseFloat(css('.cloud-status').minWidth), 0);
      assert.equal(css('.cloud-status span').overflow, 'hidden');
      assert.equal(css('.cloud-status span').textOverflow, 'ellipsis');
      assert.equal(css('.workspace-current-copy small').textOverflow, 'ellipsis');
      const basis = css('.workspace-current-card').flexBasis;
      if (width <= 720) {
        assert.ok(basis.endsWith('%') && parseFloat(basis) <= 50, 'the book and sync controls share a row');
      } else {
        assert.ok(basis.endsWith('px') && parseFloat(basis) <= 170, 'reserve space for the English navigation');
      }
    } finally {
      await win.happyDOM.abort();
    }
  });
}

test('compact team feedback leaves action notices, drawers, dialogs and the AI panel alone', async () => {
  const win = new Window({ width: 390, height: 844 });
  try {
    const doc = win.document;
    doc.documentElement.dataset.visualMode = 'traditional';
    doc.body.className = 'cloud-enabled';
    doc.body.dataset.workspaceMode = 'editor';
    doc.body.innerHTML = '<section class="ba-panel" hidden></section><div id="toast" data-type="info"></div>';
    const sheet = new win.CSSStyleSheet();
    sheet.replaceSync(styles);
    const selector = [...sheet.cssRules].flatMap(group => [...(group.cssRules || [])])
      .find(rule => rule.selectorText?.includes('#toast'))?.selectorText;
    assert.ok(selector);
    const notice = doc.querySelector('#toast');
    assert.equal(notice.matches(selector), true);
    for (const state of ['compact-panel-open', 'modal-open', 'madden-open']) {
      doc.body.classList.add(state);
      assert.equal(notice.matches(selector), false);
      doc.body.classList.remove(state);
    }
    doc.querySelector('.ba-panel').hidden = false;
    assert.equal(notice.matches(selector), false);
    doc.querySelector('.ba-panel').hidden = true;
    notice.dataset.type = 'error';
    assert.equal(notice.matches(selector), false);
    notice.dataset.type = 'info';
    notice.innerHTML = '<span class="toast-actions"></span>';
    assert.equal(notice.matches(selector), false);
  } finally {
    await win.happyDOM.abort();
  }
});
