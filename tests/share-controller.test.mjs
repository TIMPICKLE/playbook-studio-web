import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { starterWorkspace } from '../web/model.js';
import { setLocale } from '../web/i18n.js';
import { openShare } from '../web/share-controller.js';

const base = '/api/workspaces/book/shares';
const url = 'https://coach.test/editor/share.html#secret-123';
const link = { id: 'one', token: 'secret-123', expiresAt: '2030-01-01T00:00:00Z' };
function setup(t, role = 'owner', locale = 'en') {
  const win = new Window({ url: 'https://coach.test/editor/?workspace=book#old', settings: { disableCSSFileLoading: true } });
  globalThis.document = win.document;
  globalThis.localStorage = win.localStorage;
  setLocale(locale);
  t.after(() => { delete globalThis.document; delete globalThis.localStorage; win.close(); });
  const { plays: [play], settings } = starterWorkspace();
  play.notes = 'Private call';
  play.players[0].name = 'Private name';
  const calls = [];
  const options = { play, settings, workspace: { id: 'book', revision: 8, role }, isCurrent: () => true,
    request: async (path, opts = {}) => {
      calls.push([path, opts]);
      if (opts.method === 'POST') return link;
      if (opts.method === 'DELETE') return { ok: true };
      return { shares: [{ id: 'one', title: '<img>', access: 'team', expiresAt: link.expiresAt }] };
    } };
  const find = selector => document.querySelector(selector);
  const click = async action => { find(`[data-share="${action}"]`).click(); await new Promise(resolve => setImmediate(resolve)); };
  return { options, calls, find, click, nav: win.navigator };
}

test('owner previews a redacted snapshot and shares one fragment URL by QR, copy and native share', async t => {
  const { options, calls, find, click, nav } = setup(t);
  let copied, shared;
  nav.clipboard.writeText = async value => { copied = value; };
  nav.share = async data => { shared = data; };
  openShare(options);
  assert.ok(find('link[href$="share-controller.css"]'));
  assert.ok(find('dialog figure svg'));
  assert.doesNotMatch(find('dialog').innerHTML, /Private/);
  assert.equal(find('[name=access]').value,'public');
  assert.equal(find('[name=days]').value,'1');
  find('[name=days]').value = '30';
  find('[name=includeNotes]').click();
  assert.match(find('dialog').textContent, /Private call/);
  await click('create');
  assert.deepEqual(calls, [[base, { method: 'POST', body: { playId: options.play.id, revision: 8, access: 'public', days: 30, includeNotes: true } }]]);
  assert.equal(find('dialog a').href, url);
  assert.ok(find('.share-qr path').getAttribute('d').length > 500);
  await click('copy');
  await click('native');
  assert.equal(copied, url);
  assert.equal(shared.url, url);
  await click('manage');
  assert.equal(find('dialog img'), null);
  await click('revoke');
  assert.equal(calls.length, 2);
  await click('confirm');
  assert.deepEqual(calls.slice(1), [[base, {}], [`${base}/one`, { method: 'DELETE' }]]);
  assert.doesNotMatch(find('dialog').innerHTML, /secret-123/);
});

test('editor defaults to team only, one day, no notes, and cannot double-submit', async t => {
  const { options, calls, find, click } = setup(t, 'editor', 'zh-CN');
  openShare(options);
  assert.match(find('dialog').textContent, /分享/);
  assert.equal(find('option[value=public]'), null);
  await Promise.all([click('create'), click('create')]);
  assert.deepEqual(calls, [[base, { method: 'POST', body: { playId: options.play.id, revision: 8, access: 'team', days: 1, includeNotes: false } }]]);
  assert.equal(find('[data-share=native]'), null);
});

test('stale revision blocks creation, not management', async t => {
  const { options, calls, click } = setup(t);
  let current = true;
  openShare({ ...options, isCurrent: () => current });
  current = false;
  await click('create');
  assert.equal(calls.length, 0);
  await click('manage');
  assert.deepEqual(calls, [[base, {}]]);
});

test('viewer cannot create or manage', t => {
  const { options, find, calls } = setup(t, 'viewer');
  openShare(options);
  assert.equal(find('[data-share=create], [data-share=manage]'), null);
  assert.equal(calls.length, 0);
});
