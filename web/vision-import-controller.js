import { getLocale } from './i18n.js';
import { getModelConnection, subscribeModelConnection } from './model-connection.js';
import { providerSupportsVision } from './model-protocol.js';
import { animationLength, escapeHTML as esc, validatePlay } from './model.js';
import { getPlayLeague, LEAGUE_SIZES } from './game-formats.js';
import { fieldSVG, updateAnimation } from './field.js';
import { requestVisionDiagrams, visionFailureMessage, VISION_LIMITS } from './vision-agent.js';
import { cropVisionPage, loadVisionAttachments, releaseVisionPages } from './vision-media.js';

export function openVisionImport({getData, canEdit, workspaceId, request, commit, openSettings}) {
  const existing = document.querySelector('dialog.vision-import');
  if (existing) return existing;
  if (!document.querySelector('link[data-vision-import]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('./vision-import.css', import.meta.url).href;
    link.dataset.visionImport = '';
    link.onerror = () => link.remove();
    document.head.append(link);
  }
  const locale = getLocale();
  const tr = (en, zh) => locale === 'en' ? en : zh;
  const expected = workspaceId();
  const editable = () => workspaceId() === expected && (typeof canEdit === 'function' ? canEdit() : canEdit);
  const changed = tr('Workspace or edit access changed. Reopen import.', '战术本或编辑权限已变更，请重新打开导入窗口。');
  const dialog = document.createElement('dialog');
  dialog.className = 'vision-import';
  dialog.lang = locale;
  dialog.setAttribute('aria-labelledby','vi-title');
  const find = selector => dialog.querySelector(selector);
  const win = document.defaultView;
  const pages = [];
  let candidates = [], active = 0, notice = '', job, saving = false, frame, closed = false, configuring = false;
  const limit = VISION_LIMITS.maxPages;
  const closeLabel = tr('Close','关闭');
  dialog.innerHTML = `
    <div class="vi-row vi-head"><h2 id="vi-title">${tr('Import plays','导入战术')}</h2>
      <button data-vi="close" aria-label="${closeLabel}" title="${closeLabel}">×</button></div>
    <div class="vi-body">
      <div class="vi-setup">
        <input type="file" hidden multiple accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.pdf">
        <button data-vi="pick" class="vi-drop" autofocus><strong>${tr('Choose images or PDF','选择图片或 PDF')}</strong>
          <small>${tr(`Drop files here · Up to ${limit} pages · 25 MB per file`,`拖放文件到此处 · 最多 ${limit} 页 · 每个文件不超过 25 MB`)}</small></button>
        <div class="vi-pages"></div>
        <div class="vi-fields"><label>${tr('Game rules','比赛规则')}<select>
          <option value="">${tr('Auto-detect','自动识别')}</option>
          ${LEAGUE_SIZES.map(n=>`<option value="${n}">${n}v${n}${n===5?tr(' Flag',' 腰旗'):''}</option>`).join('')}
        </select></label><label>${tr('Notes for the model (optional)','识别要求（选填）')}<input type="text" maxlength="520" placeholder="${tr('e.g. Defense only','例如：仅识别防守战术')}"></label></div>
        <div class="vi-row"><span class="vi-model"></span><button data-vi="settings">${tr('Model settings','模型设置')}</button></div>
        <small>${tr('Analysis sends page images and crops to your model provider. API charges may apply.','开始识别后，页面图片和裁剪图将发送给你的模型服务商，可能产生 API 费用。')}</small>
      </div>
      <div class="vi-progress" hidden><div role="status"></div><progress></progress></div>
      <div class="vi-review" hidden></div>
      <div role="alert"></div>
    </div><div class="vi-row vi-foot"></div>`;
  const setup = find('.vi-setup'), review = find('.vi-review'), footer = find('.vi-foot');
  const alert = find('[role=alert]'), progress = find('.vi-progress'), file = find('[type=file]');
  const button = (action,label,primary=false) => `<button data-vi="${action}" ${primary?'class="vi-primary"':''}>${label}</button>`;
  const unsubscribe = subscribeModelConnection(() => { if (!job && !saving && !candidates.length) refreshModel(); });

  function refreshModel() {
    const model = getModelConnection();
    const supported = model && providerSupportsVision(model.provider);
    const ready = supported && model.model.trim() && model.apiKey;
    find('.vi-model').textContent = ready ? `${model.provider} · ${model.model}` : model && !supported
      ? tr('Choose a vision-capable model.','请切换至支持图片的模型。') : tr('Set a model and API key first.','请先配置模型和 API 密钥。');
    find('[data-vi=analyze]').disabled = !ready || !pages.length || !editable();
  }
  function stop() {
    if (frame != null) win.cancelAnimationFrame(frame);
    frame = null;
  }
  function close() {
    if (closed || saving) return;
    closed = true;
    job?.abort(); stop(); unsubscribe();
    releaseVisionPages(pages);
    pages.length = candidates.length = 0;
    dialog.close(); dialog.remove(); dialog.replaceChildren();
  }
  function configure() {
    // Release the modal focus trap while keeping pages and fields in memory.
    // Only the same editable workspace may reopen the suspended dialog.
    configuring = true;
    dialog.close();
    const onReturn = resume => {
      if (!configuring || closed) return;
      configuring = false;
      if (!resume || !editable() || !dialog.isConnected) return close();
      refreshModel();
      dialog.showModal();
      const analyze = find('[data-vi=analyze]');
      (analyze.disabled ? find('[data-vi=settings]') : analyze).focus();
    };
    if (!openSettings?.({onReturn})) {
      onReturn(true);
      alert.textContent = tr('Finish the current request before changing the model.','请先完成当前指令，再更换模型。');
    }
  }
  function show(message = '', retry = false) {
    stop();
    const reviewing = !!candidates.length;
    setup.hidden = !!job || reviewing;
    review.hidden = !!job || !reviewing;
    progress.hidden = !job;
    dialog.classList.toggle('vi-wide',reviewing);
    find('[data-vi=close]').disabled = saving;
    alert.textContent = message || (!editable() ? changed : '');
    if (job) {
      footer.innerHTML = button('cancel',tr('Cancel','取消'));
      return;
    }
    if (reviewing) {
      footer.innerHTML = button('back',tr('Back','返回')) + button('analyze',tr('Retry all','全部重试')) + button('commit','',true);
      drawReview();
      return;
    }
    review.replaceChildren();
    find('.vi-pages').innerHTML = pages.map((page,i)=>`<div class="vi-row"><img alt="" src="${esc(page.thumbUrl || page.dataUrl)}">
      <span>${esc(page.label)}</span><button data-remove="${i}" aria-label="${tr('Remove','移除')} ${esc(page.label)}">×</button></div>`).join('');
    find('[data-vi=pick]').disabled = pages.length >= limit;
    footer.innerHTML = `<span>${pages.length} / ${limit} ${tr('pages','页')}</span>` + button('analyze',retry?tr('Retry','重试'):tr('Analyze plays','开始识别'),true);
    refreshModel();
  }
  function report(text, done, total) {
    find('[role=status]').textContent = text;
    const bar = find('progress');
    bar.setAttribute('aria-label',text);
    if (total) { bar.max = total; bar.value = done; }
    else bar.removeAttribute('value');
  }
  async function run(task, loading = false) {
    const controller = new AbortController();
    job = controller;
    show();
    let message = '';
    try {
      if (!editable()) throw Error(changed);
      message = await task(controller.signal);
    } catch (error) {
      if (job !== controller || closed) return;
      controller.abort();
      message = !editable() ? changed : loading ? tr('Cannot read file. Try another image or PDF.','文件读取失败，请换一张图片或 PDF。') :
        visionFailureMessage(locale, error);
    }
    if (!closed && job === controller) { job = null; show(message,!loading); }
  }
  async function load(signal, files) {
    let skipped = 0;
    for (const source of files) {
      signal.throwIfAborted();
      report(tr(`Reading ${source.name}`,`正在读取 ${source.name}`));
      const result = await loadVisionAttachments([source], {existingCount:pages.length, signal,
        onProgress:({page,total})=>{
          signal.throwIfAborted();
          report(tr(`Rendering page ${page} of ${total}`,`正在渲染第 ${page} / ${total} 页`),page-1,total);
        }});
      if (signal.aborted) { releaseVisionPages(result.pages); return; }
      pages.push(...result.pages);
      skipped += result.skippedPages + result.rejectedFiles;
    }
    return skipped ? tr(`Skipped files or pages: ${skipped}. Check format and limits.`,`已跳过 ${skipped} 个文件或页面，请检查格式和大小限制。`) : '';
  }
  async function analyze(signal) {
    const model = getModelConnection();
    const league = Number(find('select').value);
    const hint = getData().plays?.[0];
    const instruction = [league ? `Use ${league}v${league} rules. Do not invent missing players.` : '',find('[type=text]').value.trim()].filter(Boolean).join(' ');
    let workspace;
    if (expected != null) {
      report(tr('Checking workspace…','正在检查战术本…'));
      const record = await request(`/api/workspaces/${encodeURIComponent(expected)}`,{signal,cache:'no-store'});
      signal.throwIfAborted();
      if (!editable() || record.id !== expected || !Number.isInteger(record.revision)) return changed;
      workspace = {id:expected,revision:record.revision};
    }
    const completed = new Set();
    report(tr('Locating diagrams…','正在定位战术图…'));
    const outcome = await requestVisionDiagrams({pages, model, workspace, request, locale, signal, instruction,
      currentBook:hint?.book || 'offense', currentLeague:league || (hint ? getPlayLeague(hint) : 11),
      cropPageDiagram:cropVisionPage,
      fetchImpl:(url,options)=>{
        signal.throwIfAborted();
        if (!editable()) throw Error(changed);
        if (!workspace) return fetch(url,options);
        // Streaming turns bypass the shared request helper.
        const body = {...JSON.parse(options.body),revision:workspace.revision};
        return fetch(url,{...options,body:JSON.stringify(body)});
      },
      onEvent:event=>{
        if (signal.aborted) return;
        if (['diagram_ready','diagram_error'].includes(event.type)) completed.add(event.index);
        const total = event.diagramCount || event.total;
        if (total) report(tr(`Analyzing diagrams · ${completed.size} / ${total}`,`正在识别战术 · ${completed.size} / ${total}`),completed.size,total);
      }});
    signal.throwIfAborted();
    if (!editable()) return changed;
    const next = [];
    let failures = outcome.errors.length;
    for (const item of outcome.items) {
      try {
        const play = validatePlay(item.play);
        if (!play.players.length || play.reference) { failures++; continue; }
        const warnings = [...(item.warnings || [])];
        if (league && getPlayLeague(play)!==league) warnings.push(tr('Game format differs from selected rules.','识别人数与所选规则不符。'));
        const uncertain = item.uncertain || item.confidence !== 'high' || warnings.length > 0;
        next.push({play,warnings,uncertain,chosen:!uncertain,src:item.cropDataUrl || pages[item.pageIndex]?.dataUrl || pages[0].dataUrl});
      } catch { failures++; }
    }
    if (!next.length) return failures ? tr('No valid plays. Retry or change the source.','未生成有效战术，请重试或更换原图。') : tr('No diagrams found. Try a clearer image.','未找到战术图，请尝试更清晰的图片。');
    candidates = next; active = 0;
    notice = [failures && tr(`Failed: ${failures}`,`失败：${failures}`),outcome.truncatedCount && tr(`Over limit: ${outcome.truncatedCount}`,`超出上限：${outcome.truncatedCount}`)].filter(Boolean).join(' · ');
    return '';
  }
  function updateCount() {
    const count = candidates.filter(c=>c.chosen).length;
    const apply = find('[data-vi=commit]');
    apply.disabled = !count || saving || !editable();
    apply.textContent = saving ? tr('Importing…','正在导入…') : tr(`Import selected (${count})`,`导入所选 (${count})`);
  }
  function drawReview() {
    stop();
    const {play,src,warnings} = candidates[active];
    review.innerHTML = `<div class="vi-list">${candidates.map((c,i)=>`<div class="vi-row" ${i===active?'aria-current="true"':''}>
      <input type="checkbox" data-choice="${i}" aria-label="${tr('Import','导入')} ${esc(c.play.title)}" ${c.chosen?'checked':''}>
      <button data-preview="${i}">${esc(c.play.title)}${c.uncertain?`<small>${tr('Needs review','待核对')}</small>`:''}</button></div>`).join('')}</div>
      <div class="vi-detail"><strong>${esc(play.title)}</strong>
      <small>${esc(play.formation)} · ${getPlayLeague(play)}v${getPlayLeague(play)} · ${play.players.length} ${tr('players','名球员')} · ${play.routes.length} ${tr('routes','条路线')}</small>
      <div class="vi-pair"><figure><figcaption>${tr('Original','原图')}</figcaption><img alt="${tr('Source diagram','战术原图')}" src="${esc(src)}"></figure>
      <figure><figcaption>${tr('Candidate','识别结果')}${play.routes.length ? button('rehearse',tr('Rehearse','演练')):''}</figcaption>
      ${fieldSVG(play,getData().settings || {},{prefix:'vi-field'})}</figure></div>
      ${[notice,...warnings].filter(Boolean).map(w=>`<p>${esc(w)}</p>`).join('')}</div>`;
    if (saving) dialog.querySelectorAll('.vi-review button,.vi-review input,.vi-foot button').forEach(el=>el.disabled=true);
    updateCount();
  }
  function rehearse(target) {
    const svg = find('figure svg'), play = candidates[active].play;
    const length = animationLength(play);
    const reset = () => {
      stop(); updateAnimation(svg,play,0,'vi-field'); target.textContent = tr('Rehearse','演练');
    };
    if (frame != null) return reset();
    target.textContent = tr('Stop','停止');
    let start;
    const step = now => {
      start ??= now;
      const elapsed = (now-start)/1000;
      if (elapsed >= length) return reset();
      updateAnimation(svg,play,elapsed,'vi-field');
      frame = win.requestAnimationFrame(step);
    };
    frame = win.requestAnimationFrame(step);
  }
  async function apply() {
    const chosen = candidates.filter(c=>c.chosen);
    if (!editable() || !chosen.length) return show(changed);
    saving = true; show();
    try {
      await commit(chosen.map(c=>validatePlay(c.play)),expected);
      saving = false; close();
    } catch (error) {
      saving = false; show(error?.message || tr('Import failed. Try again.','导入失败，请重试。'));
    }
  }
  dialog.onchange = ({target})=>{
    if (job || saving) return;
    if (target===file) {
      const files = [...file.files]; file.value='';
      if (files.length) run(signal=>load(signal,files),true);
    } else if (target.hasAttribute('data-choice')) {
      candidates[Number(target.dataset.choice)].chosen = target.checked; updateCount();
    }
  };
  dialog.ondragover = event => event.preventDefault();
  dialog.ondrop = event => {
    event.preventDefault();
    const files = [...event.dataTransfer.files];
    if (!setup.hidden && files.length) run(signal=>load(signal,files),true);
  };
  dialog.onclick = event=>{
    const target = event.target.closest('button');
    if (!target || saving) return;
    const {vi,remove,preview} = target.dataset;
    if (vi==='close') return close();
    if (vi==='cancel') { job.abort(); job=null; show('',true); return; }
    if (job) return;
    if (vi==='settings') return configure();
    if (vi==='pick') file.click();
    if (vi==='analyze') run(analyze);
    if (vi==='commit') apply();
    if (vi==='back') { candidates=[]; show(); }
    if (vi==='rehearse') rehearse(target);
    if (remove!=null) {
      releaseVisionPages(pages.splice(Number(remove),1));
      pages.forEach((page,i)=>{page.pageIndex=i;}); show();
    }
    if (preview!=null) {
      active=Number(preview); drawReview(); find(`[data-preview="${active}"]`).focus();
    }
  };
  dialog.onkeydown = event => event.stopPropagation();
  dialog.oncancel = event => { event.preventDefault(); close(); };
  // A native close event can arrive after the settings panel has returned.
  dialog.onclose = () => { if (!configuring && !dialog.open) close(); };
  document.body.append(dialog);
  show(); dialog.showModal();
  return dialog;
}
