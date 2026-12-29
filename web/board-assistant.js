import { getLocale } from './i18n.js';
import { assistantReview, assistantTasks, isMirrorCommand } from './assistant-tasks.js';
import { escapeHTML as e } from './model.js';
import en from './locales/board-assistant.en.js';
import zh from './locales/board-assistant.zh-CN.js';
import { MODEL_PROVIDER_PRESETS, PROTOCOL_OPTIONS, providerSupportsVision } from './model-protocol.js';
import { getModelConnection, setModelConnection, subscribeModelConnection } from './model-connection.js';
import { createConversation, conversationRecords, TURN_STATUS } from './assistant-session.js';
import { answerLead, appendAnswer, appendChange, coachAnswer, describeStep, longAnswer, readableText, traceStep } from './assistant-display.js';
import { boardExamples } from './assistant-decision.js';
import { acceptsPlayerChoice } from './assistant-language.js';
import { createCheckPanels } from './assistant-check-view.js';
import { rehearsalTimeLabel } from './assistant-review.js';

const symbols = {
  spark: '<path d="m11 2 2.1 6.6L20 11l-6.9 2.3L11 20l-2.2-6.7L2 11l6.8-2.4zM19 2v4m-2-2h4"/>',
  settings: '<path d="M3 7h6m4 0h8M3 17h11m4 0h3"/><circle cx="11" cy="7" r="2"/><circle cx="16" cy="17" r="2"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>', send: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v3m-3 0h6"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-4.5-4.5L7 20"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>'
};
const glyph = name => '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + symbols[name] + '</svg>';
const copy = () => getLocale() === 'en' ? en : zh;
const fmt = (template, vars = {}) => String(template || '').replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));

export function createBoardAssistant({host, getContext, onRequest, recognizeLocal, onVisionImport, onOpenImport, onAdd, onHighlight, onHandoff, onPanelChange, onDraftChange, onSelectTarget}) {
  const doc = host.ownerDocument, win = doc.defaultView;
  const root = doc.createElement('div');
  root.className = 'board-ai';
  root.innerHTML = `<button type="button" class="ba-fab" data-ba="open" aria-expanded="false" aria-controls="board-ai-panel">${glyph('spark')}<b>AI</b></button>
    <section class="ba-panel" id="board-ai-panel" role="dialog" aria-modal="false" aria-labelledby="board-ai-heading" hidden>
      <nav class="ba-mode-switch" aria-label="AI"><button type="button" class="ba-pill" data-ba="properties" data-text="properties"></button><button type="button" class="ba-pill" aria-pressed="true" data-text="assistantTab"></button></nav><header class="ba-header"><button type="button" class="ba-expand ba-pill" data-ba="expand" data-text="expand"></button><div class="ba-heading" data-ba-drag>${glyph('spark')}<div><h2 id="board-ai-heading" data-text="title"></h2><small class="ba-scope"></small></div></div>
        <button type="button" class="ba-pill" data-ba="view-board" data-text="viewBoard" hidden></button><button type="button" class="ba-pill" data-ba="float" data-text="float"></button><button type="button" class="ba-icon" data-ba="settings">${glyph('settings')}</button><button type="button" class="ba-icon" data-ba="close">${glyph('close')}</button></header>
      <div class="ba-content"><div class="ba-config" hidden><label><span data-text="provider"></span><select data-ba-provider>${Object.entries(MODEL_PROVIDER_PRESETS).map(([id,preset])=>`<option value="${e(id)}">${e(preset.label)}</option>`).join('')}</select></label>
        <label><span data-text="protocol"></span><select data-ba-protocol></select></label>
        <label data-ba-custom hidden><span>API Base URL</span><input data-ba-base-url type="url" maxlength="400" autocomplete="off" spellcheck="false" placeholder="https://api.example.com/v1"><small data-ba-url-hint></small></label>
        <label><span data-text="model"></span><input data-ba-model value="gpt-6.1-terra" maxlength="160" autocomplete="off" spellcheck="false"><small class="ba-model-hint" data-text="modelHint"></small></label>
        <label><span data-text="key"></span><input data-ba-key type="password" autocomplete="off" maxlength="512" spellcheck="false"></label><small data-text="keyHint"></small>
        </div>
        <div class="ba-welcome"><strong data-ba-guide></strong><div class="ba-ready-banner" data-ba-ready><span class="ba-ready-status"><i aria-hidden="true"></i><span data-ba-ready-text></span></span><button type="button" class="ba-ready-action" data-ba="settings" data-ba-ready-btn></button></div><ul class="ba-safety-strip" aria-label="AI safety"><li data-text="safetyPreview"></li><li data-text="safetyIterate"></li><li data-text="safetyUndo"></li></ul><div class="ba-examples">
        <button class="ba-pill" type="button" data-ba="edit" data-text="edit"></button>
        <button class="ba-pill" type="button" data-ba="route-edit" data-text="routeEdit"></button>
        <button class="ba-pill" type="button" data-ba="search" data-text="search"></button></div></div>
        <section class="ba-review" hidden>
          <div class="ba-review-heading">
            <button type="button" data-ba="review" aria-expanded="false" aria-controls="ba-review-body"><strong data-text="reviewTitle"></strong><span></span></button>
            <button type="button" data-ba="play-check" class="ba-pill" data-text="checkPlay" hidden></button>
          </div>
          <div class="ba-review-body" id="ba-review-body" hidden></div>
        </section>
        <details class="ba-history" hidden><summary data-ba-history-title></summary><ol class="ba-history-list"></ol></details><div class="ba-run-state" hidden></div><div class="ba-output" tabindex="-1" hidden></div>
        <details class="ba-trace" hidden><summary data-ba-trace-title></summary><ol class="ba-trace-list"></ol></details>
        <details class="ba-shortcuts" hidden open><summary data-text="shortcuts" hidden></summary>
        <div class="ba-tasks">
          <div class="ba-target"><strong></strong><button type="button" data-ba="facts" aria-expanded="false"></button></div>
          <div class="ba-facts" hidden></div>
          <button type="button" data-ba="suggest"></button>
          <button type="button" data-ba="mirror"></button>
          <button type="button" data-ba="analysis"></button>
        </div>
        </details>
      </div>
      <footer class="ba-footer">
        <button type="button" class="ba-pill" data-ba="done" data-text="done" hidden></button>
        <div class="ba-activity"><button type="button" class="ba-mode ba-pill" data-ba="clear-mode" hidden></button><div class="ba-status" role="status" aria-live="polite" aria-atomic="true"></div></div>
        <button type="button" class="ba-pill" data-ba="jump-reply" data-text="jumpReply" hidden></button>
        <div class="ba-actions" role="group" hidden></div>
        <div class="ba-attachments" data-ba-attachments hidden></div>
        <input type="file" class="ba-file-input" data-ba-files accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.pdf" multiple hidden>
        <div class="ba-compose"><textarea rows="2" maxlength="1600" data-ba-prompt></textarea><input type="password" class="ba-covered-prompt" maxlength="1600" autocomplete="off" spellcheck="false" hidden>
        <div class="ba-controls"><button type="button" class="ba-icon" data-ba="attach">${glyph('image')}</button><button type="button" class="ba-icon" data-ba="mic">${glyph('mic')}</button>
        <button type="button" class="ba-icon ba-send" data-ba="send">${glyph('send')}</button></div></div></footer></section>`;
  const q = selector => root.querySelector(selector);
  const button = name => q('[data-ba="' + name + '"]');
  const panel = q('.ba-panel'), output = q('.ba-output'), config = q('.ba-config');
  const content = q('.ba-content'), actions = q('.ba-actions');
  const isBoardView = () => panel.classList.contains('ba-collapsed');
  const ordinaryPrompt = q('[data-ba-prompt]'), coveredPrompt = q('.ba-covered-prompt');
  let prompt = ordinaryPrompt, composing = false, sharedLesson = false, coveredDraft = '';
  const status = q('.ba-status'), key = q('[data-ba-key]'), model = q('[data-ba-model]'), provider = q('[data-ba-provider]');
  const protocol = q('[data-ba-protocol]'), baseUrl = q('[data-ba-base-url]');
  provider.value = 'openai';
  function syncModelOptions(reset = false, preferred = protocol.value) {
    const preset = MODEL_PROVIDER_PRESETS[provider.value];
    const selected = !reset && preset.protocols.includes(preferred) ? preferred : preset.defaultProtocol;
    protocol.innerHTML = preset.protocols.map(value=>`<option value="${e(value)}">${e(PROTOCOL_OPTIONS[value])}</option>`).join('');
    protocol.value = selected;
    q('[data-ba-custom]').hidden = provider.value !== 'custom';
    q('[data-ba-url-hint]').textContent = getContext().serverProxy ? copy().customCloudHint : copy().customBrowserHint;
    const custom = provider.querySelector('option[value="custom"]');
    if (custom) custom.textContent = copy().customProvider;
  }
  syncModelOptions();
  function readConnection() { return {provider:provider.value,protocol:protocol.value,model:model.value.trim(),baseUrl:baseUrl.value.trim(),apiKey:key.value.trim()}; }
  function loadConnection(connection) {
    if (!connection || pending || !MODEL_PROVIDER_PRESETS[connection.provider]) return;
    provider.value = connection.provider;
    model.value = typeof connection.model === 'string' ? connection.model : MODEL_PROVIDER_PRESETS[connection.provider].defaultModel; baseUrl.value = connection.baseUrl || ''; key.value = connection.apiKey || '';
    syncModelOptions(false, connection.protocol);
  }
  // Initialized after state declarations below; subscriptions never write back.
  const Speech = win.SpeechRecognition || win.webkitSpeechRecognition;
  let scope, locale, pending, recognition, reply, applying, continuing, clarification = '', selectedMode = 'auto', destroyed = false;
  let trace = [], runNumber = 0;
  let readingDuringRequest = false, settingsScroll = 0, settingsOrigin;
  // `reply` is the latest answer on screen. `staged` is the uncommitted preview
  // handle of this conversation; it outlives later answers, errors and turns
  // until the coach applies or discards it. `stagedTurns` are its thread records.
  let thread = createConversation();
  // Observations belong to the diagram and preview used to answer. Keep
  // their text in history, never their controls or focus, once either changes.
  const observed = new WeakMap();
  function rememberObservation(result, record) {
    observed.set(thread,{handle:staged,base:JSON.stringify(getContext().play),result});
    thread.observe(record);
  }
  function expireObservations() {
    const basis = observed.get(thread);
    if (!basis || (basis.handle === staged && basis.base === JSON.stringify(getContext().play))) return false;
    observed.delete(thread);
    thread.archiveObservations();
    if (basis.result !== reply) return false;
    reply = staged;
    clarification = ''; targetCandidates = [];
    onHighlight?.([]);
    if (!pending && !applying) runState = staged ? 'preview' : 'idle';
    return true;
  }
  const sessions = new Map(), suspended = new Map();
  let targetCandidates = [];
  let runState = 'idle', activeInstruction = '', lastError = null, lastAppliedTurns = [], floatingRequested = false;
  let staged = null, stagedTurns = [], selectedGroups = new Set(), groupError = '';
  let fieldAnswer = null, draftLabel = '', momentTrigger;
  let reviewOpen = false, reviewRows = [], reviewIndex = 0, releaseReview, reviewDraft, checkDraft;
  let attachments = [], attachingFiles = false, selectedImportPlays = new Set(), activeImportIndex = 0;
  loadConnection(getModelConnection());
  const serverReady = () => !!getContext().serverConfigured;
  function canEditLocally(ctx = getContext()) {
    return !!recognizeLocal && !presentation && !sharedLesson && !!ctx.play && !ctx.play.reference && !ctx.readOnly;
  }
  function updateReadyBanner() {
    const banner = q('[data-ba-ready]'), text = q('[data-ba-ready-text]'), action = q('[data-ba-ready-btn]');
    if (!banner || !text || !action) return;
    const lang = copy(), hasKey = !!key.value.trim(), modelId = model.value.trim(), server = serverReady();
    const ready = server || (hasKey && !!modelId);
    const local = canEditLocally();
    banner.dataset.state = ready ? 'ready' : local ? 'local' : 'setup';
    if (hasKey && modelId) {
      const providerLabel = provider.value === 'custom' ? lang.customProvider : (MODEL_PROVIDER_PRESETS[provider.value]?.label || provider.value);
      text.textContent = `${lang.readyConfigured} · ${providerLabel} · ${modelId}`;
    } else if (server) {
      text.textContent = lang.readyServer;
    } else {
      text.textContent = local ? lang.readyLocal : lang.readyUnconfigured;
    }
    action.textContent = ready ? lang.editConfigAction : lang.configureAction;
  }
  const unsubscribeConnection = subscribeModelConnection(connection => { loadConnection(connection); updateReadyBanner(); });
  const turnsOf = handle => Array.isArray(handle.turns) && handle.turns.length ? handle.turns : [handle];
  const describe = (turn, fallback) => ({summary:readable(turn.summary || turn.message || fallback?.message), operations:turn.operations || fallback?.operations || [],
    routeIds:turn.routeIds || [], zoneIds:turn.zoneIds || [], playerIds:turn.playerIds || []});
  function stage(handle, instruction) {
    const turns = turnsOf(handle);
    for (const dropped of stagedTurns.slice(turns.length)) thread.settle(dropped, TURN_STATUS.discarded);
    stagedTurns = turns.map((turn, index) => stagedTurns[index]
      ? thread.settle(stagedTurns[index], TURN_STATUS.pending, describe(turn))
      : thread.add({instruction:turn.instruction || instruction || '', kind:'edit', status:TURN_STATUS.pending, ...describe(turn)}));
    if (staged && reply === staged) reply = handle;
    staged = handle; selectedGroups = new Set(turns.map((_,index)=>index)); groupError = '';
    if (Array.isArray(handle.importPlays)) {
      selectedImportPlays = new Set(handle.importPlays.map((_, index) => index));
      activeImportIndex = Number.isInteger(handle.activeIndex) ? handle.activeIndex : 0;
    } else {
      selectedImportPlays = new Set();
      activeImportIndex = 0;
    }
  }
  function settleStaged(status, result) {
    const turns = result ? turnsOf(result) : [];
    stagedTurns.forEach((record, index) => thread.settle(record, status, {...(turns[index] ? describe(turns[index], staged) : {}), ...(result?.transactionId ? {transactionId:result.transactionId} : {})}));
    stagedTurns = [];
  }
  function discardStaged(keepRecord = true, status = TURN_STATUS.discarded) {
    if (!staged) return;
    if (keepRecord) settleStaged(status); else stagedTurns = [];
    const handle = staged;
    staged = null;
    selectedImportPlays = new Set();
    activeImportIndex = 0;
    if (reply === handle) reply = null;
    handle.discard?.();
  }
  const readable = (value, fallback = '') => readableText(value, fallback, key.value.trim());
  const panels = createCheckPanels({doc,pill,readable});
  const localChecks = new WeakSet();
  const checkOwner = () => staged || (localChecks.has(reply) ? reply : null);
  function matchupPicks() {
    const owner = checkOwner(), picks = panels.selections(owner);
    // If a manual edit has removed the preview, offer a fresh preview. Stale
    // selections must never block that action or be applied to a different board.
    return picks?.size && owner.reviewPlay?.() ? picks : undefined;
  }
  const previewCurrent = () => staged.isVisible?.()!==false && (!staged.reviewPlay || !!staged.reviewPlay());
  const choosingMatchups = () => !!matchupPicks()?.size;
  // Redact on receipt, before the coach can switch credentials. Keep IDs and
  // operations intact for validation, target selection and follow-up requests.
  function displayReply(result) {
    const clean = row => {
      const next = {...row};
      for (const field of ['message','summary','measurements','fieldSummary']) if (field in next) next[field] = readable(row[field]);
      return next;
    };
    const next = clean(result);
    if (['answer','clarify'].includes(next.kind) && next.message) next.message = coachAnswer(next.message,getLocale());
    if (Array.isArray(result.turns)) next.turns = result.turns.map(clean);
    if (Array.isArray(result.changes)) next.changes = result.changes.map(text => readable(text, copy().previewTitle));
    if (Array.isArray(result.items)) next.items = result.items.map(item => ({...item, reason:readable(item.reason)}));
    if (Array.isArray(result.candidates)) next.candidates = cleanCandidates(result.candidates);
    return next;
  }
  function cleanCandidates(candidates) {
    // A touch sheet can cover the players. Use the visible working diagram,
    // keeping the provider's order so references to a numbered choice still fit.
    const ctx = getContext(), play = ctx.previewPlay || ctx.play, lang = copy();
    const markers = new Map(play?.players?.map(p=>[p.id,p]));
    const seen = new Set(), rows = [];
    for (const candidate of candidates) {
      if (typeof candidate?.id !== 'string' || !candidate.id || seen.has(candidate.id) || typeof candidate.label !== 'string') continue;
      const {id,name,number} = candidate;
      const player = markers.get(id);
      if (markers.size && !player) continue;
      seen.add(id);
      const {x,y,side,label} = player || candidate;
      const area = !Number.isFinite(x) ? '' : x < 44 ? lang.fieldLeft : x > 56 ? lang.fieldRight : lang.fieldMiddle;
      const routes = player && play.routes?.filter(r=>r.playerId===id && !r.optional && ['route','block'].includes(r.kind));
      rows.push({id,label:readable(label),name:readable(name || player?.name),number:readable(String(number ?? '')),side,x,y,area,routes});
    }
    function assignment(routes) {
      if (!routes) return '';
      if (!routes.length) return lang.candidate.none;
      if (routes.length > 1) return fmt(lang.candidate.multiple,{count:routes.length});
      const [{kind,points}] = routes;
      if (kind === 'block') return lang.candidate.block;
      if (points?.length > 1) {
        const last = points.at(-1).x - points.at(-2).x;
        if (Math.abs(last) > .01) return last < 0 ? lang.candidate.left : lang.candidate.right;
        if (points.every(point=>Math.abs(point.x-points[0].x)<.01)) return lang.candidate.straight;
      }
      return lang.candidate.route;
    }
    return rows.map(({id,label,name,number,side,x,y,area,routes}) => {
      const peers = rows.filter(row=>row.area===area && row.side===side);
      const hints = [area];
      if (area && peers.length > 1) {
        const columns = [...new Set(peers.map(row=>row.x))].sort((a,b)=>a-b);
        const column = peers.filter(row=>row.x===x);
        if (columns.length === 2 && area !== lang.fieldMiddle) {
          const outer = area === lang.fieldLeft ? columns[0] : columns[1];
          hints.push(x === outer ? lang.candidate.outside : lang.candidate.inside);
        } else if (columns.length > 1) hints.push(fmt(lang.candidate.fromLeft,{index:columns.indexOf(x)+1}));
        if (column.length > 1 && column.every(row=>Number.isFinite(row.y))) {
          const heights = [...new Set(column.map(row=>row.y))].sort((a,b)=>a-b);
          if (heights.length > 1) hints.push(fmt(lang.candidate.fromTop,{index:heights.indexOf(y)+1}));
        }
      }
      return {id,label,name,number,side,position:hints.filter(Boolean).join(' · '),assignment:assignment(routes)};
    });
  }
  function traceView() {
    const details = q('.ba-trace'), list = q('.ba-trace-list'), lang = copy();
    details.hidden = sharedLesson || !trace.length || !config.hidden;
    list.replaceChildren();
    q('[data-ba-trace-title]').textContent = sharedLesson ? '' : lang.viewProcess + ' · ' + fmt(lang.stepCount, {count:trace.length});
    if (sharedLesson) return;
    let turn;
    for (const entry of trace) {
      const item = doc.createElement('li');
      if (turn !== entry.run) {
        turn = entry.run;
        const label = doc.createElement('strong');
        label.textContent = fmt(lang.turnNumber, {n:turn});
        item.append(label);
      }
      const step = doc.createElement('span');
      step.textContent = describeStep(entry, lang);
      if (entry.issue && !entry.recovered) step.className = 'ba-trace-error';
      item.append(step);
      list.append(item);
    }
  }
  function recordEvent(event) {
    if (!event || !['tool','validation_error','result'].includes(event.type)) return;
    const entry = {run:runNumber, ...traceStep(event, key.value.trim())};
    if (event.type === 'tool' && ['resolve_player','resolve_players'].includes(event.name) && typeof event.summary === 'string') {
      try {
        const result = JSON.parse(event.summary), groups = event.name === 'resolve_players' ? result.results || [] : [result];
        const candidates = (Array.isArray(groups) ? groups : []).filter(group => group?.status === 'ambiguous').flatMap(group => group.candidates || []);
        targetCandidates = cleanCandidates(candidates).slice(0,22);
      } catch { /* A diagnostic summary may be truncated; never guess candidates. */ }
    }
    trace = [...trace, entry].filter(item => item.run > runNumber - 5).slice(-100);
    const atEnd = content.scrollHeight - content.clientHeight - content.scrollTop < 36;
    traceView();
    if (atEnd && q('.ba-trace').open && !readingDuringRequest) content.scrollTop = content.scrollHeight;
  }

  function announce(message = '', error = false, spokenOnly = false, code) {
    if (sharedLesson && message) {
      const lang = copy();
      const safe = [lang.configure, lang.customUrlRequired, lang.listening, lang.micError, lang.micDenied];
      if (!safe.includes(message)) message = code === 'LESSON_CONFLICT' ? lang.lessonConflict : error ? lang.runStates.failed : '';
    }
    status.textContent = readable(message, error ? copy().error : '').slice(0, 240);
    status.classList.toggle('ba-error', error);
    status.classList.toggle('ba-spoken-only', spokenOnly);
  }
  function label(element, value) {
    element.title = value;
    element.setAttribute('aria-label', value);
  }
  function clearAttachments({ release = true } = {}) {
    if (release && attachments.length) {
      for (const page of attachments) {
        if (page?.canvas) { page.canvas.width = 0; page.canvas.height = 0; page.canvas = null; }
      }
    }
    attachments = [];
    attachmentsView();
    updateButtons();
  }
  function attachmentsView() {
    const strip = q('[data-ba-attachments]');
    if (!strip) return;
    const lang = copy();
    strip.hidden = sharedLesson || !attachments.length;
    strip.replaceChildren();
    if (strip.hidden) return;
    attachments.forEach((item, index) => {
      const chip = doc.createElement('div');
      chip.className = 'ba-att-chip';
      if (item.thumbUrl) {
        const img = doc.createElement('img');
        img.src = item.thumbUrl;
        img.alt = '';
        img.draggable = false;
        chip.append(img);
      }
      const name = doc.createElement('span');
      name.textContent = item.label || `#${index + 1}`;
      name.title = item.label || '';
      const remove = doc.createElement('button');
      remove.type = 'button';
      remove.className = 'ba-att-remove';
      remove.dataset.ba = 'remove-attachment';
      remove.dataset.index = String(index);
      remove.textContent = '×';
      remove.disabled = !!pending || attachingFiles;
      label(remove, lang.attachRemove);
      chip.append(name, remove);
      strip.append(chip);
    });
  }
  async function attachFiles(fileList) {
    const lang = copy();
    if (staged) { announce(lang.resolveFirst, true); return; }
    if (!onVisionImport || sharedLesson || pending || applying || attachingFiles) return;
    if (getContext().readOnly) { announce(lang.readonly, true); return; }
    const incoming = [...(fileList || [])].filter(Boolean);
    if (!incoming.length) return;
    attachingFiles = true;
    updateButtons();
    announce(lang.attachReadingPdf);
    try {
      const { loadVisionAttachments } = await import('./vision-media.js');
      const outcome = await loadVisionAttachments(incoming, {
        doc,
        existingCount: attachments.length,
        onProgress({ page, total }) {
          if (!destroyed) announce(`${lang.attachReadingPdf} (${page}/${total})`);
        },
      });
      if (destroyed) return;
      if (outcome.pages.length) {
        attachments = [...attachments, ...outcome.pages].map((p, idx) => ({ ...p, pageIndex: idx }));
        attachmentsView();
      }
      if (outcome.rejectedFiles && !outcome.pages.length) announce(lang.attachRejectedFiles, true);
      else if (outcome.skippedPages) announce(lang.attachSkippedPages);
      else if (outcome.rejectedFiles) announce(lang.attachRejectedFiles);
      else announce(outcome.pages.length ? lang.attachHint : '');
      prompt.focus();
    } catch (error) {
      announce(String(error?.message || lang.error).slice(0, 300), true);
    } finally {
      attachingFiles = false;
      if (!destroyed) { attachmentsView(); updateButtons(); }
    }
  }
  function updateButtons() {
    const lang = copy(), running = !!pending;
    notifyDraft(lang);
    const mode = button('clear-mode'); mode.hidden = selectedMode === 'auto' || !config.hidden || sharedLesson;
    mode.textContent = selectedMode === 'auto' ? '' : lang[selectedMode] + ' ×';
    mode.setAttribute('aria-label', lang.clearMode);
    label(button('send'), running ? lang.cancel : lang.send);
    button('send').innerHTML = glyph(running ? 'stop' : 'send');
    button('send').disabled = !!continuing || !!applying || attachingFiles || (!running && (choosingMatchups() || composing || (!prompt.value.trim() && !attachments.length) || !!recognition));
    const attachBtn = button('attach');
    if (attachBtn) {
      attachBtn.hidden = sharedLesson || !(onOpenImport || onVisionImport);
      attachBtn.disabled = running || attachingFiles || !!applying || !!continuing || !!staged || choosingMatchups() || !!getContext().readOnly;
      label(attachBtn, onOpenImport ? (getLocale() === 'en' ? 'Import from image or PDF' : '从图片或 PDF 导入') : lang.attach);
    }
    button('mic').disabled = running || !!applying || !!continuing || !Speech;
    button('mic').setAttribute('aria-pressed', String(!!recognition));
    label(button('mic'), Speech ? (recognition ? lang.micStop : lang.mic) : lang.micUnavailable);
    button('settings').disabled = running || !!applying || !!continuing;
    button('settings').setAttribute('aria-expanded', String(!config.hidden));
    const readyBtn = q('[data-ba-ready-btn]');
    if (readyBtn) readyBtn.disabled = running;
    prompt.readOnly = running || !!applying || !!continuing;
    button('done').hidden = config.hidden;
    q('.ba-compose').hidden = !config.hidden;
  }
  function tasksView() {
    const ctx = getContext(), tasks = q('.ba-shortcuts');
    reviewView(ctx);
    tasks.hidden = !!presentation || sharedLesson || !config.hidden || !!staged || (!ctx.play && !onHandoff);
    if (tasks.hidden) return;
    const summary = tasks.querySelector('summary');
    const welcome = !reply && !pending && !lastError;
    if (summary.hidden !== welcome) {
      summary.hidden = welcome;
      tasks.open = welcome;
    }
    const data = assistantTasks(ctx,getLocale());
    q('.ba-target strong').textContent = data.target;
    q('.ba-facts').textContent = data.facts;
    button('facts').textContent = data.factsLabel;
    q('.ba-facts').hidden = !ctx.play || button('facts').getAttribute('aria-expanded') !== 'true';
    button('facts').hidden = !ctx.play;
    button('analysis').hidden = !onHandoff;
    button('suggest').hidden = !ctx.play || !!ctx.play.reference;
    button('mirror').hidden = !ctx.play || !!ctx.readOnly || !!ctx.play.reference;
    for (const name of ['suggest','mirror','analysis']) {
      button(name).textContent = data[name];
      button(name).disabled = !!(pending || applying || continuing || attachingFiles || recognition || attachments.length);
    }
  }
  function reviewData(ctx = getContext()) {
    const play = staged ? staged.reviewPlay?.() : ctx.play;
    if (staged && (!play || staged.isVisible?.() === false || (staged.selectTurns && selectedGroups.size !== turnsOf(staged).length))) {
      return {rows:[],reason:'stale'};
    }
    return assistantReview({play,selectedPlayerIds:ctx.selectedPlayerIds,staged:!!staged},getLocale());
  }
  function releaseMoment() {
    panel.classList.remove('ba-review-moment');
    button('expand').textContent = copy().expand;
    momentTrigger = null;
    releaseReview?.();
    releaseReview = null;
  }
  function reviewView(ctx = getContext()) {
    const section = q('.ba-review'), toggle = button('review'), body = q('.ba-review-body'), lang = copy();
    section.hidden = !ctx.play || !!ctx.play.reference || sharedLesson || !!presentation || !config.hidden || !!(staged && !staged.reviewPlay);
    const expanded = reviewOpen && !section.hidden;
    const shortcut = button('play-check');
    shortcut.hidden = section.hidden || !!staged || !recognizeLocal;
    shortcut.disabled = !!(pending || applying || continuing || attachingFiles || attachments.length || recognition || choosingMatchups());
    toggle.setAttribute('aria-expanded',String(expanded));
    toggle.querySelector('span').textContent = staged ? lang.reviewPreview : expanded ? lang.reviewBoard : lang.reviewFree;
    body.hidden = !expanded;
    body.replaceChildren();
    if (!expanded) {
      if (!momentTrigger || section.hidden || momentTrigger.owner!==checkOwner() ||
          !momentTrigger.owner.reviewPlay?.()) releaseMoment();
      reviewRows = [];
      return;
    }
    const {rows,reason} = reviewData(ctx);
    if (JSON.stringify(rows)!==JSON.stringify(reviewRows)) { releaseMoment(); reviewIndex = 0; }
    reviewRows = rows;
    const hint = doc.createElement('p');
    hint.textContent = {reference:lang.reviewReference,empty:lang.reviewEmpty,missing:lang.reviewMissing,stale:lang.reviewStale}[reason] || lang.reviewHint;
    body.append(hint);
    if (!rows.length) return;
    const busy = !!(pending || applying || continuing || attachingFiles || attachments.length || recognition);
    rows.forEach((row,index)=>{
      const pick = doc.createElement('button'), title = doc.createElement('strong'), text = doc.createElement('span');
      pick.type = 'button'; pick.dataset.ba = 'review-focus'; pick.dataset.index = index;
      pick.dataset.baReviewKind = row.kind;
      pick.disabled = busy; pick.setAttribute('aria-pressed',String(index===reviewIndex));
      title.textContent = row.title; text.textContent = row.text;
      pick.append(title,text); body.append(pick);
    });
    const footer = doc.createElement('div'), notice = doc.createElement('small'), note = doc.createElement('p');
    footer.className = 'ba-review-actions';
    notice.textContent = lang.reviewDraft;
    footer.append(pill('review-ask',lang.reviewAsk,busy),notice);
    note.textContent = lang.reviewNote;
    body.append(footer,note);
  }
  function openReview() {
    if (destroyed || presentation || sharedLesson) return;
    config.hidden = true;
    panel.classList.remove('ba-collapsed');
    refresh(); setOpen(true);
    reviewOpen = true; reviewView();
    reveal(q('.ba-review'));
    button('review').focus({preventScroll:true});
  }
  function useReview(action, index) {
    if (!reviewOpen || pending || applying || continuing || attachingFiles || attachments.length || recognition || sharedLesson || presentation || !config.hidden) return;
    const row = reviewRows[index];
    if (!row || JSON.stringify(row)!==JSON.stringify(reviewData().rows[index])) {
      reviewView(); announce(copy().reviewChanged,true); return;
    }
    if (action === 'review-focus') {
      releaseMoment();
      const release = onHighlight?.([...row.playerIds,...row.routeIds],row.time);
      if (release === false) { announce(copy().reviewBusy,true); return; }
      if (typeof release === 'function') releaseReview = release;
      reviewIndex = index;
      for (const control of root.querySelectorAll('[data-ba="review-focus"]')) control.setAttribute('aria-pressed',String(Number(control.dataset.index)===index));
      const compare = button('compare');
      if (compare) { compare.setAttribute('aria-pressed','false'); compare.textContent = copy().compare; }
      if (root.classList.contains('ba-floating')) {
        panel.classList.add('ba-review-moment');
        button('expand').textContent = fmt(copy().reviewReturn,{time:rehearsalTimeLabel(row.time)});
        button('expand').focus({preventScroll:true});
      }
      announce(row.text,false,true);
      return;
    }
    const existing = promptText();
    const draft = reviewDraft && existing.endsWith(reviewDraft.prompt) ? existing.slice(0,-reviewDraft.prompt.length) : existing;
    const next = [draft.trimEnd(),row.prompt].filter(Boolean).join('\n');
    if (next.length>prompt.maxLength) { announce(copy().reviewFull,true); return; }
    selectedMode = 'auto'; clarification = ''; reviewDraft = row;
    setPrompt(next); updateButtons(); prompt.focus();
    prompt.setSelectionRange(0,0); prompt.scrollTop = 0;
    announce(copy().reviewDraft,false,true);
  }
  function pill(action, text, disabled = false) {
    const control = doc.createElement('button');
    control.type = 'button'; control.className = 'ba-pill'; control.dataset.ba = action;
    control.textContent = text; control.disabled = disabled;
    return control;
  }
  // The only commit controls live outside the scrolling conversation. Changing
  // the selection requires a fresh preview, never an implicit write.
  const selectionChanged = () => !!staged?.selectTurns && selectedGroups.size !== turnsOf(staged).length;
  function highlightedPlayers() {
    if (!onHighlight || reply?.kind !== 'answer' || !Array.isArray(reply.highlights) || !reply.highlights.length) return [];
    const {play,previewPlay} = getContext(), board = staged ? previewPlay : play;
    const ids = new Set(reply.highlights);
    for (const route of board?.routes || []) if (ids.has(route.id)) ids.add(route.playerId);
    return (board?.players || []).filter(player => ids.has(player.id));
  }
  function showField(fromAnswer = false) {
    if (!root.classList.contains('ba-docked') || pending || applying || continuing || sharedLesson || presentation || !config.hidden || selectionChanged()) return;
    if (expireObservations()) { outputView(); return; }
    const picks = matchupPicks();
    fieldAnswer = !picks?.size && fromAnswer && highlightedPlayers().length ? reply : null;
    if (picks?.size) {
      if (!checkReady(checkOwner())) { announce(copy().reviewChanged,true); return; }
      releaseMoment();
      const pairs=[...picks].map(([row,id])=>[row.playerIds[0],id]);
      onHighlight?.(pairs.flat(),undefined,pairs);
    } else if (fieldAnswer) onHighlight(fieldAnswer.highlights);
    else if (!staged) return;
    panel.classList.add('ba-collapsed');
    actionView(copy());
    button(picks?.size ? 'jump-matchups' : fieldAnswer ? 'return-answer' : 'jump-preview')?.focus({preventScroll:true});
  }
  function actionView(lang) {
    notifyDraft(lang);
    const players = highlightedPlayers(), changed = selectionChanged();
    staged?.setSelectionPending?.(changed);
    const show = !sharedLesson && config.hidden && !presentation && (!!staged || players.length > 0);
    if (!show || changed) panel.classList.remove('ba-collapsed');
    if (!isBoardView() || !players.length || fieldAnswer !== reply) fieldAnswer = null;
    button('view-board').hidden = !show;
    button('view-board').disabled = !!(changed || pending || applying || continuing);
    actions.replaceChildren();
    actions.hidden = true;
    if (sharedLesson || !config.hidden) return;
    const busy = !!(pending || applying || continuing);
    if (choosingMatchups() && !presentation) {
      const decisions = doc.createElement('div');
      decisions.className = 'ba-decisions';
      const selected = pill('jump-matchups',isBoardView() ? lang.checkReturnPicks : fmt(lang.checkSelected,{count:matchupPicks().size}));
      decisions.append(pill('clear-matchups',lang.checkReset,busy),
        pill('check-target',lang.checkPreviewTargets,busy || !!getContext().readOnly));
      actions.append(selected,decisions);
      actions.setAttribute('aria-label',lang.checkChoose);
    } else if (fieldAnswer) {
      const summary = doc.createElement('span');
      summary.className = 'ba-field-summary';
      summary.textContent = readable(fieldAnswer.fieldSummary || output.querySelector('.ba-answer :is(p,li,dd)')?.textContent)
        || [lang.highlighted,...players.map(player => readable(player.label))].join(' · ');
      actions.append(summary, pill('return-answer',lang.returnAnswer));
      actions.setAttribute('aria-label',lang.highlighted);
    } else if (staged) {
      const visible = previewCurrent();
      const imports = staged.importPlays?.length || 0, total = imports || stagedTurns.length;
      const count = imports ? selectedImportPlays.size : selectedGroups.size;
      const selected = imports || changed ? fmt(lang.selectedCount, {count,total}) : fmt(lang.pendingCount, {count});
      const jump = pill('jump-preview', isBoardView() ? lang.returnPreview : count ? selected : lang.noSelection);
      label(jump, lang.jumpPreview + ' · ' + jump.textContent);
      const blocked = busy || !!getContext().readOnly || !count;
      const caption = applying ? lang.applying : !visible ? lang.repreview :
        lastError?.action === 'apply' ? lang.applyRetry : imports > 1 ? fmt(lang.visionApplySelected, {count}) : lang.apply;
      const apply = pill('apply', caption, blocked || changed);
      apply.hidden = changed;
      const decisions = doc.createElement('div');
      decisions.className = 'ba-decisions';
      decisions.append(pill('discard', lang.discard, busy), apply);
      if (changed) decisions.append(pill('update-groups', applying ? lang.recheck : lang.updateGroups, blocked));
      actions.append(jump, decisions);
      actions.setAttribute('aria-label', lang.pendingTitle);
    } else if (reply?.undo) {
      const receipt = doc.createElement('strong');
      receipt.textContent = appliedLabel(lang);
      actions.append(receipt, pill('undo', lang.undo, busy));
      actions.setAttribute('aria-label', lang.applied);
    }
    actions.hidden = !actions.children.length;
  }

  function appliedLabel(lang) {
    return reply?.turns?.length > 1 ? fmt(lang.appliedTurns, {count:reply.turns.length}) : lang.applied;
  }
  function checkReady(handle) {
    return handle && handle===checkOwner() && !pending && !applying && !continuing &&
      !attachingFiles && !attachments.length && !recognition && !sharedLesson &&
      !presentation && config.hidden && !selectionChanged() && !!handle.reviewPlay?.();
  }
  function inspectCheck(row,trigger) {
    releaseMoment();
    const done = onHighlight?.([...row.playerIds,...row.routeIds],row.time);
    if (done===false) { announce(copy().reviewBusy,true); return; }
    if (typeof done==='function') releaseReview = done;
    const compare = button('compare');
    if (compare) { compare.setAttribute('aria-pressed','false'); compare.textContent = copy().compare; }
    if (root.classList.contains('ba-floating')) {
      momentTrigger = {owner:checkOwner(),index:trigger.dataset.index};
      panel.classList.add('ba-review-moment');
      button('expand').textContent = fmt(copy().checkReturn,{time:rehearsalTimeLabel(row.time)});
      button('expand').focus({preventScroll:true});
    }
    announce(readable(row.text),false,true);
  }
  function draftAdjustment(owner,row) {
    releaseMoment(); selectedMode='auto';
    const suggestion = readable(row.prompt);
    if (checkDraft && promptText()===checkDraft.text) setPrompt(checkDraft.original);
    const original = promptText();
    if (compose(suggestion,{append:true})) {
      checkDraft = {diagram:JSON.stringify(owner.reviewPlay()),suggestion,text:promptText(),original};
      announce(copy().reviewDraft,false,true);
    }
  }
  function checkView(owner,play,busy) {
    const lang=copy();
    output.append(panels.render(owner,{
      play,preview:owner===staged,lang,en:getLocale()==='en',busy:busy || !!presentation,
      canEdit:!getContext().readOnly && !presentation,
      ready:()=>{
        if (checkReady(owner)) return true;
        announce(lang.reviewChanged,true); return false;
      },
      focus:onHighlight && inspectCheck,
      adjust:row=>draftAdjustment(owner,row),
      onChange(){ updateButtons(); outputView(); },
      onPage(){ outputView(); reveal(q('.ba-checks summary'),true); },
      onKeep(){
        releaseMoment(); outputView();
        q('.ba-checks summary')?.focus({preventScroll:true});
        announce(lang.checkKeepNotice);
      },
    }));
  }
  function previewMatchups() {
    const owner = checkOwner(), picks = matchupPicks();
    if (!picks?.size || getContext().readOnly) return;
    if (!checkReady(owner)) { announce(copy().reviewChanged,true); return; }
    try {
      const next = owner.retarget(picks);
      releaseMoment();
      panel.classList.remove('ba-collapsed');
      picks.clear();
      stage(displayReply(next)); reply=staged; runState='preview'; lastError=null;
      updateButtons(); outputView({showReply:true});
      q('.ba-staged-title')?.focus({preventScroll:true});
    } catch (error) { announce(readable(error?.message,copy().reviewChanged),true); }
  }
  function stagedView(lang) {
    const visible = previewCurrent(), busy = !!(pending || applying || continuing || choosingMatchups());
    const heading = doc.createElement('h3');
    heading.className = 'ba-staged-title';
    heading.tabIndex = -1;
    const title = reply === staged ? lang.previewTitle : lang.pendingTitle;
    heading.textContent = stagedTurns.length > 1 ? title + ' · ' + fmt(lang.turnCount, {count:stagedTurns.length}) : title;
    output.append(heading);
    const checked = visible && staged.checks && !selectionChanged() && staged.reviewPlay?.();
    const manualCheck = localChecks.has(reply);
    if (checked && manualCheck) checkView(staged,checked,!!(pending || applying || continuing));
    else if (checked && staged.checks.issues.length && !panels.kept(staged)) {
      const link = pill('jump-check',fmt(lang.checkCount,{count:staged.checks.issues.length}));
      link.setAttribute('aria-controls','ba-check-report');
      heading.append(link);
    }
    if (!visible || getContext().readOnly) {
      const notice = doc.createElement('p');
      notice.className = 'ba-notice';
      notice.textContent = getContext().readOnly ? lang.readonly : staged.resumeTicket ? lang.resumeGroup : lang.checkPreview;
      output.append(notice);
    }
    if (Array.isArray(staged.importPlays) && staged.importPlays.length) {
      const items = staged.importPlays;
      activeImportIndex = Math.max(0, Math.min(activeImportIndex, items.length - 1));
      const active = items[activeImportIndex];
      const message = doc.createElement('p');
      message.textContent = readable(staged.message, fmt(lang.visionPreviewSummary, { count: items.length }));
      output.append(message);

      if (staged.importErrors?.length) {
        const warn = doc.createElement('p');
        warn.className = 'ba-import-warn';
        warn.textContent = fmt(lang.visionFailedSome, { count: staged.importErrors.length });
        output.append(warn);
      }

      const stepper = doc.createElement('div');
      stepper.className = 'ba-import-stepper';
      if (items.length > 1) {
        const prevBtn = pill('import-prev', '‹', busy);
        label(prevBtn, lang.visionPrev);
        const nextBtn = pill('import-next', '›', busy);
        label(nextBtn, lang.visionNext);
        const nav = doc.createElement('div');
        nav.className = 'ba-import-nav';
        const pos = doc.createElement('strong');
        pos.textContent = `${activeImportIndex + 1} / ${items.length} · ${active.play.title}`;
        nav.append(prevBtn, pos, nextBtn);
        stepper.append(nav);
      } else {
        const heading = doc.createElement('strong');
        heading.className = 'ba-import-single-title';
        heading.textContent = active.play.title;
        stepper.append(heading);
      }

      const meta = doc.createElement('div');
      meta.className = 'ba-import-meta';
      const sourceBadge = doc.createElement('span');
      sourceBadge.className = 'ba-import-badge';
      sourceBadge.textContent = lang.visionSources?.[active.sourceType] || active.sourceType;
      const formBadge = doc.createElement('span');
      formBadge.textContent = active.play.formation;
      const statBadge = doc.createElement('span');
      statBadge.textContent = fmt(lang.visionStats, { players: active.play.players.length, routes: active.play.routes.length });
      meta.append(sourceBadge, formBadge, statBadge);
      stepper.append(meta);

      if (active.warnings?.length) {
        const wlist = doc.createElement('ul');
        wlist.className = 'ba-import-warnings';
        for (const text of active.warnings.slice(0, 3)) {
          const li = doc.createElement('li');
          li.textContent = readable(text, lang.error);
          wlist.append(li);
        }
        stepper.append(wlist);
      }
      output.append(stepper);

      if (items.length > 1) {
        const fieldset = doc.createElement('fieldset');
        fieldset.className = 'ba-proposal-groups ba-import-list';
        const legend = doc.createElement('legend');
        legend.textContent = fmt(lang.visionApplySelected, { count: selectedImportPlays.size });
        fieldset.append(legend);
        items.forEach((item, index) => {
          const row = doc.createElement('div');
          row.className = `ba-import-row${index === activeImportIndex ? ' is-active' : ''}`;
          const check = doc.createElement('input');
          check.type = 'checkbox';
          check.dataset.baImportPlay = String(index);
          check.checked = selectedImportPlays.has(index);
          check.disabled = busy;
          check.setAttribute('aria-label', item.play.title);
          const pick = doc.createElement('button');
          pick.type = 'button';
          pick.className = 'ba-import-pick';
          pick.dataset.ba = 'import-focus';
          pick.dataset.index = String(index);
          pick.disabled = busy;
          pick.innerHTML = `<strong>${index + 1}. ${e(item.play.title)}</strong><small>${e(item.play.formation)} · ${e(fmt(lang.visionStats, { players: item.play.players.length, routes: item.play.routes.length }))}</small>`;
          row.append(check, pick);
          fieldset.append(row);
        });
        const err = doc.createElement('p');
        err.className = 'ba-group-error';
        err.setAttribute('role', 'alert');
        err.textContent = !selectedImportPlays.size ? lang.visionSelectAtLeastOne : '';
        err.hidden = !err.textContent;
        fieldset.append(err);
        output.append(fieldset);
      }

      if (visible && staged.rehearse) output.append(pill('rehearse', lang.rehearse, busy));
      if (visible && staged.compare) {
        const comparing = !!staged.isComparing?.();
        const compareBtn = pill('compare', comparing ? lang.exitCompare : lang.compare, busy);
        compareBtn.setAttribute('aria-pressed', String(comparing));
        output.append(compareBtn);
      }
      return;
    }

    const groups = turnsOf(staged), selectable = typeof staged.selectTurns === 'function' && groups.length > 1;
    const changes = Array.isArray(staged.changes) ? staged.changes.map(change => readable(change, lang.previewTitle)) : [];
    const message = readable(staged.message);
    if (reply === staged && message && ![changes.join('\n'), ...changes, ...groups.map(turn => turn.summary)].includes(message)) {
      appendAnswer(output, message);
    } else if (!changes.length && !selectable) {
      appendAnswer(output, message || lang.previewOnly);
    }

    const list = doc.createElement('ul');
    list.className = 'ba-changes';
    if (selectable) {
      const fieldset = doc.createElement('fieldset'); fieldset.className = 'ba-proposal-groups';
      const legend = doc.createElement('legend'); legend.className = 'ba-spoken-only'; legend.textContent = lang.chooseGroups; fieldset.append(legend);
      groups.forEach((turn,index) => {
        const item = doc.createElement('li'), label = doc.createElement('label'), check = doc.createElement('input');
        check.type = 'checkbox'; check.dataset.baGroup = String(index); check.checked = selectedGroups.has(index); check.disabled = busy;
        const text = doc.createElement('span');
        appendChange(text, readable(turn.summary || turn.instruction, lang.previewTitle));
        label.append(check,text); item.append(label); list.append(item);
      });
      const hint = doc.createElement('small'); hint.textContent = selectionChanged() ? lang.previewOutdated : lang.groupHint;
      const error = doc.createElement('p'); error.className = 'ba-group-error'; error.setAttribute('role','alert');
      error.textContent = !selectedGroups.size ? lang.groupRequired : groupError; error.hidden = !error.textContent;
      fieldset.append(list, hint, error); output.append(fieldset);
    } else if (changes.length) {
      for (const change of changes) {
        const item = doc.createElement('li');
        appendChange(item, change);
        list.append(item);
      }
      output.append(list);
    }
    const changed = selectionChanged(), blocked = busy || changed;
    if (staged.revert) output.append(pill('revert', lang.revert, blocked));
    if (visible && staged.rehearse) output.append(changed
      ? pill('update-rehearse',lang.updateRehearse,busy || !selectedGroups.size || !!getContext().readOnly)
      : pill('rehearse',lang.rehearse,busy));
    if (visible && staged.compare) {
      const comparing = !!staged.isComparing?.();
      const compareBtn = pill('compare', comparing ? lang.exitCompare : lang.compare, blocked);
      compareBtn.setAttribute('aria-pressed', String(comparing));
      output.append(compareBtn);
    }
    if (checked && !manualCheck) checkView(staged,checked,!!(pending || applying || continuing));
  }
  // Reading is presentation state only. It must survive a repaint without
  // changing the turn sent to the model or the preview awaiting approval.
  const expandedReplies = new WeakSet(), expandedTurns = new WeakMap();
  const expandedMeasurements = new WeakSet();
  function measuredTrial(result,lang) {
    const details = doc.createElement('details'), summary = doc.createElement('summary');
    details.className = 'ba-trial';
    summary.dataset.ba = 'trial-measurements';
    summary.textContent = lang.trialMeasurements;
    details.append(summary);
    appendAnswer(details, readable(result.measurements));
    details.open = expandedMeasurements.has(result);
    details.addEventListener('toggle',()=>{
      if (details.open) expandedMeasurements.add(result);
      else expandedMeasurements.delete(result);
    });
    output.append(details);
  }
  function answerToggle(body, expanded, paint, index) {
    const lang = copy(), toggle = pill(index == null ? 'toggle-answer' : 'toggle-history-answer', '');
    toggle.className = 'ba-read-answer';
    if (index != null) toggle.dataset.index = String(index);
    toggle.setAttribute('aria-controls', body.id);
    const show = open => {
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? lang.collapseAnswer : lang.expandAnswer;
      if (index != null) toggle.setAttribute('aria-label', fmt(lang.historyAnswer, {action:toggle.textContent, turn:index + 1}));
      paint(open);
    };
    show(expanded);
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      show(open);
      // On short screens the disclosure can be the last visible line. Bring
      // the first lines into view without scrolling the field or losing focus.
      if (open && body.getBoundingClientRect().top + 48 > content.getBoundingClientRect().bottom) {
        content.scrollTop += Math.max(0, toggle.getBoundingClientRect().top - content.getBoundingClientRect().top - 6);
      }
    });
    return toggle;
  }
  function answerView(result, message, lang) {
    if (result.kind !== 'answer' || result.action || !longAnswer(message)) {
      appendAnswer(output, message);
      return;
    }
    const heading = doc.createElement('div'), body = doc.createElement('div');
    heading.className = 'ba-turn-heading ba-reply-heading';
    heading.textContent = lang.responseTitle;
    body.id = 'ba-current-answer';
    const article = appendAnswer(body, message), lead = answerLead(article);
    heading.append(answerToggle(body, expandedReplies.has(result), open => {
      if (open) expandedReplies.add(result); else expandedReplies.delete(result);
      body.replaceChildren(open ? article : lead);
    }));
    output.append(heading, body);
  }
  function historyView() {
    const lang = copy(), records = thread.records(), history = q('.ba-history'), list = q('.ba-history-list');
    const previous = expandedTurns.get(thread), openTurns = new Map();
    if (!sharedLesson) expandedTurns.set(thread, openTurns);
    history.hidden = sharedLesson || !records.length || !config.hidden;
    const stale = records.some(record => record.status === TURN_STATUS.stale && record.kind === 'edit');
    q('[data-ba-history-title]').textContent = sharedLesson ? '' : lang.conversation + ' · ' + records.length + (stale ? ' · ' + lang.staleHistory : '');
    list.replaceChildren();
    if (!sharedLesson) records.forEach((record, index) => {
      const item = doc.createElement('li'); item.className = 'ba-turn';
      const heading = doc.createElement('div'); heading.className = 'ba-turn-heading';
      const state = doc.createElement('span'); state.className = 'ba-turn-status'; state.dataset.status = record.status || 'answered';
      state.textContent = record.status === TURN_STATUS.stale && record.kind !== 'edit' ? lang.previousBoard :
        lang.turnStates[record.status || (record.kind === 'clarify' ? 'clarify' : 'answered')] || lang.turnStates.answered;
      heading.append(state); item.append(heading);
      if (record.instruction) { const user = doc.createElement('p'); user.className = 'ba-turn-user'; user.textContent = record.instruction; item.append(user); }
      const message = record.summary || record.message;
      const full = record.kind === 'answer' && readable(record.message);
      if (full && longAnswer(full)) {
        if (message !== record.message) appendAnswer(item, readable(message, lang.replyUnavailable), 'ba-turn-answer');
        if (index === records.length - 1 && reply?.kind === 'answer' && reply.message === record.message && !record.status) {
          const jump = pill('jump-answer', lang.jumpAnswer);
          jump.className = 'ba-read-answer';
          jump.addEventListener('click', () => reveal(output, true));
          heading.append(jump);
        } else {
          const body = doc.createElement('div');
          body.id = 'ba-past-answer-' + index;
          item.append(answerToggle(body, previous?.get(index) === full, open => {
            if (open) openTurns.set(index, full); else openTurns.delete(index);
            if (open && !body.firstChild) appendAnswer(body, full, 'ba-turn-answer');
            body.hidden = !open;
          }, index), body);
        }
      } else if (message) appendAnswer(item, readable(message, lang.replyUnavailable), 'ba-turn-answer');
      if (record.status === TURN_STATUS.stale && record.kind === 'edit' && record.instruction) { const action = pill('repreview-turn', lang.resumePreview, !!pending || !!staged || !!applying); action.dataset.turnIndex = String(index); item.append(action); }
      list.append(item);
    });
    const running = q('.ba-run-state');
    running.dataset.state = runState;
    running.hidden = !config.hidden || ['idle','complete','applied','undone','running','preview','applying','previewing'].includes(runState);
    running.textContent = running.hidden ? '' : runState === 'clarify' && !staged
      ? lang.turnStates.clarify : lang.runStates[runState] || lang.loading;
  }
  function reveal(node, focus = false) {
    if (!node || node.hidden || panel.hidden) return;
    const offset = node.getBoundingClientRect().top - content.getBoundingClientRect().top;
    content.scrollTop = Math.max(0, content.scrollTop + offset - 12);
    if (focus) node.focus({preventScroll:true});
    button('jump-reply').hidden = true;
  }
  // A local choice replaces its own button when the answer renders. Move to
  // the next decision, without pulling a reader back or opening a touch keyboard.
  function focusReply(source, fromChoice) {
    if (panel.hidden || !config.hidden || readingDuringRequest || composing ||
        (doc.activeElement !== doc.body && doc.activeElement !== source)) return;
    if (reply?.kind === 'clarify') {
      const first = button('local-suggestion') || button('choose-target');
      if (!first) { prompt.focus({preventScroll:true}); return; }
      const clipped = first.getBoundingClientRect().bottom - content.getBoundingClientRect().bottom;
      if (clipped > 0) content.scrollTop += clipped + 6;
      first.focus({preventScroll:true});
    } else if (fromChoice) {
      const target = lastError ? q('.ba-recovery') : reply?.kind === 'preview' ? q('.ba-staged-title') : output;
      target?.focus({preventScroll:true});
    }
  }
  function focusAfterPaint(previous) {
    if (!previous || previous.isConnected || panel.hidden) return;
    const {ba, baGroup, baImportPlay, index} = previous.dataset;
    let next;
    if (baGroup != null) next = q('[data-ba-group="' + baGroup + '"]');
    else if (baImportPlay != null) next = q('[data-ba-import-play="' + baImportPlay + '"]');
    else if (ba) next = index == null ? button(ba) : q('[data-ba="' + ba + '"][data-index="' + index + '"]');
    if (next && !next.disabled && !next.closest('[hidden]')) next.focus({preventScroll:true});
  }
  function outputView({showReply = false} = {}) {
    panels.capture();
    restoreSuspended();
    expireObservations();
    const scrollTop = content.scrollTop, previous = root.contains(doc.activeElement) ? doc.activeElement : null;
    const lang = copy(), traceBox = q('.ba-trace');
    const traceOffset = () => traceBox.getBoundingClientRect().top - content.getBoundingClientRect().top;
    const traceTop = traceBox.open && !traceBox.hidden ? traceOffset() : Infinity;
    tasksView(); traceView(); historyView(); actionView(lang); updatePromptHint();
    output.setAttribute('aria-label', lang.responseTitle);
    if (!config.hidden || sharedLesson || !reply && !lastError) button('jump-reply').hidden = true;
    output.replaceChildren();
    if (sharedLesson) {
      output.hidden = !config.hidden;
      q('.ba-welcome').hidden = true;
      if (config.hidden) {
        const hint = doc.createElement('p'); hint.textContent = lang.sharedLesson;
        output.append(hint);
        if (lastError && !pending) output.append(pill('retry', lang.retry, !!applying));
        if (staged) output.append(pill('discard', lang.discard, !!pending || !!applying));
      }
      return;
    }
    output.hidden = (!reply && !staged) || !config.hidden;
    q('.ba-welcome').hidden = !!reply || !!staged || !!pending || !!lastError || !config.hidden;
    if (reply?.kind === 'search') {
      const items = reply.items || [];
      output.innerHTML = '<p class="ba-results-title">' + (items.length ? lang.matches + ' · ' + items.length : lang.empty) + '</p>';
      if (items.length && staged) {
        const notice = doc.createElement('p'); notice.className = 'ba-notice';
        notice.textContent = lang.resolveBeforeAdd;
        output.append(notice);
      }
      for (const [i, item] of items.entries()) {
        const card = doc.createElement('article');
        card.className = 'ba-card';
        const image = /^\.?\/?data\/huddle-art\/[\w.-]+$/.test(item.image || '') ? '<img loading="lazy" draggable="false" src="' + e(item.image) + '" alt="">' : '';
        const details = [item.team, item.formation, item.editable ? lang.editable : lang.reference].filter(Boolean).join(' · ');
        const added = catalogItemAdded(item);
        card.innerHTML = `<div class="ba-card-top">${image}<div><small>${e(details)}</small><strong>${e(item.title)}</strong></div><button class="ba-pill" type="button" data-ba="add" data-index="${i}" ${staged || applying || continuing || pending || added || item.adding || getContext().readOnly ? 'disabled' : ''}>${added ? lang.added : lang.add}</button></div>
        <p><small class="ba-why">${e(lang.reason)}</small> ${e(readable(item.reason))}</p>`;
        output.append(card);
      }
    } else if (localChecks.has(reply)) {
      // History keeps the readable answer. The active surface has a single
      // interactive report, even after a manual recheck of a pending preview.
      if (!staged) {
        const checked = reply.reviewPlay?.();
        if (checked) checkView(reply,checked,!!(pending || applying || continuing));
      }
    } else if (reply && reply !== staged) {
      if (reply.kind === 'edit' && reply.turns?.length > 1) {
        const list = doc.createElement('ul');
        list.className = 'ba-changes';
        for (const turn of reply.turns) {
          const item = doc.createElement('li');
          appendChange(item, readable(turn.summary || turn.instruction, lang.applied));
          list.append(item);
        }
        output.append(list);
      } else answerView(reply, readable(reply.message, reply.kind === 'edit' ? lang.applied : lang.replyUnavailable), lang);
      if (reply.kind==='answer' && reply.measurements && !reply.action) measuredTrial(reply,lang);
      if (reply.action?.run) output.append(pill('continue', reply.action.label, !!continuing || !!applying));
      if (reply.kind === 'handoff' && onHandoff) output.append(pill('handoff', lang.handoff));
      if (reply.kind === 'clarify' && reply.choices?.length && canEditLocally()) {
        const choices = doc.createElement('div');
        choices.className = 'ba-examples';
        choices.setAttribute('role','group');
        choices.setAttribute('aria-label',readable(reply.message,lang.turnStates.clarify));
        reply.choices.forEach(({label},index) => {
          const text = readable(label);
          if (!text) return;
          const pick = pill('local-suggestion',text,!!pending || !!applying);
          pick.dataset.index = String(index);
          choices.append(pick);
        });
        if (choices.childElementCount) output.append(choices);
      }
      if (reply.kind === 'clarify' && targetCandidates.length) {
        const candidates = doc.createElement('div'); candidates.className = 'ba-candidates';
        candidates.setAttribute('role','group');
        candidates.setAttribute('aria-label',readable(reply.message,lang.turnStates.clarify));
        targetCandidates.forEach((candidate, index) => {
          const team = candidate.side === 'defense' ? lang.defense : candidate.side === 'offense' ? lang.offense : '';
          const title = [String(index+1) + '. ' + candidate.label,candidate.number ? '#' + candidate.number : '',candidate.name,team,candidate.assignment].filter(Boolean).join(' · ');
          const choose = pill('choose-target',readable(title,String(index+1)),!!pending || !!applying || !!continuing);
          choose.dataset.targetIndex = String(index);
          if (candidate.position) {
            const hint = doc.createElement('span');
            hint.textContent = candidate.position;
            choose.setAttribute('aria-label',choose.textContent + ' · ' + hint.textContent);
            choose.append(hint);
          }
          choose.addEventListener('pointerenter',()=>onHighlight?.([candidate.id]));
          choose.addEventListener('focus',()=>onHighlight?.([candidate.id]));
          candidates.append(choose);
        });
        output.append(candidates);
      }
    }
    if (staged) stagedView(lang);
    if (lastError && !pending) {
      output.hidden = !config.hidden;
      const recovery = doc.createElement('div'); recovery.className = 'ba-recovery'; recovery.tabIndex = -1;
      const message = doc.createElement('p'); message.textContent = lastError.message;
      if (lastError.excerpt) {
        const original = doc.createElement('blockquote');
        original.textContent = lastError.excerpt;
        recovery.append(original);
      }
      recovery.append(message);
      if (lastError.action !== 'apply') {
        recovery.append(pill('retry', lang.retry, !!applying));
        if (!lastError.rateLimited) recovery.append(pill('settings', lang.settings));
      }
      output.append(recovery);
    }
    // New answers start at the first line. A reader in the activity log or
    // history keeps their place, even when the preview above changes height.
    if (showReply && config.hidden && !output.hidden && !readingDuringRequest) {
      reveal(lastError ? q('.ba-recovery') : output);
    } else {
      if (traceTop <= 12 && !traceBox.hidden) {
        // Reading layout may trigger native scroll anchoring. Only correct
        // the residual distance, using the browser's current scroll offset.
        const shift = traceOffset() - traceTop;
        content.scrollTop = Math.max(0, content.scrollTop + shift);
      } else content.scrollTop = scrollTop;
      if (showReply && readingDuringRequest) button('jump-reply').hidden = false;
    }
    focusAfterPaint(previous);
  }
  function stopSpeech() {
    const instance = recognition;
    recognition = null;
    if (instance) {
      instance.onresult = instance.onerror = instance.onend = null;
      instance.abort();
      notifyDraft(copy());
    }
  }
  function cancel({record = true, render = true} = {}) {
    if (pending) {
      pending.abort(); pending = null;
      if (record && activeInstruction) thread.add({instruction:activeInstruction,kind:'error',status:TURN_STATUS.canceled,message:copy().canceled});
      runState = 'canceled';
    }
    activeInstruction = ''; readingDuringRequest = false; stopSpeech(); announce();
    if (render) { updateButtons(); outputView(); }
  }
  function reset() {
    reviewOpen = false; reviewDraft = null; checkDraft = null;
    cancel({record:false}); continuing = null; discardStaged(false); clearAttachments(); clarification = ''; selectedMode = 'auto'; reply = null; thread.clear(); sessions.clear(); suspended.clear(); trace = []; runNumber = 0; runState = 'idle'; lastError = null; lastAppliedTurns = []; targetCandidates = [];
    q('.ba-trace').open = false;
    q('.ba-history').open = false;
    prompt.value = ''; updatePromptHint();
    outputView(); updateButtons();
  }
  function showConfig(show) {
    if (show) { settingsScroll = content.scrollTop; syncModelOptions(); }
    config.hidden = !show; updateReadyBanner(); outputView(); updateButtons();
    content.scrollTop = show ? 0 : settingsScroll;
    if (show) key.focus();
  }
  function promptText() {
    return sharedLesson && coveredDraft.replace(/[\r\n]/g, '') === prompt.value ? coveredDraft : prompt.value;
  }
  function setPrompt(value) {
    composing = false;
    coveredDraft = sharedLesson ? value : '';
    prompt.value = value;
  }
  function setSharedLesson(active) {
    if (sharedLesson === active) return;
    const draft = promptText(), hadFocus = doc.activeElement === prompt;
    stopSpeech();
    if (active) clearAttachments();
    prompt.hidden = true; prompt.removeAttribute('data-ba-prompt'); prompt.value = '';
    sharedLesson = active;
    panel.toggleAttribute('data-ba-shared-lesson', active);
    prompt = active ? coveredPrompt : ordinaryPrompt;
    prompt.hidden = false; prompt.setAttribute('data-ba-prompt','');
    setPrompt(draft);
    updatePromptHint();
    attachmentsView(); announce(); updateReadyBanner(); updateButtons(); outputView();
    if (hadFocus) prompt.focus({preventScroll:true});
  }
  // An open panel is a window of the whole page, not of the pitch: it lives in a
  // viewport layer so it can be moved anywhere and is never clipped by the board.
  // Phones and touch tablets dock it above the software keyboard instead.
  let position = null, presentation = null, opener = null;
  // The outer page scrolls independently of the conversation. Measure the
  // stable grid row, but only resize the inspector, leaving the pitch alone.
  let dockSlot = null, dockFrame = null, shortDock = false, dockEvents;
  const dockObserver = win.ResizeObserver && new win.ResizeObserver(queueDockFit);
  function fitDock() {
    const row = dockSlot?.closest('.editor-layout');
    if (!row) return false;
    const view = win.visualViewport;
    const height = view?.height || win.innerHeight;
    const offset = Math.max(0, row.getBoundingClientRect().top - (view?.offsetTop || 0));
    const room = Math.floor(height - offset - 12);
    // Below 290px the controls wrap to an extra row. Leave room for the
    // tabs, heading, footer and a few lines of the coach's conversation.
    const minimum = dockSlot.clientWidth < 290 ? 400 : 332;
    if (height < 500 || room < minimum) return true;
    const value = room + 'px';
    if (dockSlot.style.getPropertyValue('--assistant-room') !== value) dockSlot.style.setProperty('--assistant-room', value);
    return false;
  }
  function queueDockFit() {
    if (!dockSlot || dockFrame !== null) return;
    dockFrame = win.requestAnimationFrame(() => {
      dockFrame = null;
      if (dockSlot && fitDock() !== shortDock) syncPanelLayout();
    });
  }
  function watchDock(slot) {
    if (slot !== dockSlot) {
      dockEvents?.abort();
      dockObserver?.disconnect();
      dockSlot?.style.removeProperty('--assistant-room');
      if (dockFrame !== null) win.cancelAnimationFrame(dockFrame);
      dockFrame = null;
      dockSlot = slot;
      if (slot) {
        dockEvents = new win.AbortController();
        const options = {passive:true, signal:dockEvents.signal};
        win.addEventListener('scroll', queueDockFit, options);
        win.visualViewport?.addEventListener('scroll', queueDockFit, options);
        win.visualViewport?.addEventListener('resize', queueDockFit, options);
        dockObserver?.observe(slot);
        for (const el of doc.querySelectorAll('#cloud-root,.workspace-nav,.topbar,.play-header,.readonly-banner,.import-notice')) dockObserver?.observe(el);
      }
    }
    shortDock = fitDock();
  }
  function placePanel() {
    if (position) return positionPanel(position.x, position.y);
    const anchor = host.getBoundingClientRect(), layer = root.getBoundingClientRect();
    positionPanel(anchor.right - layer.left - panel.offsetWidth - 10, anchor.top - layer.top + 10);
  }
  // Moving a live panel between hosts can reset the scroller. A different
  // column width can also rewrap every line above the current reading point.
  function captureReadingPosition() {
    const offset = content.scrollTop;
    if (!offset) return;
    if (content.scrollHeight - content.clientHeight - offset < 2) return () => { content.scrollTop = content.scrollHeight; };
    const top = content.getBoundingClientRect().top;
    const rows = content.querySelectorAll('.ba-history[open] .ba-turn,.ba-answer > *,.ba-staged-title,.ba-checks summary,.ba-checks[open] [data-check],.ba-proposal-groups label,.ba-trace[open] li,.ba-config label');
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (!rect.height || rect.bottom <= top || rect.top >= top + content.clientHeight) continue;
      const inset = rect.top - top;
      return () => {
        const shift = row.getBoundingClientRect().top - content.getBoundingClientRect().top - inset;
        content.scrollTop += shift;
      };
    }
    return () => { content.scrollTop = offset; };
  }
  function syncPanelLayout() {
    const opened = !panel.hidden, dockHost = presentation?.host ?? getContext().dockHost;
    if (!presentation) doc.querySelector('.compact-nav [data-action="assistant-task"]')?.setAttribute('aria-expanded',String(opened));
    const docked = !presentation && opened && (win.innerWidth <= 600 || !!win.matchMedia?.('(any-pointer: coarse)').matches);
    watchDock(opened && !docked && !presentation ? dockHost ?? null : null);
    const floating = !presentation && opened && (docked || floatingRequested || !dockHost || shortDock);
    const parent = presentation?.host ?? (floating ? doc.body : opened && dockHost ? dockHost : host);
    const restoreReading = opened && root.parentElement !== parent ? captureReadingPosition() : null;
    root.classList.toggle('ba-floating', floating);
    root.classList.toggle('ba-docked', docked);
    root.classList.toggle('ba-task-panel', opened && !floating);
    button('float').hidden = !!presentation || !dockHost || docked || shortDock;
    button('float').textContent = floatingRequested ? copy().dock : copy().float;
    q('.ba-mode-switch').hidden = !!presentation || !dockHost || floating;
    if ((!docked || (!staged && !fieldAnswer && !choosingMatchups())) && isBoardView()) {
      panel.classList.remove('ba-collapsed');
      actionView(copy());
    }
    if (root.parentElement !== parent) {
      const focus = root.contains(doc.activeElement) ? doc.activeElement : null;
      parent.append(root);
      if (opened) focus?.focus({preventScroll:true});
    }
    if (docked || !floating) { panel.style.left = ''; panel.style.top = ''; panel.style.right = ''; }
    else placePanel();
    if (presentation) presentation.onOpenChange(opened);
    else onPanelChange?.({open:opened,docked,floating,touchSheet:docked});
    restoreReading?.();
  }
  function setOpen(opened) {
    if (opened && panel.hidden) opener = doc.activeElement?.closest('[data-action="assistant-task"],[data-ba="open"]');
    panel.hidden = !opened;
    button('open').hidden = opened;
    button('open').setAttribute('aria-expanded', String(opened));
    syncPanelLayout();
  }
  function close({clear = false, suspend = false} = {}) {
    // Collapsing is a view action: the uncommitted proposal and conversation stay intact.
    const returnFocus = root.contains(doc.activeElement);
    releaseMoment();
    if (suspend) cancel();
    stopSpeech(); config.hidden = true; setOpen(false);
    if (clear) { key.value = ''; reset(); updateReadyBanner(); }
    if (returnFocus) {
      const trigger = [opener, button('open'), ...doc.querySelectorAll('[data-action="assistant-task"]')]
        .find(el => el?.isConnected && !el.closest('[hidden],[inert],:disabled') && el.getClientRects().length);
      (presentation?.trigger || trigger)?.focus();
    }
    opener = null;
    const origin = settingsOrigin;
    settingsOrigin = null;
    origin?.onReturn(!destroyed && !clear && !suspend);
  }
  function updatePromptHint(ctx = getContext(), lang = copy()) {
    const hint = sharedLesson ? lang.sharedPrompt : ctx.play?.reference ? lang.referencePrompt : ctx.readOnly ? lang.viewPrompt : staged?.stackable ? lang.followupPrompt : lang.prompt;
    label(prompt,hint);
    prompt.placeholder = !sharedLesson && clarification ? lang.clarified : hint;
  }
  function examples(ctx = getContext()) {
    if (!canEditLocally(ctx)) return {};
    return boardExamples({...ctx,play:ctx.previewPlay || ctx.play},getLocale(),{localOnly:!key.value.trim() || !model.value.trim()});
  }
  function updateGuide(ctx = getContext(), lang = copy()) {
    q('[data-ba-guide]').textContent = presentation?.guide ?? (ctx.play?.reference ? lang.referenceGuide : ctx.readOnly ? lang.guideSearch : lang.guide);
  }
  function refresh() {
    const ctx = getContext(), lang = copy();
    if (locale !== getLocale()) {
      locale = getLocale();
      for (const n of root.querySelectorAll('[data-text]')) n.textContent = lang[n.dataset.text];
      for (const action of ['open','settings','close']) label(button(action), lang[action]);
      q('[data-ba-drag]').title = lang.move;
      syncModelOptions();
    }
    if (scope !== ctx.scope) switchScope(ctx.scope);
    const scopeLabel = q('.ba-scope');
    scopeLabel.textContent = scopeLabel.title = ctx.title || '';
    updateGuide(ctx, lang);
    const viewOnly = !!ctx.readOnly || !!ctx.play?.reference;
    q('.ba-safety-strip').hidden = viewOnly;
    const example = examples(ctx);
    button('edit').textContent = example.editLabel || lang.edit;
    button('route-edit').textContent = example.routeLabel || lang.routeEdit;
    button('edit').hidden = viewOnly;
    button('route-edit').hidden = viewOnly;
    updatePromptHint(ctx,lang);
    updateReadyBanner();
    updateButtons(); outputView();
  }
  function mount(next) {
    if (destroyed || !next) return;
    host = next;
    refresh(); syncPanelLayout();
  }
  function open() {
    panel.classList.remove('ba-collapsed');
    refresh(); setOpen(true);
    if (root.classList.contains('ba-docked')) {
      const heading = q('#board-ai-heading');
      heading.tabIndex = -1; heading.focus({preventScroll:true});
    } else prompt.focus();
  }
  function openSettings({onReturn} = {}) {
    if (destroyed || pending || applying || continuing || settingsOrigin) return false;
    if (onReturn) settingsOrigin = {onReturn, wasOpen:!panel.hidden};
    open(); panel.classList.remove('ba-collapsed'); showConfig(true);
    return true;
  }
  // A full-screen view owns its own dialog layer. Move this instance into that
  // layer, keeping its request, draft and staged confirmation in the same session.
  function presentIn(next, {trigger, onOpenChange, guide, examples = []}) {
    const state = {host:next, trigger, onOpenChange, guide};
    const wasOpen = !panel.hidden, wasCollapsed = panel.classList.contains('ba-collapsed');
    const ordinaryExamples = q('.ba-examples');
    const localExamples = doc.createElement('div');
    localExamples.className = 'ba-examples';
    for (const example of examples) {
      const exampleButton = doc.createElement('button');
      exampleButton.type = 'button';
      exampleButton.className = 'ba-pill';
      exampleButton.textContent = example.label;
      exampleButton.addEventListener('click', () => {
        selectedMode = 'auto';
        clarification = '';
        compose(example.prompt,{append:true});
      });
      localExamples.append(exampleButton);
    }
    ordinaryExamples.hidden = true;
    ordinaryExamples.after(localExamples);
    presentation = state;
    updateReadyBanner(); outputView();
    panel.setAttribute('role', 'region');
    panel.removeAttribute('aria-modal');
    updateGuide();
    syncPanelLayout();
    return () => {
      if (presentation !== state || destroyed) return;
      setSharedLesson(false);
      presentation = null;
      updateReadyBanner(); outputView();
      localExamples.remove();
      ordinaryExamples.hidden = false;
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'false');
      panel.classList.toggle('ba-collapsed', wasCollapsed);
      if (!wasOpen) { config.hidden = true; stopSpeech(); }
      updateGuide();
      setOpen(wasOpen);
      return wasOpen ? prompt : button('open');
    };
  }
  async function send(retry) {
    if (composing) return;
    if (expireObservations()) { outputView(); if (retry?.routeChoice || retry?.resolvedIds) return; }
    const requestFocus = doc.activeElement;
    const fromChoice = !!retry?.instruction && reply?.choices?.some(row => row.instruction === retry.instruction);
    if (pending) { cancel(); prompt.focus(); return; }
    const lang = copy(), draft = promptText(), text = (retry?.instruction ?? draft).trim();
    const mode = retry?.mode || selectedMode;
    const hasVision = attachments.length > 0 && typeof onVisionImport === 'function';
    if ((!text && !hasVision) || recognition || applying || continuing || attachingFiles) return;
    if (choosingMatchups()) { announce(lang.checkResolve,true); return; }
    const owner = checkOwner();
    if (checkDraft && text===checkDraft.text.trim() &&
        (selectionChanged() || JSON.stringify(owner?.reviewPlay?.())!==checkDraft.diagram ||
         !owner?.checks?.issues.some(row=>readable(row.prompt)===checkDraft.suggestion))) {
      announce(lang.checkExpired,true);
      prompt.focus(); return;
    }
    const reviewing = reviewDraft && text.includes(reviewDraft.prompt);
    if (reviewing && !reviewData().rows.some(row=>JSON.stringify(row)===JSON.stringify(reviewDraft))) {
      reviewView(); announce(lang.reviewChanged,true); return;
    }
    if (hasVision && getContext().readOnly) { announce(lang.readonly, true); return; }
    const ctx = getContext();
    const direct = !hasVision && !presentation && !sharedLesson && !reviewing && mode !== 'search' && !!ctx.play;
    const localMirror = direct && isMirrorCommand(text);
    // Only complete an immediately preceding local alignment question.
    // A free-form reply is sent to the model verbatim, without a guessed verb.
    const previous = conversationRecords(thread.records());
    let decision = direct && !localMirror && recognizeLocal?.(text,previous);
    let instruction = text || lang.visionDefaultPrompt;
    if (direct && !localMirror && !decision && !retry?.instruction && reply?.frontPrompt) {
      const followup = reply.frontPrompt + text;
      const alignment = recognizeLocal?.(followup);
      if (alignment?.kind === 'align') { decision = alignment; instruction = followup; }
    }
    const local = localMirror || !!decision;
    if (local && decision?.kind !== 'playback' && (ctx.play.reference || ctx.readOnly && decision?.kind !== 'inspect')) { announce(lang.readonly,true); return; }
    if (staged?.resumeTicket) { announce(lang.resumeGroup,true); return; }
    if (localMirror && staged) { announce(lang.resolveFirst,true); return; }
    if (!local && (!key.value.trim() || !model.value.trim())) { showConfig(true); announce(lang.configure); return; }
    if (!local && provider.value === 'custom' && !baseUrl.value.trim()) { showConfig(true); announce(lang.customUrlRequired,true); baseUrl.focus(); return; }
    if (hasVision && !providerSupportsVision(provider.value)) { showConfig(true); announce(lang.visionUnsupported, true); provider.focus(); return; }
    // A playbook transaction cannot be built upon; it is confirmed or dropped first.
    if (staged && (!staged.stackable || hasVision)) { announce(lang.resolveFirst, true); return; }
    if (staged?.selectTurns && selectedGroups.size !== turnsOf(staged).length) { announce(lang.updateGroupsFirst,true); return; }
    if (!local) setModelConnection(readConnection());
    releaseMoment();
    const requestScope = getContext().scope;
    const control = new AbortController();
    pending = control;
    const visionPages = hasVision ? attachments.slice() : null;
    if (hasVision) { attachments = []; attachmentsView(); }
    activeInstruction = instruction; lastError = null; targetCandidates = []; runState = 'running';
    runNumber++;
    readingDuringRequest = false;
    config.hidden = true; reply = null; outputView(); updateButtons();
    announce(hasVision ? lang.visionScouting : lang.loading);
    try {
      const response = local
        ? await onRequest({prompt:instruction,mode:'edit',signal:control.signal,locale:getLocale(),
            ...(localMirror ? {localMirror:true} : {localCommand:true,previous,
              ...(retry?.routeChoice && {routeChoice:retry.routeChoice}),
              ...(retry?.resolvedIds && {reviewPlayerIds:retry.resolvedIds})})})
        : hasVision
        ? await onVisionImport({
            pages: visionPages,
            prompt: instruction,
            provider: provider.value,
            protocol: protocol.value,
            baseUrl: provider.value === 'custom' ? baseUrl.value.trim() : '',
            model: model.value.trim(),
            apiKey: key.value.trim(),
            signal: control.signal,
            locale: getLocale(),
            onEvent(event) {
              if (pending !== control || control.signal.aborted || requestScope !== getContext().scope) return;
              if (event.type === 'scout_start') {
                announce(lang.visionScouting);
                recordEvent({ type: 'tool', name: 'vision_scout', args: { pages: event.pageCount }, summary: lang.visionScouting });
              } else if (event.type === 'scout_done') {
                const msg = event.diagramCount
                  ? fmt(lang.visionFound, { count: event.diagramCount })
                  : lang.visionNone;
                announce(msg);
                recordEvent({ type: 'tool', name: 'vision_scout', summary: msg });
              } else if (event.type === 'diagram_start') {
                const msg = fmt(lang.visionExtracting, { current: (event.index ?? 0) + 1, total: event.total ?? 1, title: event.title || '' });
                announce(msg);
              } else if (event.type === 'diagram_ready') {
                recordEvent({
                  type: 'tool',
                  name: 'vision_extract',
                  summary: `${event.title} (${event.playerCount}p / ${event.routeCount}r · ${event.sourceType})`,
                });
              } else if (event.type === 'diagram_error') {
                recordEvent({ type: 'validation_error', error: `${event.title || ''}: ${event.message || ''}` });
              } else {
                recordEvent(event);
              }
            },
          })
        : await onRequest({prompt:instruction, mode, provider:provider.value, protocol:protocol.value, baseUrl:provider.value === 'custom' ? baseUrl.value.trim() : '', model:model.value.trim(),
            apiKey:key.value.trim(), signal:control.signal, locale:getLocale(), previous,
            ...(reviewing ? {reviewPlayerIds:reviewDraft.playerIds} : {}),
            onEvent(event) { if (pending === control && !control.signal.aborted && requestScope === getContext().scope) recordEvent(event); },
            onTool(name, args) {
              if (pending !== control || control.signal.aborted || requestScope !== getContext().scope) return;
              const label = Object.hasOwn(lang.toolProgress, name) ? lang.toolProgress[name] : lang.loading;
              const subject = traceStep({name,args}, key.value.trim()).subject;
              announce(subject ? label + ' ' + subject : label);
            }});
      if (pending !== control || destroyed || (requestScope !== getContext().scope && response.scope !== getContext().scope)) {
        if (visionPages) for (const page of visionPages) { if (page?.canvas) { page.canvas.width = 0; page.canvas.height = 0; page.canvas = null; } }
        return;
      }
      if (local) recordEvent({type:'tool',name:'local_command'});
      const result = displayReply(response);
      // Choices are produced by the local resolver only. Model text cannot
      // introduce command controls or pre-authorize a later write.
      if (!local) { delete result.choices; delete result.frontPrompt; }
      if (local && decision?.validation && result.kind==='answer' && (staged?.checks || result.checks)) {
        localChecks.add(result);
        panels.reopen(staged || result);
      }
      delete result.repeatQuery;
      if (local && acceptsPlayerChoice(decision) && result.kind === 'clarify' && result.candidates?.length)
        result.repeatQuery = {instruction,ids:result.resolvedIds || []};
      if (['preview','answer'].includes(result.kind) && !visionPages) {
        let verified = false;
        for (let i=trace.length-1; i>=0 && trace[i].run === runNumber; i--) {
          const entry = trace[i];
          const trial = entry.step === 'preview_edit' || entry.step === 'preview_actions';
          if (trial && !entry.issue) verified = true;
          if (verified && entry.issue && (trial || entry.step === 'validation')) entry.recovered = true;
        }
      }
      lastError = null;
      clarification = result.kind === 'clarify' ? result.message : '';
      if (result.kind === 'clarify' && Array.isArray(result.candidates)) targetCandidates = result.candidates.slice(0,40);
      if (result.kind === 'preview') {
        if (staged && !result.stackable) discardStaged();
        stage(result, instruction);
      } else {
        if (visionPages) for (const page of visionPages) { if (page?.canvas) { page.canvas.width = 0; page.canvas.height = 0; page.canvas = null; } }
        const record = thread.add({instruction, kind:result.kind, summary:result.summary || result.message || '', message:result.message, operations:result.operations,
          ...(local && result.kind === 'answer' && result.playerIds ? {playerIds:result.playerIds,routeIds:result.routeIds} : {}),
          ...(result.transactionId ? {transactionId:result.transactionId} : {}), ...(result.kind === 'edit' ? {status:TURN_STATUS.applied} : {})});
        if (result.kind === 'edit') lastAppliedTurns = [record];
        if (result.kind === 'clarify' || result.kind === 'answer' && !result.action && (staged || result.highlights))
          rememberObservation(result,record);
      }
      reply = result; runState = result.kind === 'preview' ? 'preview' : result.kind === 'clarify' ? 'clarify' : 'complete';
      if (result.kind === 'answer' && result.highlights) onHighlight?.(result.highlights);
      if (!retry?.edited && text === draft.trim()) {
        // A successful navigation can display another play before this request
        // settles. Equal text in that play still belongs to a different draft.
        if (requestScope === scope) {
          if (promptText() === draft) {
            // The search example applies to this request. A follow-up about
            // the field must see the pending diagram again.
            if (mode === 'search' && result.kind === 'search') selectedMode = 'auto';
            reviewDraft = null; checkDraft = null; setPrompt('');
          }
        } else {
          const source = sessions.get(requestScope);
          if (source?.prompt === draft) { source.prompt = ''; source.reviewDraft = null; source.checkDraft = null; }
        }
      }
      updatePromptHint();
      announce(result.kind === 'search' ? lang.matches + ' · ' + result.items.length : result.kind === 'preview' ? lang.previewReady : lang.resultReady, false, true);
    } catch (error) {
      if (visionPages && !destroyed && requestScope === getContext().scope) {
        attachments = [...visionPages, ...attachments];
        attachmentsView();
      } else if (visionPages) {
        for (const page of visionPages) { if (page?.canvas) { page.canvas.width = 0; page.canvas.height = 0; page.canvas = null; } }
      }
      if (pending === control && !control.signal.aborted) {
        // A failed turn stays in the thread: the next message usually completes it.
        const message = readable(error?.message, lang.error).slice(0,400);
        thread.add({instruction, kind:'error', status:TURN_STATUS.failed, message});
        const excerpt = Array.from(readable(instruction).replace(/\s+/g,' '));
        lastError = {instruction,message,mode,edited:!!retry?.edited,rateLimited:error?.code === 'ai_rate_limit',
          excerpt:excerpt.length > 96 ? excerpt.slice(0,95).join('') + '…' : excerpt.join('')};
        runState = 'failed';
        announce(lastError.message, true, !sharedLesson, error?.code);
      }
    } finally {
      if (pending === control) {
        pending = null; activeInstruction = ''; updateButtons(); outputView({showReply:true});
        focusReply(requestFocus,fromChoice);
        readingDuringRequest = false;
      }
    }
  }
  function dictate() {
    if (recognition) { recognition.stop(); return; }
    if (!Speech || pending) return;
    const lang = copy(), base = prompt.value.trim(), instance = new Speech();
    recognition = instance; instance.lang = getLocale() === 'en' ? 'en-US' : 'zh-CN';
    instance.continuous = false; instance.interimResults = false;
    instance.onresult = event => {
      const transcript = Array.from(event.results, part => part[0]?.transcript || '').join(' ').trim();
      if (transcript) prompt.value = [base, transcript].filter(Boolean).join(' ').slice(0, prompt.maxLength);
      announce(transcript ? '' : lang.micError); prompt.focus();
    };
    instance.onerror = event => announce(['not-allowed','service-not-allowed'].includes(event.error) ? lang.micDenied : lang.micError, true);
    instance.onend = () => { recognition = null; if (status.textContent === lang.listening) announce(); updateButtons(); };
    try { instance.start(); announce(lang.listening); updateButtons(); }
    catch { recognition = null; announce(lang.micError, true); updateButtons(); }
  }
  function catalogItemAdded(item) {
    return typeof item.offer?.isAdded === 'function' ? item.offer.isAdded() : item.added;
  }
  async function add(index, element) {
    const item = reply?.items?.[index];
    if (staged) { announce(copy().resolveBeforeAdd,true); return; }
    if (pending || applying || continuing || !item || item.adding || catalogItemAdded(item) || getContext().readOnly) return;
    const previous = reply;
    element.disabled = true;
    // Preserve an in-flight import across unrelated editor repaints.
    item.adding = true;
    try {
      const result = item.offer ? await onAdd(item.id, item.offer) : await onAdd(item.id);
      if (result === false) throw Error(copy().addFailed);
      item.added = true;
    } catch (error) { if (previous === reply) announce(error.message || copy().addFailed, true); }
    finally { item.adding = false; if (previous === reply) outputView(); }
  }
  content.addEventListener('scroll', () => {
    if (pending) readingDuringRequest = content.scrollHeight - content.clientHeight - content.scrollTop > 36;
    if (!button('jump-reply').hidden && !output.hidden) {
      const top = output.getBoundingClientRect().top, bounds = content.getBoundingClientRect();
      if (top >= bounds.top && top < bounds.bottom) button('jump-reply').hidden = true;
    }
  });
  function playPreview(action) {
    if (!staged?.[action] || selectionChanged() || staged.isVisible?.() === false) return false;
    staged[action]();
    if (root.classList.contains('ba-docked') && (action === 'rehearse' || staged.isComparing?.())) {
      panel.classList.add('ba-collapsed');
    }
    outputView();
    if (isBoardView()) button('jump-preview')?.focus({preventScroll:true});
    return true;
  }
  root.addEventListener('click', event => {
    event.stopPropagation();
    const b = event.target.closest('button[data-ba]');
    if (!b || b.disabled) return;
    const action = b.dataset.ba;
    if (['local-suggestion','choose-target'].includes(action) && expireObservations()) {
      outputView(); announce(copy().choiceChanged,true); return;
    }
    if ((pending || applying || continuing) && ['apply','discard','rehearse','compare','revert','update-groups','update-rehearse','retry','continue','undo','import-prev','import-next','import-focus'].includes(action)) return;
    if (action === 'open') open();
    else if (action === 'play-check') {
      const instruction = copy().checkPlay;
      if (pending || applying || continuing || staged || attachments.length || sharedLesson ||
          presentation || !config.hidden || !recognizeLocal?.(instruction)?.validation) return;
      void send({instruction,mode:'edit',edited:true});
    }
    else if (action === 'jump-check' || action === 'jump-matchups') {
      if (isBoardView()) {
        panel.classList.remove('ba-collapsed');
        onHighlight?.([]);
        actionView(copy());
      }
      if (action==='jump-matchups' && panels.showSelection(checkOwner())) outputView();
      const details=q('.ba-checks');
      if (details) {
        details.open=true;
        const target=action==='jump-check' ? details.querySelector('summary') :
          [...details.querySelectorAll('select')].find(select=>select.value) || details.querySelector('select');
        if (target) reveal(target,true);
      }
    }
    else if (action === 'clear-matchups') {
      panel.classList.remove('ba-collapsed');
      onHighlight?.([]);
      matchupPicks()?.clear(); panels.reopen(checkOwner()); updateButtons(); outputView();
      reveal(q('.ba-checks select'),true);
    }
    else if (action === 'check-target') previewMatchups();
    else if (action === 'local-suggestion') {
      if (pending || applying || continuing || attachments.length || presentation || sharedLesson || getContext().readOnly) return;
      const {instruction,expected,routeChoice,resolvedIds} = reply?.choices?.[Number(b.dataset.index)] || {};
      const intent = instruction && recognizeLocal?.(instruction);
      if (expected && JSON.stringify(expected) !== JSON.stringify(intent)) { announce(copy().choiceChanged,true); return; }
      if (['align','exchange'].includes(intent?.kind)) void send({instruction,mode:'edit',edited:true,routeChoice,resolvedIds});
    }
    else if (action === 'view-board') showField(true);
    else if (action === 'return-answer') {
      panel.classList.remove('ba-collapsed');
      outputView(); reveal(output,true);
    }
    else if (action === 'jump-preview') {
      if (isBoardView()) { panel.classList.remove('ba-collapsed'); actionView(copy()); }
      reveal(q('.ba-staged-title'), true);
    }
    else if (action === 'jump-reply') reveal(lastError ? q('.ba-recovery') : output, true);
    else if (action === 'review') {
      reviewOpen = !reviewOpen;
      reviewView();
    }
    else if (action === 'review-focus' || action === 'review-ask') useReview(action,action==='review-focus' ? Number(b.dataset.index) : reviewIndex);
    else if (action === 'close' || action === 'properties') close();
    else if (action === 'float') { floatingRequested = !floatingRequested; syncPanelLayout(); }
    else if (action === 'facts') {
      b.setAttribute('aria-expanded',String(q('.ba-facts').hidden)); tasksView();
    }
    else if (action === 'suggest' || action === 'mirror') {
      if (staged || pending || applying || continuing || sharedLesson || presentation || attachments.length) return;
      const data = assistantTasks(getContext(),getLocale());
      selectedMode = 'auto'; clarification = '';
      if (action === 'mirror') void send({instruction:data.mirror, mode:'edit', edited:true});
      else compose(data.prompt,{append:true});
    }
    else if (action === 'attach') {
      if (staged || sharedLesson || getContext().readOnly) return;
      if (onOpenImport) onOpenImport(); else q('[data-ba-files]')?.click();
    }
    else if (action === 'remove-attachment') {
      const idx = Number(b.dataset.index);
      const removed = attachments[idx];
      if (removed?.canvas) { removed.canvas.width = 0; removed.canvas.height = 0; removed.canvas = null; }
      attachments = attachments.filter((_, i) => i !== idx).map((p, i) => ({ ...p, pageIndex: i }));
      attachmentsView();
      updateButtons();
    }
    else if ((action === 'import-prev' || action === 'import-next' || action === 'import-focus') && Array.isArray(staged?.importPlays) && staged.importPlays.length) {
      const count = staged.importPlays.length;
      if (action === 'import-prev') activeImportIndex = (activeImportIndex - 1 + count) % count;
      else if (action === 'import-next') activeImportIndex = (activeImportIndex + 1) % count;
      else activeImportIndex = Math.max(0, Math.min(count - 1, Number(b.dataset.index) || 0));
      staged.focusPlay?.(activeImportIndex);
      outputView();
    }
    else if (action === 'retry' && lastError) {
      if (lastError.action === 'apply') { if (staged && !sharedLesson) button('apply')?.click(); }
      else void send(lastError);
    }
    else if (action === 'choose-target') {
      const candidate = targetCandidates[Number(b.dataset.targetIndex)];
      if (candidate) {
        if (pending || applying || continuing || attachments.length) return;
        const query = reply?.repeatQuery;
        if (query && acceptsPlayerChoice(recognizeLocal?.(query.instruction))) {
          const resolvedIds = [...new Set([...query.ids,candidate.id])];
          void send({instruction:query.instruction,mode:'edit',edited:true,resolvedIds});
          return;
        }
        onSelectTarget?.(candidate.id); onHighlight?.([candidate.id]);
        thread.add({instruction:copy().selectedTarget + ' ' + candidate.label,kind:'answer',playerIds:[candidate.id],summary:copy().targetReady});
        if (!promptText().trim()) setPrompt(copy().continueSelected);
        updateButtons(); historyView(); prompt.focus();
      }
    }
    else if (action === 'repreview-turn') {
      const record = thread.records()[Number(b.dataset.turnIndex)];
      if (record?.status === TURN_STATUS.stale && !staged) void send({instruction:record.instruction, mode:'edit', edited:true});
    }
    else if (action === 'settings' || action === 'done') {
      if (action === 'done') setModelConnection(readConnection());
      showConfig(action !== 'done' && config.hidden);
      if (config.hidden) {
        const origin = settingsOrigin;
        settingsOrigin = null;
        if (!origin) prompt.focus();
        else {
          if (!origin.wasOpen) close();
          origin.onReturn(true);
        }
      }
    }
    else if (action === 'send') void send();
    else if (action === 'mic') dictate();
    else if (action === 'add') void add(Number(b.dataset.index), b);
    else if (action === 'clear-mode') { selectedMode = 'auto'; updateButtons(); }
    else if (action === 'expand') {
      const moment = panel.classList.contains('ba-review-moment');
      panel.classList.remove('ba-collapsed','ba-review-moment');
      b.textContent = copy().expand;
      if (moment) {
        const trigger = momentTrigger && momentTrigger.owner===checkOwner()
          ? q('[data-ba="check-focus"][data-index="'+momentTrigger.index+'"]')
          : q('[data-ba="review-focus"][aria-pressed=true]');
        trigger?.focus({preventScroll:true});
        momentTrigger = null;
      }
    }
    else if (action === 'handoff' || action === 'analysis') {
      if (staged) { announce(copy().resolveFirst,true); return; }
      if (!pending && !applying && !continuing && !sharedLesson) onHandoff?.(action === 'handoff' ? reply : {kind:'handoff',scope});
    }
    else if (action === 'continue' && reply?.action?.run && !continuing) {
      const previousReply = reply, instruction = thread.records().at(-1)?.instruction || '';
      continuing = previousReply; b.disabled = true; updateButtons();
      // Invoke inside the actual click so file and print dialogs retain activation.
      // A trusted conversion can navigate to a new play before returning its receipt.
      try {
        Promise.resolve(previousReply.action.run()).then(result => {
          if (continuing !== previousReply || destroyed || !result) return;
          if (reply !== previousReply && result.scope !== getContext().scope) return;
          reply = displayReply(result); lastError = null;
          if (result.kind === 'edit') {
            const record = thread.add({instruction,kind:'edit',status:TURN_STATUS.applied,summary:reply.summary || reply.message || '',...(result.transactionId ? {transactionId:result.transactionId} : {})});
            lastAppliedTurns = [record]; runState = 'applied';
          }
          outputView({showReply:true}); announce(copy().resultReady, false, true);
        }).catch(error => { if (continuing === previousReply) announce(error?.message || copy().error,true); }).finally(() => {
          if (continuing === previousReply) continuing = null;
          if (b.isConnected) b.disabled = false;
          if (!destroyed) { updateButtons(); outputView(); }
        });
      } catch (error) { continuing = null; b.disabled = false; updateButtons(); announce(error?.message || copy().error,true); }
    }
    else if (action === 'discard' && staged) {
      discardStaged(); lastError = null; runState = 'idle'; panel.classList.remove('ba-collapsed');
      updateButtons(); outputView(); announce(copy().discarded); prompt.focus({preventScroll:true});
    }
    else if (action === 'rehearse' || action === 'compare') playPreview(action);
    else if ((action === 'update-groups' || action === 'update-rehearse') && selectionChanged() && selectedGroups.size && !getContext().readOnly) {
      panel.classList.remove('ba-collapsed');
      const preview = staged, indices = [...selectedGroups].sort((a,b)=>a-b), oldRecords = stagedTurns.slice();
      let updated;
      applying = preview; runState = 'previewing'; outputView(); updateButtons();
      Promise.resolve().then(()=>preview.selectTurns(indices)).then(next => {
        if (staged !== preview) return;
        oldRecords.forEach((record,index)=>{if(!indices.includes(index))thread.settle(record,TURN_STATUS.discarded);});
        stagedTurns = indices.map(index=>oldRecords[index]);
        stage(displayReply(next)); reply = staged; runState = 'preview'; lastError = null;
        updated = staged;
        announce(copy().groupsUpdated);
      }).catch(error=>{if(staged===preview){groupError=readable(error?.message, copy().groupDependency).slice(0,500);runState='preview';announce(groupError,true);}}).finally(()=>{
        if(applying===preview)applying=null;
        if(!destroyed){
          updateButtons();
          const active = scope === getContext().scope && !panel.hidden && config.hidden && !sharedLesson && !presentation;
          if (active && action === 'update-rehearse' && updated && staged === updated && playPreview('rehearse')) return;
          outputView();
          if (active) {
            reveal(groupError ? q('.ba-group-error') : q('.ba-staged-title'));
            if (doc.activeElement === doc.body) (groupError ? button('update-groups') : button('apply'))?.focus({preventScroll:true});
          }
        }
      });
    }
    else if (action === 'revert' && staged?.revert && !pending && !selectionChanged()) {
      try { stage(displayReply(staged.revert())); lastError = null; runState = 'preview'; outputView(); announce(copy().reverted); }
      catch (error) { announce(error?.message || copy().error, true); }
    }
    else if (action === 'apply' && staged && !choosingMatchups() && !selectionChanged() && !getContext().readOnly && !sharedLesson) {
      const preview = staged;
      const savedPicks = preview.resumePicks || panels.snapshot(preview);
      const catalog = reply?.kind === 'search' ? reply : null;
      const chosenImports = Array.isArray(preview.importPlays) ? [...selectedImportPlays].sort((a, b) => a - b) : undefined;
      if (chosenImports && !chosenImports.length) { announce(copy().visionSelectAtLeastOne, true); return; }
      panel.classList.remove('ba-collapsed');
      applying = preview; lastError = null; runState = 'applying'; announce(copy().runStates.applying, false, true);
      updateButtons(); outputView();
      Promise.resolve().then(() => preview.apply(chosenImports)).then(response => {
        if (staged !== preview) return;
        const result = displayReply(response);
        lastError = null;
        panel.classList.remove('ba-collapsed');
        // A rebased proposal comes back as a fresh preview and waits for another confirmation.
        if (result.kind === 'preview') {
          stage(result);
          if (preview.resumeSelection) selectedGroups = new Set(preview.resumeSelection);
          reply = catalog || result; runState = 'preview';
          if (savedPicks && !panels.restore(result,savedPicks)) {
            announce(copy().checkPicksExpired,true);
            return;
          }
        }
        else {
          lastAppliedTurns = stagedTurns.slice();
          settleStaged(TURN_STATUS.applied, result);
          staged = null; selectedImportPlays = new Set(); activeImportIndex = 0;
          // Keep independently authorized search cards usable after the
          // pending edit settles. Only the receipt owns the undo checkpoint.
          reply = catalog ? {...result,kind:'search',items:catalog.items} : result;
          runState = 'applied';
          q('.ba-trace').open = false;
        }
        announce(result.kind === 'preview' ? copy().groupsUpdated : appliedLabel(copy()), false, result.kind !== 'preview');
      }).catch(error => { if (staged === preview) {
        lastError = {action:'apply',instruction:stagedTurns.at(-1)?.instruction || '',message:readable(error?.message, copy().error).slice(0,400)};
        runState = 'failed'; announce(lastError.message, true, !sharedLesson);
      } }).finally(() => {
        if (applying === preview) applying = null;
        if (!destroyed) {
          updateButtons(); outputView({showReply:true});
          if (!panel.hidden && doc.activeElement === doc.body) (button('jump-matchups') || button('apply') || button('undo') || prompt).focus({preventScroll:true});
        }
      });
    }
    else if (action === 'undo' && reply?.undo) {
      const applied = reply.undo();
      if (applied !== false) {
        if (reply?.transactionId) notifyTransaction({id:reply.transactionId,status:TURN_STATUS.undone});
        else lastAppliedTurns.forEach(turn => thread.settle(turn,TURN_STATUS.undone));
        reply = null; runState = 'undone';
      }
      updateButtons(); outputView(); announce(applied === false ? copy().undoExpired : copy().undone);
      if (applied !== false) prompt.focus({preventScroll:true});
    } else if (['edit','search','route-edit'].includes(action)) {
      const lang = copy(), options = examples();
      const samples = {edit:options.edit || lang.editExample, search:lang.searchExample, 'route-edit':options.route || lang.routeEditExample};
      if (action === 'edit' && options.chooser && !attachments.length && !presentation &&
          !pending && !applying && !continuing && recognizeLocal?.(options.chooser)?.kind === 'chooseDefense') {
        const draft = promptText().trim();
        const explicit = recognizeLocal(draft)?.kind === 'align';
        const completed = options.chooser+' '+draft;
        const plain = !explicit && draft && recognizeLocal(completed)?.kind === 'align';
        const example = selectedMode !== 'auto' && Object.values(samples).includes(draft);
        selectedMode = 'auto';
        if (example && !explicit) setPrompt('');
        if (explicit || plain) {
          // The coach has already named a front. Use it unchanged instead of
          // appending a conflicting sample. Preserve the text on any failure.
          if (plain) setPrompt(completed);
          void send();
        } else void send({instruction:options.chooser,mode:'edit',edited:true});
        return;
      }
      const example = samples[action], replace = Object.values(samples).includes(promptText());
      if (compose(example,{append:!replace})) {
        selectedMode = action === 'route-edit' ? 'edit' : action;
        clarification = ''; updateButtons();
        prompt.setSelectionRange(prompt.value.length - example.length,prompt.value.length);
      }
    }
  });
  root.addEventListener('change',event=>{
    const fileInput = event.target.closest('[data-ba-files]');
    if (fileInput) {
      const picked = [...(fileInput.files || [])];
      fileInput.value = '';
      if (picked.length) void attachFiles(picked);
      return;
    }
    const importCheck = event.target.closest('[data-ba-import-play]');
    if (importCheck && Array.isArray(staged?.importPlays) && !pending && !applying) {
      const index = Number(importCheck.dataset.baImportPlay);
      if (importCheck.checked) selectedImportPlays.add(index); else selectedImportPlays.delete(index);
      const lang = copy();
      actionView(lang);
      const legend = q('.ba-import-list legend');
      if (legend) legend.textContent = fmt(lang.visionApplySelected, { count: selectedImportPlays.size });
      const error = q('.ba-import-list .ba-group-error');
      if (error) { error.textContent = !selectedImportPlays.size ? lang.visionSelectAtLeastOne : ''; error.hidden = !error.textContent; }
      return;
    }
    const input = event.target.closest('[data-ba-group]');
    if (!input || !staged?.selectTurns || pending || applying || continuing) return;
    const index = Number(input.dataset.baGroup);
    if (input.checked) selectedGroups.add(index); else selectedGroups.delete(index);
    groupError = '';
    outputView();
  });
  panel.addEventListener('paste', event => {
    if (!onVisionImport || sharedLesson || pending || applying || getContext().readOnly) return;
    const items = [...(event.clipboardData?.items || [])];
    const imageFiles = items
      .filter(item => item.kind === 'file' && /^image\//i.test(item.type || ''))
      .map(item => item.getAsFile?.())
      .filter(Boolean);
    if (!imageFiles.length) return;
    if (!event.clipboardData?.getData?.('text/plain')) event.preventDefault();
    void attachFiles(imageFiles);
  });
  let dropDepth = 0;
  panel.addEventListener('dragenter', event => {
    if (!onVisionImport || sharedLesson || pending || applying || getContext().readOnly) return;
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    dropDepth++;
    panel.classList.add('ba-drop-active');
  });
  panel.addEventListener('dragover', event => {
    if (!onVisionImport || sharedLesson || pending || applying || getContext().readOnly) return;
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  panel.addEventListener('dragleave', event => {
    if (!panel.classList.contains('ba-drop-active')) return;
    dropDepth = Math.max(0, dropDepth - 1);
    if (dropDepth === 0) panel.classList.remove('ba-drop-active');
  });
  panel.addEventListener('drop', event => {
    if (!panel.classList.contains('ba-drop-active') && !event.dataTransfer?.files?.length) return;
    dropDepth = 0;
    panel.classList.remove('ba-drop-active');
    if (!onVisionImport || sharedLesson || pending || applying || getContext().readOnly) return;
    const dropped = [...(event.dataTransfer?.files || [])];
    if (!dropped.length) return;
    event.preventDefault();
    void attachFiles(dropped);
  });
  function editDraft() {
    if (lastError) lastError.edited = true;
    coveredDraft = ''; updateButtons();
  }
  for (const input of [ordinaryPrompt, coveredPrompt]) {
    input.addEventListener('input', editDraft);
    input.addEventListener('compositionstart', () => { composing = true; updateButtons(); });
    const finish = () => { if (composing) { composing = false; updateButtons(); } };
    input.addEventListener('compositionend', finish);
    input.addEventListener('blur', finish);
  }
  provider.addEventListener('change', () => { key.value = ''; baseUrl.value = ''; model.value = MODEL_PROVIDER_PRESETS[provider.value].defaultModel; syncModelOptions(true); updateReadyBanner(); key.focus(); });
  for (const field of [model, key]) field.addEventListener('input', updateReadyBanner);
  root.addEventListener('keydown', event => {
    if (!presentation || event.key !== 'Tab') event.stopPropagation();
    if (event.isComposing || event.keyCode === 229 || (composing && event.target === prompt)) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    if (event.target === prompt && event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); if (!pending) void send(); }
  });
  for (const name of ['pointerdown','pointermove','pointerup','pointercancel','dblclick','wheel','contextmenu']) {
    root.addEventListener(name, event => event.stopPropagation());
  }
  const grip = q('[data-ba-drag]');
  let drag;
  grip.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.isPrimary === false || !root.classList.contains('ba-floating') || root.classList.contains('ba-docked')) return;
    const bounds = panel.getBoundingClientRect();
    drag = {x:event.clientX - bounds.left, y:event.clientY - bounds.top};
    grip.setPointerCapture?.(event.pointerId);
  });
  grip.addEventListener('pointermove', event => {
    if (!drag) return;
    const bounds = root.getBoundingClientRect();
    positionPanel(event.clientX - bounds.left - drag.x, event.clientY - bounds.top - drag.y);
    position = {x:parseFloat(panel.style.left), y:parseFloat(panel.style.top)};
  });
  grip.addEventListener('lostpointercapture', () => { drag = null; });
  grip.addEventListener('pointerup', () => { drag = null; });
  grip.addEventListener('dblclick', () => { if (!presentation) { position = null; floatingRequested = false; syncPanelLayout(); } });
  function positionPanel(x, y) {
    const clamp = (value, max) => Math.max(4, Math.min(value, max - 4));
    // Unchanged values are not rewritten, so a size observer cannot re-trigger itself.
    const next = {left:clamp(x, root.clientWidth - panel.offsetWidth) + 'px', top:clamp(y, root.clientHeight - panel.offsetHeight) + 'px', right:'auto'};
    for (const [name, value] of Object.entries(next)) if (panel.style[name] !== value) panel.style[name] = value;
  }
  // A dragged panel must remain reachable when results arrive or the board shrinks.
  const resize = win.ResizeObserver && new win.ResizeObserver(() => {
    if (!panel.hidden && panel.style.left && !root.classList.contains('ba-docked')) positionPanel(parseFloat(panel.style.left), parseFloat(panel.style.top));
  });
  resize?.observe(root); resize?.observe(panel);
  win.addEventListener('resize', syncPanelLayout);
  function destroy() { destroyed = true; clearAttachments(); unsubscribeConnection(); resize?.disconnect(); win.removeEventListener('resize', syncPanelLayout); close({clear:true}); root.remove(); }
  mount(host);
  function refreshPreview() { if (staged) outputView(); }
  // Keep a group together across play changes, including later turns that
  // refer to new objects in earlier ones. No old apply callback is retained.
  function suspendPreview() {
    const handle = staged;
    if (!handle.suspend) { discardStaged(true,TURN_STATUS.stale); return; }
    const ticket = handle.suspend();
    const selection = handle.resumeSelection || [...selectedGroups];
    const picks = handle.resumePicks || panels.snapshot(handle);
    suspended.set(scope,{ticket,turns:handle.turns,changes:handle.changes,records:stagedTurns,selection,picks});
    staged = null; stagedTurns = [];
    if (reply === handle) reply = null;
    handle.discard?.();
    expireObservations();
  }
  function restoreSuspended() {
    if (staged || applying || !suspended.has(scope) || scope!==getContext().scope) return;
    const {ticket,turns,changes,records,selection,picks} = suspended.get(scope);
    suspended.delete(scope);
    const controller = new AbortController();
    stagedTurns = records;
    selectedGroups = new Set(turns.map((_,i)=>i)); groupError = '';
    staged = {kind:'preview',turns,changes,resumeTicket:ticket,resumeSelection:selection,resumePicks:picks,
      isVisible:()=>false, suspend:()=>ticket, discard:()=>controller.abort(),
      apply:()=>onRequest({resumeTicket:ticket,locale:getLocale(),signal:controller.signal})};
    if (!reply || reply.kind !== 'search') reply = staged;
    runState = 'preview';
  }
  function saveSession() {
    if (scope == null) return;
    sessions.set(scope,{thread,reply:reply?.kind === 'preview' ? null : reply,trace,runNumber,clarification,selectedMode,prompt:promptText(),reviewDraft,checkDraft,lastError,lastAppliedTurns,targetCandidates});
  }
  function switchScope(next, {adopting = false} = {}) {
    if (scope === next) return;
    panel.classList.remove('ba-collapsed');
    const movingTransaction = adopting && applying && applying === staged;
    // Trusted host navigation may be the result of this very request. Keep its
    // signal alive so the acknowledged navigation result can settle in the new scope.
    // The host has already navigated. Rendering the old thread against that
    // new board would expire this play's unsubmitted answers and selections.
    if (!adopting) { continuing = null; cancel({render:false}); clearAttachments(); }
    if (staged && !movingTransaction) suspendPreview();
    saveSession();
    const saved = sessions.get(next);
    reviewOpen = false; reviewDraft = saved?.reviewDraft; checkDraft = saved?.checkDraft;
    scope = next; thread = saved?.thread || createConversation();
    reply = saved?.reply || null; trace = saved?.trace || []; runNumber = saved?.runNumber || 0;
    clarification = saved?.clarification || ''; selectedMode = saved?.selectedMode || 'auto';
    setPrompt(saved?.prompt || ''); lastError = saved?.lastError || null; lastAppliedTurns = saved?.lastAppliedTurns || []; targetCandidates = saved?.targetCandidates || [];
    runState = staged && movingTransaction ? 'applying' : lastError ? 'failed' : 'idle';
    q('.ba-trace').open = false;
    q('.ba-history').open = false; button('jump-reply').hidden = true;
  }
  function adoptScope(next) { switchScope(next,{adopting:true}); }
  function notifyTransaction({id,status} = {}) {
    let changed = thread.settleTransaction(id,status);
    for (const session of sessions.values()) {
      changed = session.thread.settleTransaction(id,status) || changed;
      if (session.reply?.transactionId === id && status === TURN_STATUS.undone) session.reply = null;
    }
    if (changed) { if (reply?.transactionId === id && status === TURN_STATUS.undone) reply = null; outputView(); }
    return changed;
  }
  function compose(instruction, {send:submit = false, append = false} = {}) {
    if (destroyed || pending || applying || continuing) return false;
    open();
    const text = String(instruction || ''), draft = append ? promptText().trimEnd() : '';
    const next = !draft || draft === text ? text : draft.endsWith('\n' + text) ? draft : draft + '\n' + text;
    if (next.length > prompt.maxLength) { announce(copy().draftFull,true); prompt.focus(); return false; }
    setPrompt(next); updateButtons(); prompt.focus();
    if (submit) void send();
    return true;
  }
  // Expose only flags. A closed panel and drafts on other plays still belong
  // to this page, and the active session's cached prompt may be out of date.
  function hasOtherDraft() {
    return [...sessions].some(([id,session]) => id !== scope &&
      (session.prompt?.trim() || panels.selections(session.reply)?.size || suspended.get(id)?.picks));
  }
  function hasDraft() { return !!(attachments.length || promptText().trim() || choosingMatchups()); }
  function notifyDraft(lang) {
    if (!onDraftChange) return;
    const count = stagedTurns.length;
    const label = [
      staged && (count > 1 ? fmt(lang.unappliedTurns,{count}) : lang.unapplied),
      pending || recognition || attachingFiles ? lang.inProgress : choosingMatchups() ? lang.checkUnsent : hasDraft() && lang.unsent,
      (suspended.size || hasOtherDraft()) && lang.otherDrafts,
    ].filter(Boolean).join(' · ');
    if (draftLabel === label) return;
    draftLabel = label;
    onDraftChange(label);
  }
  function getReloadState() {
    return {
      applying: !!(applying || continuing),
      pending: !!(pending || recognition || attachingFiles),
      preview: !!staged || !!suspended.size, activePreview: !!staged,
      draft: hasDraft() || hasOtherDraft(),
      credential: !!key.value.trim(),
    };
  }
  return {mount, presentIn, setSharedLesson, refresh, refreshLayout:syncPanelLayout, refreshPreview, open, openReview, openSettings, close, destroy, adoptScope, notifyTransaction, compose, getReloadState, isServerConfigured: () => serverReady()};
}
