import { fieldSVG } from './field.js';
import { getLocale } from './i18n.js';
import { escapeHTML as escape } from './model.js';
import QRCode from './vendor/qr.js';

function qrSVG(url, label) {
  const qr = new QRCode(0, 0); // Auto version, medium error correction.
  qr.addData(url);
  qr.make();
  const size = qr.getModuleCount();
  let path = '';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (qr.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
    }
  }
  return `<svg class="share-qr" role="img" aria-label="${label}" viewBox="-4 -4 ${size + 8} ${size + 8}" shape-rendering="crispEdges">
    <rect x="-4" y="-4" width="${size + 8}" height="${size + 8}" fill="white"/><path fill="black" d="${path}"/></svg>`;
}

export function openShare({ play, settings, workspace, request, isCurrent }) {
  if (!document.querySelector('link[data-share-css]')) {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = new URL('./share-controller.css', import.meta.url).href;
    style.dataset.shareCss = '';
    document.head.append(style);
  }
  document.querySelector('dialog.coach-share')?.close();
  const locale = getLocale();
  const text = (zh, en) => locale === 'en' ? en : zh;
  const { id, role, revision } = workspace ?? {};
  const { id: playId, title, notes } = play;
  const endpoint = `/api/workspaces/${encodeURIComponent(id)}/shares`;
  const nav = document.defaultView.navigator;
  const team = text('仅团队成员', 'Team members only');
  const anyone = text('任何持有链接的人', 'Anyone with the link');
  const stale = text('战术有变更，请同步后重新打开分享。', 'The play changed. Sync and reopen sharing.');
  const expiry = value => text('到期时间：', 'Expires ') + new Date(value).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const button = (action, label) => `<button type="button" data-share="${action}">${label}</button>`;
  const dialog = document.createElement('dialog');
  dialog.className = 'coach-share';
  dialog.lang = locale;
  dialog.setAttribute('aria-labelledby', 'coach-share-heading');
  dialog.innerHTML = `<div class="share-head"><h2 id="coach-share-heading">${text('分享战术', 'Share play')}</h2>
    ${button('close', text('关闭', 'Close'))}</div><div class="share-body"></div><p role="status"></p>`;
  const find = selector => dialog.querySelector(selector);
  const action = key => find(`[data-share="${key}"]`);
  const body = find('.share-body');
  const status = message => { find('[role=status]').textContent = message; };
  const allowed = id && ['owner', 'editor'].includes(role);
  let created = null;
  let pending = false;
  action('close').onclick = () => dialog.close();
  dialog.oncancel = event => { if (pending) event.preventDefault(); };
  dialog.onclose = () => { created = null; dialog.remove(); };
  dialog.onkeydown = event => event.stopPropagation();
  document.body.append(dialog);
  if (allowed) compose();
  else status(text('仅战术本管理员和编辑者可以分享。', 'Only playbook owners and editors can share.'));
  dialog.showModal();
  return dialog;

  function compose() {
    status('');
    const preview = { ...play, notes: '', players: play.players.map(player => ({ ...player, name: '', rosterId: undefined })) };
    body.innerHTML = `<div class="share-grid">
      <figure>${fieldSVG(preview, { ...settings, showNames: false }, { thumbnail: true, prefix: 'share-preview' })}
        <figcaption><strong>${escape(title)}</strong><p>${text('只读快照，不显示球员姓名。后续修改不会同步。', 'Read-only snapshot without player names. Later edits stay private.')}</p><div class="share-notes"></div></figcaption>
      </figure>
      <form><label>${text('谁可以查看', 'Who can view')}<select name="access">
        ${role === 'owner' ? `<option value="public">${anyone}</option>` : ''}<option value="team">${team}</option></select></label>
        <p class="share-access"></p>
        <label>${text('有效期', 'Link lifetime')}<select name="days">${[1, 7, 30].map(n => `<option value="${n}">${n}${text(' 天', n === 1 ? ' day' : ' days')}</option>`).join('')}</select></label>
        <label class="share-check"><input type="checkbox" name="includeNotes">${text('包含教练笔记', 'Include coaching notes')}</label>
        <button type="submit" data-share="create">${text('创建链接', 'Create link')}</button>
      </form></div>${button('manage', text('管理分享链接', 'Manage links'))}`;
    const form = find('form');
    const access = find('[name=access]');
    const include = find('[name=includeNotes]');
    const update = () => {
      find('.share-access').textContent = access.value === 'team' ? text('查看时需要登录。', 'Sign-in required.') : text('无需登录，链接可被转发。', 'No sign-in required. Anyone can forward it.');
      find('.share-notes').textContent = include.checked ? notes : '';
    };
    form.onchange = update;
    update();
    action('manage').onclick = manage;
    const current = () => workspace.revision === revision && isCurrent();
    if (!current()) { action('create').disabled = true; status(stale); }
    form.onsubmit = async event => {
      event.preventDefault();
      if (pending || created) return;
      if (!current()) { action('create').disabled = true; status(stale); return; }
      const payload = { playId, revision, access: role === 'owner' ? access.value : 'team', days: Number(find('[name=days]').value), includeNotes: include.checked };
      pending = true;
      dialog.querySelectorAll('button,select,input').forEach(control => { control.disabled = true; });
      status(text('正在创建…', 'Creating link…'));
      try {
        const result = await request(endpoint, { method: 'POST', body: payload });
        if (!dialog.open) return;
        if (!result?.token || !result.id) throw new Error('Invalid share');
        const url = new URL('./share.html', document.location.href);
        url.hash = result.token;
        created = { id: result.id, url: url.href, expiresAt: result.expiresAt, access: payload.access };
        showLink();
      } catch (error) {
        const conflict = error.status === 409 || error.payload?.code === 'revision_conflict';
        form.querySelectorAll('select,input').forEach(control => { control.disabled = false; });
        action('create').disabled = conflict;
        action('manage').disabled = false;
        status(conflict ? stale : text('未能确认创建结果，请先检查分享列表。', 'Could not confirm creation. Check Manage links before retrying.'));
      } finally {
        pending = false;
        action('close').disabled = false;
      }
    };
  }

  function showLink() {
    status('');
    const { url, access, expiresAt } = created;
    let qr;
    try { qr = qrSVG(url, text('扫码查看战术', 'Scan to view play')); }
    catch { qr = text('二维码不可用，请复制链接。', 'QR unavailable. Copy the link instead.'); }
    body.innerHTML = `<div class="share-grid share-ready"><div class="share-code">${qr}</div>
      <div><strong>${escape(title)}</strong><p>${access === 'team' ? team : anyone}<br>${expiry(expiresAt)}</p>
      <p>${text('关闭后无法再次获取此链接。', 'Copy this link before closing. It won’t be shown again.')}</p>
      <div class="share-copy"><input readonly aria-label="${text('分享链接', 'Share link')}">${button('copy', text('复制', 'Copy'))}</div>
      <div class="share-actions">${typeof nav.share === 'function' ? button('native', text('系统分享', 'Share…')) : ''}
      <a target="_blank" rel="noopener noreferrer">${text('预览战术', 'Preview play')}</a></div></div></div>
      ${button('manage', text('管理分享链接', 'Manage links'))}`;
    find('a').href = url;
    const input = find('input');
    input.value = url;
    input.onclick = () => input.select();
    action('copy').focus();
    action('copy').onclick = async () => {
      try { await nav.clipboard.writeText(url); if (input.isConnected) status(text('链接已复制', 'Link copied')); }
      catch {
        if (!input.isConnected) return;
        input.focus(); input.select();
        status(text('已选中链接，请手动复制。', 'Link selected. Copy it manually.'));
      }
    };
    if (action('native')) action('native').onclick = async () => {
      try { await nav.share({ title, url }); }
      catch (error) { if (input.isConnected && error.name !== 'AbortError') status(text('分享失败，请复制链接。', 'Could not share. Copy the link instead.')); }
    };
    action('manage').onclick = manage;
  }

  async function manage() {
    body.innerHTML = `<div class="share-head"><h3>${role === 'owner' ? text('战术本有效链接', 'Active playbook links') : text('我的团队链接', 'My team links')}</h3>${button('back', text('返回', 'Back'))}</div><div class="share-list"></div>`;
    const list = find('.share-list');
    const back = action('back');
    back.onclick = () => created ? showLink() : compose();
    back.focus();
    status(text('正在加载…', 'Loading links…'));
    try {
      const { shares } = await request(endpoint);
      if (!list.isConnected) return;
      status(shares.length ? '' : text('暂无有效链接。', 'No active links.'));
      for (const share of shares) {
        const row = document.createElement('div');
        row.className = 'share-row';
        const details = document.createElement('div');
        details.innerHTML = `<strong>${escape(share.title)}</strong><p>${share.access === 'public' ? anyone : team} · ${expiry(share.expiresAt)}</p>`;
        const controls = document.createElement('div');
        controls.className = 'share-actions';
        row.append(details, controls);
        list.append(row);
        function reset() {
          controls.innerHTML = button('revoke', text('撤销', 'Revoke'));
          controls.firstElementChild.onclick = () => {
            controls.innerHTML = button('cancel', text('取消', 'Cancel')) + button('confirm', text('确认撤销', 'Confirm revoke'));
            controls.firstElementChild.focus();
            controls.firstElementChild.onclick = reset;
            controls.lastElementChild.onclick = async () => {
              list.querySelectorAll('button').forEach(b => { b.disabled = true; });
              back.disabled = true;
              status(text('正在撤销…', 'Revoking…'));
              try {
                await request(`${endpoint}/${encodeURIComponent(share.id)}`, { method: 'DELETE' });
                if (created?.id === share.id) created = null;
                row.remove();
                status(text('链接已撤销。', 'Link revoked.'));
              } catch { status(text('撤销失败，请重试。', 'Could not revoke. Try again.')); }
              finally {
                list.querySelectorAll('button').forEach(b => { b.disabled = false; });
                back.disabled = false;
                back.focus();
              }
            };
          };
        }
        reset();
      }
    } catch {
      if (!list.isConnected) return;
      status(text('无法加载分享链接。', 'Could not load links.'));
      list.innerHTML = button('retry', text('重试', 'Retry'));
      action('retry').onclick = manage;
    }
  }
}
