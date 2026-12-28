import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { readFileSync } from 'node:fs';
import { STORAGE_KEY, decodeWorkspace, encodeWorkspace } from '../web/model.js';

test('DOM integration: edit, route drawing, undo, formation, playback, import UI and print layouts', async t => {
  const win = new Window({ url: 'http://localhost:3000/', width: 1440, height: 1000 });
  win.document.body.innerHTML = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8').split('<body>')[1].split('</body>')[0];
  const names = ['window', 'document', 'navigator', 'localStorage', 'location', 'history', 'Image', 'Blob', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const previous = Object.fromEntries(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, value: typeof win[name] === 'function' && ['requestAnimationFrame', 'cancelAnimationFrame'].includes(name) ? win[name].bind(win) : win[name] });
  await import(`../web/app.js?test=${Date.now()}`);
  const doc = win.document, query = s => doc.querySelector(s), click = action => { const node = query(`[data-action="${action}"]`); assert.ok(node, `action exists: ${action}`); node.click(); };
  const change = (selector, value) => { const node = query(selector); assert.ok(node, selector); node.value = value; node.dispatchEvent(new win.Event('change', { bubbles: true })); };
  const pointer = (node, type, x = 700, y = 400) => node.dispatchEvent(new win.PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y, pointerId: 1 }));
  const geometry = () => { const svg = query('#field svg'); svg.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 }); };
  try {
    await t.test('guest home opens the local roster and the editor can assign its players', () => {
      const nav = action => query(`[data-cloud-action="${action}"]`).click();
      for (const action of ['enter-editor', 'enter-roster', 'enter-analysis']) assert.ok(query(`[data-cloud-action="${action}"]`));
      assert.equal(query('#app').hidden, true);
      assert.equal(query('#account-login'), null);
      nav('enter-roster');
      const root = query('#roster-root');
      assert.equal(root.hidden, false);
      root.querySelector('[data-roster-tab="directory"]').click();
      root.querySelector('[data-roster="team"]').click();
      root.querySelector('.roster-page > .roster-dialog input[name="name"]').value = 'Practice squad';
      root.querySelector('.roster-page > .roster-dialog [type="submit"]').click();
      root.querySelector('[data-roster="add"]').click();
      for (const [key, value] of Object.entries({ name: 'New Player', number: '88', position: 'TE' })) {
        root.querySelector(`.roster-page > .roster-dialog input[name="${key}"]`).value = value;
      }
      root.querySelector('.roster-page > .roster-dialog [type="submit"]').click();
      const saved = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY));
      const added = saved.roster.find(player => player.name === 'New Player');
      assert.equal(added.position, 'TE');
      assert.equal(added.number, '88');
      assert.equal(saved.team.name, 'Practice squad');
      assert.match(root.querySelector('.roster-results tbody').textContent, /New Player/);
      root.querySelector('[data-cloud-action="home"]').click();
      assert.equal(root.hidden, true);
      nav('enter-editor');
      assert.equal(query('#app').hidden, false);
      assert.equal(query('#app [data-action="team"]'), null);
      const marker = query('#field [data-player]');
      marker.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      const selector = query('[data-prop="roster"]');
      assert.match(selector.textContent, /New Player/);
      change('[data-prop="roster"]', added.id);
      const assigned = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays[0].players.find(player => player.id === marker.dataset.player);
      assert.equal(assigned.name, added.name);
      click('clear-selection');
    });
    await t.test('seed UI renders actual starter plays and an editable pitch', () => { assert.match(query('h1').textContent, /Mesh/); assert.equal(doc.querySelectorAll('.play-card').length, 5); assert.equal(doc.querySelectorAll('#field [data-player]').length, 11); assert.ok(query('#field svg[role="application"]')); });
    await t.test('AI edits keep a visible preview across view changes and reload after a line type change', async () => {
      const saved = () => win.localStorage.getItem(STORAGE_KEY);
      const original = decodeWorkspace(saved());
      const player = original.plays[0].players.find(item => item.label === 'X');
      const operations = [{kind:'route', playerId:player.id, concept:'post', depthYards:12}];
      const originalFetch = globalThis.fetch;
      let changedView = false;
      const ba = action => query(`[data-ba="${action}"]`);
      const until = async predicate => {
        const deadline = Date.now() + 5000;
        while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
        assert.ok(predicate(), 'expected AI editor state');
      };
      globalThis.fetch = async (url, init) => {
        assert.equal(url, 'https://api.openai.com/v1/chat/completions');
        const turns = JSON.parse(init.body).messages.filter(message => message.role === 'tool').length;
        const [name, args] = turns === 0 ? ['resolve_player', {role:'X'}]
          : turns === 1 ? ['preview_edit', {operations}]
          : ['submit_result', {result:{kind:'edit', summary:'X post', operations}}];
        return new Response(JSON.stringify({choices:[{message:{role:'assistant',content:null,tool_calls:[{
          id:`tool-${turns}`,type:'function',function:{name,arguments:JSON.stringify(args)}
        }]}}]}));
      };
      const send = async () => {
        const prompt = query('[data-ba-prompt]');
        prompt.value = 'X 跑 12 码 post';
        prompt.dispatchEvent(new win.Event('input', {bubbles:true}));
        ba('send').click();
        await until(() => query('.assistant-preview') && ba('apply'));
      };
      try {
        ba('open').click(); ba('settings').click();
        query('[data-ba-key]').value = 'test-provider-key';
        ba('done').click();
        await send();
        const before = saved();
        const preview = query('.assistant-preview');
        assert.equal(preview.getAttribute('aria-hidden'), 'true');
        assert.equal(preview.hasAttribute('tabindex'), false);
        assert.equal(preview.querySelector('[tabindex], .route-hit, .player-hit'), null);
        const marker = query(`#field .pitch-stage > .pitch-svg [data-player="${player.id}"]`);
        pointer(marker, 'pointerdown');
        assert.equal(query('.assistant-preview'), null, 'pointer capture takes over the presentation immediately');
        pointer(query('#field'), 'pointerup');
        assert.equal(saved(), before);
        ba('apply').click();
        await until(() => query('.assistant-preview') && ba('apply')?.textContent === '应用修改');
        click('grid'); click('theme'); changedView = true;
        assert.ok(query('.assistant-preview'));
        assert.equal(ba('apply').textContent, '应用修改');
        assert.equal(saved(), before);
        ba('rehearse').click();
        assert.equal(query(`.assistant-preview [data-player="${player.id}"]`).style.visibility, '');
        click('edit-mode');
        assert.equal(query('.assistant-preview'), null);
        assert.equal(ba('rehearse'), null);
        assert.equal(ba('apply').textContent, '重新预览');
        ba('apply').click();
        await until(() => query('.assistant-preview') && ba('apply')?.textContent === '应用修改');
        assert.equal(saved(), before);
        ba('rehearse').click(); ba('apply').click();
        await until(() => ba('undo'));
        const post = decodeWorkspace(saved()).plays[0].routes.find(route => route.intent?.concept === 'post');
        assert.ok(post);
        change('[data-prop="kind"]', 'block');
        const block = decodeWorkspace(saved()).plays[0].routes.find(route => route.id === post.id);
        assert.equal(block.kind, 'block');
        assert.equal(block.intent, undefined);
        click('undo');
        assert.deepEqual(decodeWorkspace(saved()).plays[0].routes.find(route => route.id === post.id).intent, post.intent);
        click('undo');
        assert.deepEqual(decodeWorkspace(saved()), original);
      } finally {
        ba('close')?.click();
        if (changedView) { click('grid'); click('theme'); }
        globalThis.fetch = originalFetch;
      }
    });
    await t.test('switching presentation mode repaints the existing pitch and preserves the local playbook', () => {
      const svg = query('#field .pitch-stage > .pitch-svg');
      const flatPaint = svg.querySelector('.yard-lines').outerHTML;
      const saved = win.localStorage.getItem(STORAGE_KEY);
      query('[data-effects-mode="digital"]').click();
      assert.equal(query('#field .pitch-stage > .pitch-svg'), svg);
      assert.equal(svg.dataset.fieldSurface, 'enamel');
      assert.ok(svg.querySelector('[data-field-mark="los"]'));
      query('[data-effects-mode="traditional"]').click();
      assert.equal(svg.dataset.fieldSurface, undefined);
      assert.equal(svg.querySelector('.yard-lines').outerHTML, flatPaint);
      assert.equal(win.localStorage.getItem(STORAGE_KEY), saved);
    });
    await t.test('repeated field themes preserve yard lines, the independent grid choice, focus and panel state', () => {
      const sidebar=query('.sidebar'), inspector=query('.inspector'), search=query('#search'), theme=query('[data-action="theme"]'), grid=query('[data-action="grid"]');
      const saved=win.localStorage.getItem(STORAGE_KEY), lineCount=doc.querySelectorAll('#field .yard-lines line').length;
      const dark=query('#field svg > rect').getAttribute('fill');
      sidebar.scrollTop=120;inspector.scrollTop=80;theme.focus();
      for(let i=0;i<10;i++){
        click('theme');
        assert.equal(doc.querySelectorAll('#field .yard-lines line').length,lineCount);
        assert.equal(doc.querySelectorAll('#field .yard-lines text').length,19);
        assert.equal(grid.getAttribute('aria-pressed'),'true');
      }
      assert.equal(query('#field svg > rect').getAttribute('fill'),dark);
      assert.equal(query('[data-action="theme"]'),theme);assert.equal(doc.activeElement,theme);
      assert.equal(query('.sidebar'),sidebar);assert.equal(query('.inspector'),inspector);assert.equal(query('#search'),search);
      assert.equal(sidebar.scrollTop,120);assert.equal(inspector.scrollTop,80);
      click('grid');assert.equal(grid.getAttribute('aria-pressed'),'false');
      for(let i=0;i<4;i++){click('theme');assert.equal(doc.querySelectorAll('#field .yard-lines line').length,1);}
      click('grid');assert.equal(grid.getAttribute('aria-pressed'),'true');
      assert.equal(doc.querySelectorAll('#field .yard-lines line').length,lineCount);
      assert.equal(win.localStorage.getItem(STORAGE_KEY),saved);
      sidebar.scrollTop=0;inspector.scrollTop=0;
    });
    await t.test('search preserves input, pitch, inspector and IME composition; errors have explicit recovery', () => {
      const input = query('#search'), field = query('#field svg'), inspector = query('.inspector');
      input.focus(); input.dispatchEvent(new win.CompositionEvent('compositionstart', { bubbles: true }));
      input.value = 'Mesh · 浅交叉'; input.dispatchEvent(new win.InputEvent('input', { bubbles: true, isComposing: true }));
      assert.equal(doc.querySelectorAll('.play-card').length, 5);
      input.dispatchEvent(new win.CompositionEvent('compositionend', { bubbles: true }));
      assert.equal(doc.querySelectorAll('.play-card').length, 1);
      assert.equal(query('#search'), input); assert.equal(query('#field svg'), field); assert.equal(query('.inspector'), inspector);
      assert.equal(doc.activeElement, input);
      input.value = ''; input.dispatchEvent(new win.Event('input', { bubbles:true }));
      assert.equal(doc.querySelectorAll('.play-card').length, 5);
      const saved = globalThis.localStorage;
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { setItem() { throw new Error('quota'); } } });
      click('favorite');
      assert.equal(query('#toast').dataset.type, 'error'); assert.equal(query('#toast').getAttribute('role'), 'alert');
      assert.ok(query('#toast [data-action="download-json"]'));
      assert.ok(query('#toast .toast-icon svg'), 'error toast shows its icon');
      Object.defineProperty(globalThis, 'localStorage', { configurable:true, value:saved }); click('undo');
    });
    await t.test('board resizing preserves the live SVG, drafts and playbook; cancellation, keyboard and reset work', async () => {
      geometry(); pointer(query('#field [data-player]'), 'pointerdown', 400, 500); pointer(query('#field'), 'pointerup', 400, 500); click('tool:route'); geometry(); pointer(query('#field'), 'pointerdown', 500, 350);
      const before = win.localStorage.getItem(STORAGE_KEY), svg = query('#field svg'), points = query('.context-player').textContent;
      const initial = Number(query('#board-height').value), handle = query('[data-board-resize="height"]');
      pointer(handle, 'pointerdown', 500, 500); pointer(handle, 'pointermove', 500, 550); pointer(handle, 'pointerup', 500, 640);
      assert.equal(Number(query('#board-height').value), initial + 140);
      assert.equal(query('#field svg'), svg); assert.equal(query('.context-player').textContent, points); assert.equal(win.localStorage.getItem(STORAGE_KEY), before);
      assert.equal(JSON.parse(win.localStorage.getItem('playbook-studio-board-layout-v1')).height, initial + 140);
      pointer(handle, 'pointerdown', 500, 640); pointer(handle, 'pointermove', 500, 740); await new Promise(resolve => win.requestAnimationFrame(resolve)); pointer(handle, 'pointercancel', 500, 740);
      assert.equal(Number(query('#board-height').value), initial + 140); assert.equal(doc.body.classList.contains('board-resizing'), false);
      const width = query('[data-board-resize="width"]'); pointer(width, 'pointerdown', 900, 500); pointer(width, 'pointerup', 840, 500);
      assert.equal(width.getAttribute('aria-valuenow'), '380');
      width.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); assert.equal(width.getAttribute('aria-valuenow'), '360');
      query('[data-board-action="expand"]').click(); assert.equal(query('.workspace').classList.contains('board-expanded'), true);
      assert.equal(query('#field svg'), svg); assert.equal(query('.context-player').textContent, points); assert.equal(win.localStorage.getItem(STORAGE_KEY), before);
      click('cancel-draft'); doc.body.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); assert.equal(query('.workspace').classList.contains('board-expanded'), false);
      query('[data-board-action="reset"]').click(); assert.equal(Number(query('#board-height').value), initial); assert.equal(width.getAttribute('aria-valuenow'), '320');
      assert.deepEqual(JSON.parse(win.localStorage.getItem('playbook-studio-board-layout-v1')), {}); click('clear-selection');
    });
    await t.test('editing persists a validated backup and undo restores the name', () => { change('[data-prop="title"]', 'Integration Test'); assert.match(query('h1').textContent, /Integration Test/); assert.equal(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays[0].title, 'Integration Test'); click('undo'); assert.match(query('h1').textContent, /Mesh/); click('redo'); assert.match(query('h1').textContent, /Integration Test/); });
    await t.test('route pointer sequence creates an editable route with correct origin', () => {
      geometry(); const player = query('#field [data-player]'); pointer(player, 'pointerdown', 400, 500); pointer(query('#field'), 'pointerup', 400, 500); click('tool:route'); geometry(); pointer(query('#field'), 'pointerdown', 480, 430); geometry(); pointer(query('#field'), 'pointerdown', 580, 350); click('finish-route');
      assert.ok(query('[data-prop="duration"]')); assert.ok(query('#field [data-point]'));
      const data = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)), route = data.plays[0].routes.at(-1), owner = data.plays[0].players.find(p => p.id === route.playerId); assert.deepEqual(route.points[0], { x: owner.x, y: owner.y }); assert.equal(route.points.length, 3); assert.ok(query('[data-action="undo"]').disabled === false);
    });
    await t.test('player drag moves all attached geometry as one unit', () => {
      click('clear-selection'); geometry(); const before = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)), player = query('#field [data-player]'); pointer(player, 'pointerdown', 400, 500); geometry(); pointer(query('#field'), 'pointermove', 419.28, 515.2); pointer(query('#field'), 'pointerup', 419.28, 515.2);
      const after = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)); assert.ok(Math.abs(after.plays[0].players[0].x - before.plays[0].players[0].x - 2) < 1e-6);
      assert.ok(Math.abs(after.plays[0].players[0].y - before.plays[0].players[0].y - 2) < 1e-6); click('clear-selection');
    });
    await t.test('double mirror restores persisted geometry', () => { const before = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)); click('mirror'); click('mirror'); const after = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)); assert.ok(Math.abs(after.plays[0].players[0].x - before.plays[0].players[0].x) < 1e-9); });
    await t.test('new play creation honors league size and filtering', () => { click('new'); change('#new-count', '7'); query('#new-title').value = '7 Man Demo'; click('create-play'); assert.match(query('h1').textContent, /7 Man Demo/); assert.equal(doc.querySelectorAll('#field [data-player]').length, 7); assert.equal(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays.length, 9); });
    await t.test('custom formation can be saved and applied without carrying routes', () => { click('save-formation'); query('#formation-name').value = 'My 7 Man'; click('confirm-formation'); assert.ok(query('#apply-formation').textContent.includes('My 7 Man')); change('#apply-formation', 'builtin:Gun Doubles'); assert.equal(doc.querySelectorAll('#field [data-player]').length, 7); assert.equal(doc.querySelectorAll('#field [data-route]').length, 0); });
    await t.test('playback controls toggle, timeline scrubbing moves real player nodes', async () => { click('book:offense'); const first = query('.play-card'); first.click(); const before = query('#field [data-player]').getAttribute('transform'); click('play'); assert.ok(query('[aria-label="暂停战术"]')); click('play'); query('#timeline').value = '4'; query('#timeline').dispatchEvent(new win.Event('input', { bubbles: true })); await new Promise(resolve=>win.requestAnimationFrame(resolve)); assert.equal(query('#timeline').value, '4'); assert.match(query('#time-label').textContent, /4.0/); assert.notEqual(query('#field [data-player]').getAttribute('transform'), before); click('reset'); assert.match(query('#time-label').textContent, /0.0/); assert.equal(query('#field [data-player]').getAttribute('transform'), before); });
    await t.test('print previews provide playbook, wristband and call-sheet content', () => { click('print'); assert.ok(query('.print-preview .print-card')); change('#print-scope', 'all'); change('#print-layout', 'wristband'); assert.equal(doc.querySelectorAll('#print-root .print-card').length, 9); assert.equal(doc.querySelectorAll('#print-root .print-page').length, 1); change('#print-layout', 'callsheet'); assert.equal(doc.querySelectorAll('#print-root tbody tr').length, 9); click('close-modal'); });
    await t.test('editor exports include diagrams and playbook backups', () => {
      click('export');
      for (const action of ['download-svg', 'download-png', 'download-json', 'download-play']) assert.ok(query(`[data-action="${action}"]`));
      click('close-modal');
    });
    await t.test('deleting an entire play is recoverable through undo', () => { const before = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays.length; click('delete-play'); click('confirm-delete'); assert.equal(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays.length, before - 1); click('undo'); assert.equal(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays.length, before); });
    await t.test('validated JSON import appends without discarding prior plays and undo restores all data', async () => {
      const before = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY));
      const incoming = { ...before, plays: [before.plays[0]], formations: [], roster: [], depthChart: { groups: [] } }, raw = encodeWorkspace(incoming), input = query('#import-input');
      Object.defineProperty(input, 'files', { configurable: true, value: [{ size: raw.length, text: async () => raw }] }); input.dispatchEvent(new win.Event('change', { bubbles: true })); await Promise.resolve(); await Promise.resolve();
      assert.ok(query('[data-action="confirm-import"]')); click('confirm-import');
      const after = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)); assert.equal(after.plays.length, before.plays.length + 1); assert.deepEqual(after.plays.slice(0, before.plays.length), before.plays); assert.notEqual(after.plays.at(-1).id, before.plays[0].id); click('undo'); assert.deepEqual(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)), before);
    });
    await t.test('unsupported imports fail before modifying persisted workspace', async () => {
      const before = win.localStorage.getItem(STORAGE_KEY), input = query('#import-input'), raw = '{"format":"playmaker-x","data":{}}';
      Object.defineProperty(input, 'files', { configurable: true, value: [{ size: raw.length, text: async () => raw }] }); input.dispatchEvent(new win.Event('change', { bubbles: true })); await Promise.resolve(); await Promise.resolve();
      assert.match(query('#toast').textContent, /导入失败/); assert.equal(win.localStorage.getItem(STORAGE_KEY), before); assert.ok(!query('[data-action="confirm-import"]'));
    });
    await t.test('selecting a defense previews the correct play size, preserves offense and supports undo', () => {
      const before = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)), selected = before.plays.find(p => query('h1').textContent.includes(p.title));
      assert.equal(before.settings.league, 7);
      const button = query('[data-action="defense-formation"]'); assert.ok(button); assert.match(button.textContent, /添加.*11 人制/);
      click('defense-formation');
      assert.equal(query('#defense-template').value,'4–3');
      assert.match(query('#defense-status').textContent,/4 名锋线.*3 名线卫.*4 名后卫/);
      assert.deepEqual(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)),before);
      query('#defense-apply').click();
      const after = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)), play = after.plays.find(p => p.id === selected.id), defenders = play.players.filter(p => p.side === 'defense');
      assert.equal(defenders.length, 11);
      assert.deepEqual(defenders.map(p => p.label), ['DE', 'DT', 'DT', 'DE', 'W', 'M', 'S', 'CB', 'CB', 'SS', 'FS']);
      assert.deepEqual(play.players.filter(p => p.side === 'offense'), selected.players); assert.deepEqual(play.routes, selected.routes); assert.deepEqual(play.ball, selected.ball);
      assert.match(query('[data-action="defense-formation"]').textContent, /重设/);
      click('defense-formation'); change('#defense-template','3–4');
      assert.match(query('#defense-status').textContent,/3 名锋线.*4 名线卫.*4 名后卫/);
      assert.deepEqual(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)),after);
      query('#defense-apply').click();
      const reset = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays.find(p => p.id === selected.id);
      assert.deepEqual(reset.players.filter(p => p.side === 'defense').map(p => p.label), ['LE','NT','RE','OLB','MLB','MLB','OLB','CB','CB','SS','FS']);
      assert.equal(reset.players.filter(p => p.side === 'defense').length, 11); assert.deepEqual(reset.players.filter(p => p.side === 'offense'), selected.players);
      click('undo'); assert.deepEqual(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)), after);
      click('undo'); assert.deepEqual(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)), before);
    });
    await t.test('formation replacement asks before clearing routes, cancel preserves data, and undo restores the confirmed change', () => {
      click('book:offense'); query('.play-card').click(); query('[data-action="clear-selection"]')?.click();
      const before = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY));
      change('#apply-formation', 'builtin:I Formation');
      assert.ok(query('[data-action="confirm-apply-formation"]'));
      assert.match(query('.modal-body').textContent, /清除.*路线/);
      click('close-modal'); assert.deepEqual(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)), before);
      change('#apply-formation', 'builtin:I Formation'); click('confirm-apply-formation');
      assert.equal(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays[0].routes.length, 0);
      click('undo'); assert.deepEqual(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)), before);
    });
    await t.test('unfinished route prompts before changing tools; keep and discard choices follow user intent', () => {
      query('[data-action="clear-selection"]')?.click(); geometry(); pointer(query('#field [data-player]'), 'pointerdown', 400, 500); pointer(query('#field'), 'pointerup', 400, 500); click('tool:route'); geometry(); pointer(query('#field'), 'pointerdown', 500, 350);
      assert.ok(query('.drawing-steps')); assert.match(query('.drawing-steps').textContent, /完成并保存/);
      click('tool:select'); assert.match(query('.modal h2').textContent, /还没有完成/);
      click('keep-drawing'); assert.ok(query('[data-action="finish-route"]'));
      click('tool:select'); click('discard-draft'); assert.equal(query('[data-action="finish-route"]'), null);
      assert.equal(query('[data-action="tool:select"]').getAttribute('aria-pressed'), 'true');
    });
    await t.test('empty play names show an inline error and keep the dialog open without creating data', () => {
      const before = win.localStorage.getItem(STORAGE_KEY); click('new'); query('#new-title').value = '  '; click('create-play');
      assert.ok(query('.modal')); assert.match(query('.form-feedback').textContent, /名字/); assert.equal(win.localStorage.getItem(STORAGE_KEY), before); click('close-modal');
    });
    await t.test('resetting existing defenders removes only their routes and repairs ball references', () => {
      const before = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY));
      click('add-player:defense'); const first = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays[0].players.at(-1);
      click('tool:route'); geometry(); pointer(query('#field'), 'pointerdown', 500, 300); click('finish-route'); click('clear-selection');
      click('add-player:defense'); const second = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays[0].players.at(-1); click('clear-selection');
      change('[data-ball="holderId"]', first.id); change('[data-ball="receiverId"]', second.id);
      const withDefenders = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY));
      click('defense-formation');
      assert.match(query('#defense-effects').textContent,/清除.*路线.*球权/);
      click('close-modal');
      assert.deepEqual(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)), withDefenders);
      click('defense-formation'); query('#defense-apply').click(); const after = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)), play = after.plays[0];
      assert.equal(play.players.filter(p => p.side === 'defense').length, 11);
      assert.deepEqual(play.routes, before.plays[0].routes);
      assert.equal(play.ball.holderId, play.players.find(p => p.label === 'QB').id); assert.equal(play.ball.receiverId, '');
      assert.ok(play.routes.every(r => play.players.some(p => p.id === r.playerId)));
      click('undo'); assert.deepEqual(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)), withDefenders);
    });
    await t.test('editing a property keeps the inspector and the next field mounted, so changing focus does not swallow the next click', () => {
      query('[data-action="clear-selection"]')?.click();const inspector=query('.inspector'), name=query('[data-prop="title"]'), next=query('[data-prop="category"]');
      change('[data-prop="title"]','Stable inspector');assert.equal(query('.inspector'),inspector);assert.equal(query('[data-prop="title"]'),name);assert.equal(query('[data-prop="category"]'),next);assert.match(query('h1').textContent,/Stable inspector/);click('undo');
    });
    await t.test('drag batches pointer samples, preserves SVG nodes during movement, and commits the final position once', async () => {
      click('edit-mode');query('[data-action="clear-selection"]')?.click();geometry();const before=win.localStorage.getItem(STORAGE_KEY);
      pointer(query('#field [data-player]'),'pointerdown',400,500);geometry();const svg=query('#field svg'), player=query('#field [data-player]'), start=player.getAttribute('transform');
      for(let i=1;i<=20;i++)pointer(query('#field'),'pointermove',400+i,500+i);
      await new Promise(resolve=>win.requestAnimationFrame(resolve));
      assert.equal(query('#field svg'),svg);assert.equal(query('#field [data-player]'),player);assert.notEqual(player.getAttribute('transform'),start);assert.equal(win.localStorage.getItem(STORAGE_KEY),before);
      pointer(query('#field'),'pointerup',420,520);assert.notEqual(win.localStorage.getItem(STORAGE_KEY),before);click('undo');assert.deepEqual(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)),decodeWorkspace(before));
    });
    await t.test('live route preview never persists ghost points; backstep and same-tool clicks preserve the draft and HUD clicks reach their button', async () => {
      geometry();pointer(query('#field [data-player]'),'pointerdown',400,500);pointer(query('#field'),'pointerup',400,500);click('tool:route');geometry();
      const before=win.localStorage.getItem(STORAGE_KEY), svg=query('#field svg');pointer(query('#field'),'pointermove',650,300);
      await new Promise(resolve=>win.requestAnimationFrame(resolve));
      assert.equal(query('#field svg'),svg);assert.match(query('.draft-preview').getAttribute('d'),/ L/);assert.equal(query('.draft-cursor').getAttribute('visibility'),'visible');assert.equal(win.localStorage.getItem(STORAGE_KEY),before);
      pointer(query('#field'),'pointerdown',500,350);pointer(query('#field'),'pointerdown',600,250);click('tool:route');assert.match(query('.context-player').textContent,/2 个路线点/);
      click('undo-point');assert.match(query('.context-player').textContent,/1 个路线点/);assert.equal(win.localStorage.getItem(STORAGE_KEY),before);
      const finish=query('[data-action="finish-route"]');pointer(finish,'pointerdown',500,350);finish.click();assert.ok(query('[data-prop="duration"]'));const saved=decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays[0],route=saved.routes.at(-1);assert.equal(route.points.length,2);assert.equal(route.optional,false);assert.equal(saved.routes.filter(r=>r.playerId===route.playerId&&!r.optional&&['route','motion'].includes(r.kind)).length,1);click('undo');
    });
    await t.test('route selection, property edits, point commits and undo retain the live board stage and SVG',()=>{
      click('edit-mode');query('[data-action="clear-selection"]')?.click();
      const stage=query('#field .pitch-stage'),svg=query('#field .pitch-svg');
      const canvas=doc.createElement('canvas');canvas.className='digital-scene-canvas';stage.append(canvas);
      const retained=()=>{assert.equal(query('#field .pitch-stage'),stage);assert.equal(query('#field .pitch-svg'),svg);assert.equal(query('#field .digital-scene-canvas'),canvas);};
      try{
        const route=query('#field [data-route]');assert.ok(route);route.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));retained();
        change('[data-prop="duration"]','3.5');retained();
        assert.equal(query('[data-prop="duration"]').value,'3.5');
        const before=win.localStorage.getItem(STORAGE_KEY),handle=query('#field .point-handle');assert.ok(handle);
        geometry();pointer(handle,'pointerdown',500,350);pointer(query('#field'),'pointermove',530,320);pointer(query('#field'),'pointerup',530,320);retained();
        assert.notEqual(win.localStorage.getItem(STORAGE_KEY),before);click('undo');retained();
        assert.deepEqual(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)),decodeWorkspace(before));
        click('redo');retained();click('undo');retained();
      }finally{canvas.remove();}
    });
    await t.test('pausing and scrubbing keep the same player nodes; returning to edit restores initial positions without changing saved data', async () => {
      query('[data-action="clear-selection"]')?.click();const before=win.localStorage.getItem(STORAGE_KEY);click('play');const svg=query('#field svg'), player=query('#field [data-player]');click('play');assert.equal(query('#field svg'),svg);assert.equal(query('#field [data-player]'),player);
      query('#timeline').value='2.5';query('#timeline').dispatchEvent(new win.Event('input',{bubbles:true}));await new Promise(resolve=>win.requestAnimationFrame(resolve));assert.equal(query('#field svg'),svg);assert.equal(query('[data-action="rehearse-mode"]').getAttribute('aria-pressed'),'true');assert.match(query('#playback-phase').textContent,/传球中/);
      click('edit-mode');assert.equal(query('[data-action="edit-mode"]').getAttribute('aria-pressed'),'true');assert.match(query('#time-label').textContent,/0.0/);assert.equal(win.localStorage.getItem(STORAGE_KEY),before);
    });
  } finally { await win.happyDOM.abort(); for (const name of names) { const desc = previous[name]; if (desc) Object.defineProperty(globalThis, name, desc); else delete globalThis[name]; } }
});
