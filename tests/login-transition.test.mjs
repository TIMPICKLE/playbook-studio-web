import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { starterWorkspace } from '../web/model.js';

function createHost({ reduced = false, failWorkspaces = false } = {}) {
  const win = new Window({ url: 'https://playbook.test/editor/index.html', width: 1440, height: 900 });
  win.document.body.innerHTML = '<div id="cloud-root"></div><div id="app" hidden></div>';
  win.location.reload = () => {};
  const originalMatchMedia = win.matchMedia?.bind(win);
  win.matchMedia = query => {
    if (query.includes('prefers-reduced-motion')) return { matches: reduced, addEventListener() {}, removeEventListener() {} };
    return originalMatchMedia ? originalMatchMedia(query) : { matches: false, addEventListener() {}, removeEventListener() {} };
  };

  let authedUser = null;
  let loginCalls = 0;
  let logoutCalls = 0;
  const record = { id: 'book-c', title: 'C组 · 战术本', role: 'owner', revision: 1, data: starterWorkspace() };

  const names = ['window', 'document', 'location', 'localStorage', 'history', 'fetch'];
  const previous = Object.fromEntries(names.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)]));
  for (const name of names.filter(n => n !== 'fetch')) {
    Object.defineProperty(globalThis, name, { configurable: true, value: win[name] });
  }
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    value: async (path, options = {}) => {
      if (path === '/api/session') return Response.json({ user: authedUser });
      if (path === '/api/auth/login' && options.method === 'POST') {
        loginCalls++;
        authedUser = { id: 'u1', name: 'Coach TIM', username: 'coach_tim', email: 'tim@playbook.test', authMode: 'password' };
        return Response.json({ user: authedUser });
      }
      if (path === '/api/auth/logout' && options.method === 'POST') {
        assert.equal(options.body, undefined);
        logoutCalls++;
        authedUser = null;
        return Response.json({ success: true });
      }
      if (path === '/api/invites/example/accept' && options.method === 'POST') {
        assert.equal(options.body, undefined);
        return Response.json(record);
      }
      if (path === '/api/workspaces') {
        if (failWorkspaces) return Response.json({ error: '云端服务暂时不可用，请稍后重试' }, { status: 500 });
        return Response.json({ workspaces: [{ id: record.id, title: record.title, role: record.role, revision: 1 }] });
      }
      if (path.startsWith('/api/workspaces/book-c')) return Response.json(record);
      throw new Error(`Unexpected fetch: ${path}`);
    },
  });

  const q = selector => win.document.querySelector(selector);
  return {
    win,
    q,
    stats: () => ({ loginCalls, logoutCalls }),
    async close() {
      await win.happyDOM.abort();
      for (const name of names) {
        if (previous[name]) Object.defineProperty(globalThis, name, previous[name]);
        else delete globalThis[name];
      }
    },
  };
}

test('accepting an invitation opens the shared book without sending an unused JSON body', async t => {
  const host = createHost();
  t.after(() => host.close());
  const { SharedWorkspace } = await import('../web/cloud.js');
  const shared = new SharedWorkspace({ closeModal() {} });
  shared.inviteToken = 'example';
  history.replaceState(null, '', '?invite=example');
  shared.renderBar = () => {};
  shared.loadRecord = record => { assert.equal(record.id, 'book-c'); };
  await shared.handleAction({ dataset: { cloudAction: 'accept-invite' } });
  assert.equal(shared.inviteToken, '');
  assert.equal(shared.books[0].id, 'book-c');
  assert.equal(location.search, '?workspace=book-c');
});

test('Option A login kickoff curtain plays on login and replays after logout + password re-entry', async () => {
  const host = createHost();
  const { win, q, stats } = host;
  let shared;
  try {
    const { setLocale } = await import('../web/i18n.js');
    setLocale('zh-CN');
    const { SharedWorkspace } = await import(`../web/cloud.js?kickoff=${Date.now()}`);
    shared = new SharedWorkspace({
      showEditor: () => {},
      onData: () => {},
      onStatus: () => {},
      toast: () => {},
      loginTransitionTimings: { closeMs: 30, holdMs: 90, partMs: 40 },
    });
    await shared.init();
    assert.ok(q('#account-login'));

    // 1st password login
    q('#login-username').value = 'coach_tim';
    q('#login-password').value = 'strong-pass-123';
    const loginPromise = shared.performAction(q('[data-cloud-action="login"]'));

    await new Promise(resolve => win.setTimeout(resolve, 45));
    const curtain1 = q('.login-kickoff-curtain');
    assert.ok(curtain1, 'curtain mounts during first login');
    assert.match(curtain1.querySelector('.kickoff-title').textContent, /欢迎入列.*Coach TIM/);
    assert.match(curtain1.querySelector('[data-kickoff-meta]').textContent, /C组 · 战术本 · 管理员/);
    assert.ok(curtain1.querySelector('.kickoff-brand-mark .kickoff-arrow'));

    await loginPromise;
    assert.ok(q('#cloud-root .studio-home'), 'Studio Home is rendered behind parting curtains');
    assert.equal(q('.login-kickoff-curtain')?.dataset.kickoffPhase, 'parting');

    await shared.lastLoginTransition.finished;
    assert.equal(q('.login-kickoff-curtain'), null, 'curtain removes itself cleanly after parting');

    // Sign out -> returns to login form -> re-enter password -> plays curtain transition again!
    await shared.performAction(q('[data-cloud-action="logout"]'));
    assert.equal(stats().logoutCalls, 1);
    assert.ok(q('#account-login'), 'returned to login screen after logout');

    q('#login-username').value = 'coach_tim';
    q('#login-password').value = 'strong-pass-123';
    const secondLogin = shared.performAction(q('[data-cloud-action="login"]'));

    await new Promise(resolve => win.setTimeout(resolve, 20));
    const curtain2 = q('.login-kickoff-curtain');
    assert.ok(curtain2, 'curtain plays again after logout and password re-login');
    // Click curtain to fast-forward hold
    curtain2.click();
    await secondLogin;
    await shared.lastLoginTransition.finished;
    assert.equal(stats().loginCalls, 2);
    assert.equal(q('.login-kickoff-curtain'), null);
    assert.ok(q('#cloud-root .studio-home'));
  } finally {
    shared?.sync?.dispose?.();
    if (shared?.pollTimer) win.clearInterval(shared.pollTimer);
    await host.close();
  }
});

test('login kickoff curtain respects prefers-reduced-motion and removes cleanly on session load errors', async () => {
  // 1. Reduced motion bypasses curtain
  const reducedHost = createHost({ reduced: true });
  let shared1;
  try {
    const { SharedWorkspace } = await import(`../web/cloud.js?kickoff-rm=${Date.now()}`);
    shared1 = new SharedWorkspace({ showEditor: () => {}, onData: () => {}, onStatus: () => {}, toast: () => {} });
    await shared1.init();
    reducedHost.q('#login-username').value = 'coach_tim';
    reducedHost.q('#login-password').value = 'strong-pass-123';
    await shared1.performAction(reducedHost.q('[data-cloud-action="login"]'));
    assert.equal(shared1.lastLoginTransition.reduced, true);
    assert.equal(reducedHost.q('.login-kickoff-curtain'), null);
    assert.ok(reducedHost.q('#cloud-root .studio-home'));
  } finally {
    shared1?.sync?.dispose?.();
    if (shared1?.pollTimer) reducedHost.win.clearInterval(shared1.pollTimer);
    await reducedHost.close();
  }

  // 2. Session load failure clears curtain and exposes .cloud-gate recovery
  const errorHost = createHost({ failWorkspaces: true });
  let shared2;
  try {
    const { SharedWorkspace } = await import(`../web/cloud.js?kickoff-err=${Date.now()}`);
    shared2 = new SharedWorkspace({
      showEditor: () => {},
      onData: () => {},
      onStatus: () => {},
      toast: () => {},
      loginTransitionTimings: { closeMs: 20, holdMs: 200, partMs: 20 },
    });
    await shared2.init();
    errorHost.q('#login-username').value = 'coach_tim';
    errorHost.q('#login-password').value = 'strong-pass-123';
    await shared2.performAction(errorHost.q('[data-cloud-action="login"]'));
    assert.equal(errorHost.q('.login-kickoff-curtain'), null, 'curtain never blocks error recovery');
    assert.ok(errorHost.q('.cloud-gate'));
  } finally {
    shared2?.sync?.dispose?.();
    if (shared2?.pollTimer) errorHost.win.clearInterval(shared2.pollTimer);
    await errorHost.close();
  }
});
