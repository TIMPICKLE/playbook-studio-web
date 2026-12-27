import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApi, MAX_BODY } from '../server/api.mjs';
import { discardRejectedLocalBody } from '../server/http.mjs';
import { database } from './helpers/db.mjs';

function upload({ origin = 'http://127.0.0.1:8787', path = '/api/workspaces', method = 'POST', body = '{}', size = 2 } = {}) {
  const headers = new Headers({ origin, 'content-type': 'application/json' });
  if (size !== null) headers.set('content-length', String(size));
  return new Request(origin + path, { method, headers, body, duplex: 'half' });
}

test('local early denials drain unread uploads without parsing them or changing the error', async t => {
  const DB = database(t);
  for (const origin of ['http://127.0.0.1:8787', 'http://localhost:38144', 'http://[::1]:8787']) {
    const request = upload({ origin, method: 'PUT', body: '??' });
    const response = await handleApi(request, { DB }, null);
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, '请先登录');
    assert.equal(request.bodyUsed, true);
    assert.equal(request.body.locked, false);
  }
  const disabled = upload({ path: '/api/auth/bootstrap' });
  assert.equal((await handleApi(disabled, { DB }, null)).status, 404);
  assert.equal(disabled.bodyUsed, true);
  assert.equal(DB.sql.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
});

test('regular writes still parse the body and remote refusals leave it untouched', async t => {
  const DB = database(t);
  const body = JSON.stringify({ title: 'Playbook' });
  const created = await handleApi(upload({ body, size: body.length }), { DB }, { userId: 'owner', email: 'coach@example.com' });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).title, 'Playbook');
  const remote = upload({ origin: 'https://playbook.test' });
  assert.equal((await handleApi(remote, { DB }, null)).status, 401);
  assert.equal(remote.bodyUsed, false);
});

test('unbounded, oversized, missing and already owned bodies are skipped', async () => {
  for (const size of [null, 0, -2, '2e0', '0x2', '2.0', '+2', MAX_BODY + 1]) {
    const request = upload({ size });
    await discardRejectedLocalBody(request);
    assert.equal(request.bodyUsed, false, String(size));
  }
  await discardRejectedLocalBody(upload({ body: null, size: 0 }));
  const request = upload();
  const reader = request.body.getReader();
  await discardRejectedLocalBody(request);
  assert.equal(request.body.locked, true);
  assert.equal(request.bodyUsed, false);
  reader.releaseLock();
  assert.equal(await request.text(), '{}');
  await discardRejectedLocalBody(request);
});

test('multi-chunk bodies reach EOF, but overlong or fragmented streams are cancelled', async () => {
  for (const [size, chunk, count, expectedCancel] of [[MAX_BODY, MAX_BODY / 2, 2, false], [1, 2, 2, true], [2, 0, 2, true], [2048, 1, 2048, true]]) {
    let cancelled = false, sent = 0;
    const body = new ReadableStream({
      pull(controller) {
        if (sent++ < count) controller.enqueue(new Uint8Array(chunk));
        else controller.close();
      },
      cancel() { cancelled = true; },
    });
    await discardRejectedLocalBody(upload({ body, size }));
    assert.equal(body.locked, false);
    assert.equal(cancelled, expectedCancel, String(size));
  }
});

test('a stalled or disconnected client cannot hold a denial open or replace it', { timeout: 3000 }, async t => {
  const DB = database(t);
  let cancelled = false;
  for (const body of [
    new ReadableStream({ cancel() { cancelled = true; return new Promise(() => {}); } }),
    new ReadableStream({ start(controller) { controller.error(new Error('closed')); } }),
  ]) {
    assert.equal((await handleApi(upload({ body }), { DB }, null)).status, 401);
    assert.equal(body.locked, false);
  }
  assert.equal(cancelled, true);
});
