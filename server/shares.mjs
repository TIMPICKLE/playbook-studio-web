import { validatePlay } from '../web/model.js';
import { fail, json, readJson } from './http.mjs';

const iso = time => new Date(time).toISOString();
const dates = row => ({ createdAt: iso(row.created_at), expiresAt: iso(row.expires_at) });
const conflict = () => json({ error: '战术本已更新，请刷新后重新分享', code: 'revision_conflict' }, 409);

export async function readShare(db, digest, userId) {
  const row = await db.prepare(`SELECT s.play_json,s.access,s.created_at,s.expires_at,s.revoked_at,m.role
    FROM shares s LEFT JOIN members m ON m.workspace_id=s.workspace_id AND m.user_id=?
    WHERE s.token_hash=?`).bind(userId ?? null, digest).first();
  if (!row) fail(404, '分享不存在');
  if (row.revoked_at !== null || row.expires_at <= Date.now()) fail(410, '分享已失效');
  if (row.access !== 'public') {
    if (!userId) fail(401, '请先登录');
    if (!row.role || row.access !== 'team') fail(403, '仅限团队成员查看');
  }
  return json({ play: JSON.parse(row.play_json), access: row.access, ...dates(row) });
}

function snapshot(record, playId, includeNotes) {
  const source = JSON.parse(record.data_json).plays.find(play => play.id === playId);
  if (!source) fail(404, '战术不存在');
  const play = validatePlay(source);
  play.favorite = false;
  if (!includeNotes) play.notes = '';
  for (const marker of play.players) {
    marker.name = '';
    delete marker.rosterId;
  }
  return play;
}

// Recheck live permissions inside each statement, including ownership of editor links.
const manageable = `EXISTS (SELECT 1 FROM members m WHERE m.workspace_id=shares.workspace_id
  AND m.user_id=? AND (m.role='owner' OR (m.role='editor' AND shares.access='team' AND shares.created_by=m.user_id)))`;

export async function manageShares(request, db, record, userId, path, { token, hash, revision }) {
  if (path.length === 3 && request.method === 'GET') {
    const rows = await db.prepare(`SELECT id,title,access,created_at,expires_at,play_id FROM shares
      WHERE workspace_id=? AND revoked_at IS NULL AND expires_at>? AND ${manageable}
      ORDER BY created_at DESC`).bind(record.id, Date.now(), userId).all();
    return json({ shares: rows.results.map(row => ({
      id: row.id, title: row.title, access: row.access, ...dates(row), playId: row.play_id,
    })) });
  }
  if (path.length === 4 && request.method === 'DELETE') {
    const result = await db.prepare(`UPDATE shares SET revoked_at=? WHERE workspace_id=? AND id=?
      AND revoked_at IS NULL AND ${manageable}`).bind(Date.now(), record.id, path[3], userId).run();
    if (!result.meta.changes) {
      const exists = await db.prepare('SELECT id FROM shares WHERE workspace_id=? AND id=? AND revoked_at IS NULL').bind(record.id, path[3]).first();
      if (!exists) fail(404, '分享不存在');
      fail(403, '无权撤销此分享');
    }
    return json({ ok: true });
  }
  if (path.length !== 3 || request.method !== 'POST') fail(404, '接口不存在');
  const body = await readJson(request, 4096);
  const { playId, access, days, includeNotes } = body;
  if (typeof playId !== 'string' || !playId.trim() || !['public', 'team'].includes(access)
      || ![1, 7, 30].includes(days) || typeof includeNotes !== 'boolean') fail(400, '分享参数不正确');
  if (access === 'public' && record.role !== 'owner') fail(403, '仅管理员可以公开分享');
  if (revision(body.revision) !== record.revision) return conflict();
  const play = snapshot(record, playId, includeNotes);
  const id = crypto.randomUUID(), secret = token(), now = Date.now(), expires = now + days * 86400000;
  const result = await db.prepare(`INSERT INTO shares(id,workspace_id,token_hash,access,play_id,title,play_json,created_by,created_at,expires_at)
    SELECT ?,w.id,?,?,?,?,?,m.user_id,?,? FROM workspaces w JOIN members m ON m.workspace_id=w.id
    WHERE w.id=? AND w.revision=? AND m.user_id=? AND (m.role='owner' OR (m.role='editor' AND ?='team'))`)
    .bind(id, await hash(secret), access, playId, play.title, JSON.stringify(play), now, expires, record.id, record.revision, userId, access).run();
  if (!result.meta.changes) return conflict();
  return json({ id, token: secret, expiresAt: iso(expires) }, 201);
}
