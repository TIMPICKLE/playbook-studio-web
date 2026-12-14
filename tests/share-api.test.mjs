import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { database } from './helpers/db.mjs';
import { handleApi } from '../server/api.mjs';
import { starterWorkspace, validatePlay } from '../web/model.js';

async function setup(t) {
  const db = database(t);
  async function call(path, userId = 'owner', method = 'GET', body) {
    const response = await handleApi(new Request(`https://test.local/api/${path}`, {
      method, headers: { Origin: 'https://test.local', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }), { DB: db }, userId && { userId, email: `${userId}@example.org`, displayName: userId });
    return { status: response.status, body: await response.json() };
  }
  const data = starterWorkspace();
  data.plays[0].players[0].rosterId = data.roster[0].id;
  data.plays[0].players[1].name = 'Private Name';
  const result = await call('workspaces', 'owner', 'POST', { title: 'Private Team', data });
  assert.equal(result.status, 201);
  const { id, data: saved } = result.body;
  for (const role of ['editor', 'viewer']) {
    await call('workspaces', role);
    db.sql.prepare('INSERT INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,0)').run(id, role, role);
  }
  const path = `workspaces/${id}/shares`, play = saved.plays[0];
  const post = (changes = {}, user = 'owner') => call(path, user, 'POST', {
    playId: play.id, revision: 1, access: 'public', days: 7, includeNotes: false, ...changes,
  });
  return { db, call, post, path, play, saved, id };
}

test('public snapshot is fixed, sanitized before storage and listed without secrets', async t => {
  const { db, call, post, path, play, saved, id } = await setup(t);
  const made = await post();
  assert.equal(made.status, 201);
  const { token, id: shareId, expiresAt } = made.body;
  assert.deepEqual(made.body, { token, id: shareId, expiresAt });
  assert.match(token, /^[\w-]{43}$/);
  const row = db.sql.prepare('SELECT * FROM shares WHERE id=?').get(shareId);
  assert.equal(row.token_hash, createHash('sha256').update(token).digest('hex'));
  for (const secret of [token, saved.roster[0].id, saved.roster[0].name, 'Private Name', saved.plays[1].id, play.notes]) {
    assert.ok(!JSON.stringify(row).includes(secret));
  }
  const title = play.title;
  play.title = 'Changed';
  assert.equal((await call(`workspaces/${id}`, 'owner', 'PUT', { revision: 1, data: saved })).status, 200);
  const read = await call(`shares/${token}`, null);
  assert.equal(read.status, 200);
  const { play: snapshot, createdAt } = read.body;
  assert.deepEqual(read.body, { play: snapshot, access: 'public', createdAt, expiresAt });
  assert.equal(new Date(createdAt).toISOString(), createdAt);
  assert.equal(new Date(Date.parse(createdAt) + 7 * 86400000).toISOString(), expiresAt);
  assert.equal(snapshot.title, title);
  assert.equal(snapshot.notes, '');
  assert.deepEqual(validatePlay(snapshot).routes, play.routes);
  assert.deepEqual((await call(path)).body, { shares: [{ id: shareId, title, access: 'public', createdAt, expiresAt, playId: play.id }] });
});

test('team links require current membership and notes opt-in never includes identities', async t => {
  const { call, post, play, id } = await setup(t);
  const made = await post({ access: 'team', includeNotes: true, days: 1 }, 'editor');
  assert.equal(made.status, 201);
  const url = `shares/${made.body.token}`;
  assert.equal((await call(url, null)).status, 401);
  assert.equal((await call(url, 'other')).status, 403);
  const read = await call(url, 'viewer');
  assert.equal(read.body.play.notes, play.notes);
  assert.ok(read.body.play.players.every(p => !p.name && !p.rosterId));
  await call(`workspaces/${id}/members/viewer`, 'owner', 'DELETE');
  assert.equal((await call(url, 'viewer')).status, 403);
});

test('management is scoped by role, creator and workspace; revoked and expired links disappear', async t => {
  const { db, call, post, path } = await setup(t);
  assert.equal((await post({}, 'editor')).status, 403);
  assert.equal((await post({ access: 'team' }, 'viewer')).status, 403);
  assert.equal((await call(path, 'viewer')).status, 403);
  const a = (await post({ access: 'team' })).body;
  const b = (await post({ access: 'team' }, 'editor')).body;
  const c = (await post({ days: 30 })).body;
  assert.equal((await call(path)).body.shares.length, 3);
  assert.deepEqual((await call(path, 'editor')).body.shares.map(s => s.id), [b.id]);
  const other = await call('workspaces', 'owner', 'POST', { title: 'Other' });
  assert.equal((await call(`workspaces/${other.body.id}/shares/${a.id}`, 'owner', 'DELETE')).status, 404);
  assert.equal((await call(`${path}/${a.id}`, 'editor', 'DELETE')).status, 403);
  assert.equal((await call(`${path}/${a.id}`, 'viewer', 'DELETE')).status, 403);
  assert.equal((await call(`${path}/${b.id}`, 'editor', 'DELETE')).status, 200);
  assert.equal((await call(`shares/${b.token}`)).status, 410);
  const d = (await post({ access: 'team' }, 'editor')).body;
  assert.equal((await call(`${path}/${d.id}`, 'owner', 'DELETE')).status, 200);
  db.sql.prepare('UPDATE shares SET expires_at=0 WHERE id=?').run(c.id);
  assert.equal((await call(`shares/${c.token}`, null)).status, 410);
  assert.equal((await call(`shares/${'x'.repeat(43)}`, null)).status, 404);
  assert.deepEqual((await call(path)).body.shares.map(s => s.id), [a.id]);
});

test('invalid input, missing plays and stale revisions create no links', async t => {
  const { call, post, path } = await setup(t);
  for (const bad of [{ days: 2 }, { days: '1' }, { access: 'all' }, { includeNotes: 'false' }, { includeNotes: undefined }, { revision: 0 }, { playId: null }]) {
    assert.equal((await post(bad)).status, 400);
  }
  assert.equal((await post({ playId: 'unknown' })).status, 404);
  const stale = await post({ revision: 2 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'revision_conflict');
  assert.deepEqual((await call(path)).body.shares, []);
});
