import { createRequestedFilmExecutor, withFilmConfirmation } from './assistant-film-intent.js';
import { runBoardAssistant, BOARD_AGENT_LIMITS } from './assistant-harness.js';
import { providerFailureMessage, providerMessages, workspaceLimitError } from './locales/assistant-provider.js';
import { validatePlay, COLORS, clone, decodeWorkspace, defaultBallHolder, encodeWorkspace } from './model.js';
import { submitResultTool } from './assistant-schema.js';
import { buildModelRequest, parseModelResponse, resolveModelEndpoint } from './model-protocol.js';
import { conversationRecords } from './assistant-session.js';
import { getPlayLeague, isFlag5Play } from './game-formats.js';

export const DEFAULT_BOARD_MODEL = 'gpt-6.1-terra';
const words = locale => providerMessages[locale === 'en' ? 'en' : 'zh-CN'];
const text = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const validPoint = point => point && [point.x, point.y].every(n => Number.isFinite(n) && n >= 0 && n <= 100);

export function boardAssistantInput({ instruction, board, locale, mode, previous, editor, designDraft }) {
  if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 2000)
    throw new Error(words(locale).instruction);
  const source = board?.play || board || {};
  const rawPlayers = Array.isArray(source.players) ? source.players : [];
  const players = rawPlayers.map(p => ({...p, name:p.name || '', color:p.color || COLORS[p.side] || COLORS.offense, shape:p.shape || (p.side === 'defense' ? 'square' : 'circle')}));
  const routes = (source.routes || []).map(r => ({...r, color:r.color || players.find(p => p.id === r.playerId)?.color || COLORS.route,
    delay:r.delay ?? 0, duration:r.duration ?? 4, endCap:r.endCap || (r.kind === 'block' ? 'bar' : 'arrow')}));
  const play = validatePlay({...source, id:source.id || board?.playId || 'assistant-play', title:source.title || 'Current play', book:source.book || 'offense',
    formation:source.formation || 'Custom', category:source.category || 'Custom', personnel:source.personnel || 'Custom', notes:source.notes || '', createdAt:source.createdAt || '',
    players, routes, zones:source.zones || [], annotations:source.annotations || [],
    ball:source.ball || {holderId:defaultBallHolder(players),receiverId:'',passAt:2,arriveAt:3}});
  const flag5 = isFlag5Play(play);
  const compactPlayers = play.players.map(p => {
    const original = (board?.players || rawPlayers).find(item => item.id === p.id) || p;
    return {...p, name:text(original.name || p.name,100), position:text(original.position || p.label,40), ...(original.number != null ? {number:text(String(original.number),12)} : {}), ...(flag5 ? { gameFormat: 'flag5' } : {})};
  });
  const selected = board?.selectedPlayerId;
  const selectedIds = [...new Set(Array.isArray(board?.selectedPlayerIds) ? board.selectedPlayerIds : selected ? [selected] : [])].filter(id => play.players.some(player=>player.id===id));
  let editorContext;
  if (editor && designDraft !== true) {
    const data=editor.data ? decodeWorkspace(encodeWorkspace(editor.data)) : undefined;
    if (data) {
      const index=data.plays.findIndex(item => item.id === play.id);
      if (index < 0) throw new Error(words(locale).invalid);
      data.plays[index]=clone(play);
    }
    const view=editor.view && typeof editor.view === 'object' && !Array.isArray(editor.view) ? clone(editor.view) : {};
    if (JSON.stringify(view).length > 12000) throw new Error(words(locale).invalid);
    editorContext={data,selectedId:play.id,view,readOnly:editor.readOnly === true};
  }
  return {instruction:instruction.trim(),locale:locale === 'en' ? 'en' : 'zh-CN',mode:['edit','search'].includes(mode) ? mode : 'auto',
    ...(designDraft === true ? {designDraft:true} : editorContext ? {editor:editorContext} : {}),
    previous:conversationRecords(previous),
    board:{...play, playId:play.id, source:board?.source === 'staged' ? 'staged' : 'committed', players:compactPlayers, play, playersPerSide:getPlayLeague(play), gameFormat:flag5 ? 'flag5' : 'unspecified',
      geometry:{losY:67,xUnitsPerYard:1.875,yUnitsPerYard:2,offenseDirection:'decreasing_y', ...(flag5 ? { scale:'diagram_grid', regulationFieldVerified:false } : {})},
      ...(play.players.some(p => p.id === selected) ? {selectedPlayerId:selected} : {}), ...(selectedIds.length ? {selectedPlayerIds:selectedIds} : {})}};
}

function transport(config, locale, fetchImpl, readResponse, signal, onRequest) {
  const lang = words(locale);
  const max = BOARD_AGENT_LIMITS.replyTokens;
  return async (messages, definitions, allowTools, {forceSubmit = false} = {}) => {
    const makeRequest = (history, tools, toolChoice) => buildModelRequest(config,history,{tools,toolChoice,maxTokens:max,browser:config.browser === true});
    const payload = makeRequest(messages,definitions,forceSubmit ? {type:'function',function:{name:'submit_result'}} : 'auto');
    const send = async ({headers,body}) => {
      if (signal?.aborted) throw signal.reason || new DOMException('The assistant request was cancelled.', 'AbortError');
      const request = new AbortController();
      const abort = () => request.abort(signal.reason);
      signal?.addEventListener('abort', abort, {once:true});
      let timedOut = false, reading = false, rejectAbort;
      const aborted = new Promise((_,reject) => { rejectAbort = reject; });
      const stopped = () => rejectAbort(request.signal.reason);
      request.signal.addEventListener('abort', stopped, {once:true});
      const timer = setTimeout(() => { timedOut = true; request.abort(); },90000);
      try {
        const operation = async () => {
          onRequest?.();
          const response = await fetchImpl(config.endpoint, {method:'POST',headers,credentials:'omit',redirect:'error',body:JSON.stringify(body),signal:request.signal});
          reading = true;
          let data;
          try { data = await readResponse(response); }
          catch (error) {
            if (response.ok || request.signal.aborted) throw error;
            data = {};
          }
          return {response,data};
        };
        // Race the body reader too: provider headers alone are not a completed
        // response, and custom readers need not implement AbortSignal support.
        return await Promise.race([operation(),aborted]);
      } catch (error) {
        if (signal?.aborted) throw signal.reason || new DOMException('The assistant request was cancelled.', 'AbortError');
        if (timedOut || error?.name === 'TimeoutError') throw new Error(lang.timeout);
        throw new Error(reading ? lang.invalidResponse : lang.network);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        request.signal.removeEventListener('abort', stopped);
      }
    };
    let {response,data} = await send(payload);
    let textFallback = false;
    if (!response.ok) {
      const detail = String(data?.error?.message || data?.message || '');
      const unsupportedChoice = forceSubmit && [400,422].includes(response.status) &&
        /tool[_ -]?choice|forced? tool|function selection/i.test(detail) && /not supported|unsupported|does not support|not allowed/i.test(detail);
      if (!unsupportedChoice) throw new Error(providerFailureMessage(locale, response.status, data));
      textFallback = true;
      const submit = definitions.find(tool=>tool.function?.name==='submit_result') || submitResultTool;
      const fallbackMessages = [...messages,{role:'user',content:'This provider cannot force a tool. Return only the inner result object as JSON according to this generated contract: '+JSON.stringify(submit.function.parameters.properties.result)}];
      const fallback = makeRequest(fallbackMessages,config.protocol === 'anthropic' ? definitions : [],'auto');
      delete fallback.body.tool_choice;
      ({response,data} = await send(fallback));
      if (!response.ok) throw new Error(providerFailureMessage(locale, response.status, data));
    }
    try { return {...parseModelResponse(config,data),textFallback}; }
    catch (error) {
      if (error?.code === 'MODEL_TRUNCATED') throw new Error(lang.truncated);
      if (error?.code === 'MODEL_REFUSAL') throw new Error(lang.refused);
      throw new Error(lang.invalidResponse);
    }
  };
}

export async function invokeBoardModel(config, input, { signal, fetchImpl = fetch, readResponse = r => r.json(), runtime, searchCatalog, film, relay, onTool, onEvent, reauthorize } = {}) {
  let providerCalls = 0;
  const send = transport(config, input.locale, fetchImpl, readResponse, signal, () => {
    providerCalls++;
    if (relay) relay.countProviderRequest();
  });
  const result = await runBoardAssistant({ input, runtime, searchCatalog, film, signal, onTool, onEvent,
    async callModel(messages, tools, allowTools, options) {
      const requestTurn = async () => {
        if (reauthorize) await reauthorize();
        return send(messages, tools, allowTools, options);
      };
      return relay ? relay.modelTurn(requestTurn) : requestTurn();
    } });
  return {...result,providerCalls:relay ? relay.providerCalls() : providerCalls};
}

async function cloudBoardTurn(path, body, {request, fetchImpl, signal, onTool, onEvent, locale}) {
  if (!onTool && !onEvent) return request(path, {method:'POST', body, signal});
  const response = await (fetchImpl || fetch)(path, {method:'POST', credentials:'same-origin', cache:'no-store',
    headers:{'Content-Type':'application/json'}, body:JSON.stringify({...body, stream:true}), signal});
  if (!response.ok) {
    let payload; try { payload = await response.json(); } catch { payload = {}; }
    throw workspaceLimitError(locale, response.status, payload)
      || Object.assign(new Error(payload?.error || words(locale).failed), {status:response.status});
  }
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let pending = '', result;
  while (true) {
    const {value, done} = await reader.read();
    pending += decoder.decode(value || new Uint8Array(), {stream:!done});
    const lines = pending.split('\n'); pending = lines.pop();
    for (const line of lines) {
      if (!line) continue;
      const event = JSON.parse(line);
      if (event.type === 'tool') onTool?.(event.name,event.args);
      if (event.type === 'trace') onEvent?.(event.event);
      if (event.type === 'result') result = event.result;
      if (event.type === 'error') throw Object.assign(new Error(event.error), {status:event.status});
    }
    if (done) break;
  }
  if (!result) throw new Error(words(locale).invalid);
  return result;
}

export async function requestBoardAssistant({ instruction, board, locale, mode, previous, editor, film, model, signal, workspace, request, fetchImpl, runtime, loadCatalog, onTool, onEvent, designDraft }) {
  const input = boardAssistantInput({ instruction, board, locale, mode, previous, editor, designDraft });
  const provider = model?.provider || 'openai';
  const modelId = model?.model?.trim() || (provider === 'openai' ? DEFAULT_BOARD_MODEL : '');
  const apiKey = model?.apiKey?.trim();
  if (!modelId || modelId.length > 160 || !apiKey || apiKey.length > 512 || /[^\x21-\x7e]/.test(apiKey)) throw new Error(words(locale).settings);
  const config = { ...model, provider, model: modelId, apiKey };
  if (workspace) {
    // The Worker supplies authoritative workspace data; transmit only local view state.
    const payloadInput={...input,...(input.editor ? {editor:{view:input.editor.view}} : {})};
    const path = '/api/workspaces/' + encodeURIComponent(workspace.id) + (input.designDraft ? '/play-design' : '/board-assistant');
    const base = {...payloadInput, model:config, revision:workspace.revision};
    const executeFilm = film && !input.designDraft && createRequestedFilmExecutor(input,film);
    let filmRelay = executeFilm ? { enabled:true } : null;
    while (true) {
      signal?.throwIfAborted();
      const reply = await cloudBoardTurn(path, filmRelay ? {...base, filmRelay} : base, {request, fetchImpl, signal, onTool, onEvent, locale});
      if (reply?.kind !== 'film_host_call') return withFilmConfirmation(input,film,reply,signal);
      signal?.throwIfAborted();
      if (!executeFilm || !reply.continuation || !['read_film','control_film'].includes(reply.call?.name)) throw Error(words(locale).invalid);
      let receipt;
      try {
        if (reply.call.name === 'control_film') receipt = await executeFilm(reply.call.command);
        else receipt = await film.read();
      } catch (error) {
        signal?.throwIfAborted();
        receipt = {error:error?.message || words(locale).invalid, ...(error?.code ? {code:error.code} : {}), ...(error?.details ? {details:error.details} : {})};
        if (error?.code === 'FILM_CONFIRM_REQUIRED') return withFilmConfirmation(input,film,{kind:'error',status:'failed',code:error.code,message:receipt.error,receipt},signal);
      }
      filmRelay = {continuation:reply.continuation, receipt};
    }
  }
  let resolved;
  try { resolved=resolveModelEndpoint(config); }
  catch (error) { throw new Error(words(locale).settings + (error?.message ? ' ' + error.message : '')); }
  const searchCatalog = async(args, options) => {
    const { searchMaddenCatalog, loadAssistantCatalog } = await import('./assistant-search.js');
    return searchMaddenCatalog(await (loadCatalog || loadAssistantCatalog)(), args, options);
  };
  if (input.editor) input.editor.loadCatalog = loadCatalog || (await import('./assistant-search.js')).loadAssistantCatalog;
  const result = await invokeBoardModel({ ...resolved, browser:true }, input, {
    runtime: runtime || await import('./vendor/assistant-langgraph.js'), signal, fetchImpl, searchCatalog, film, onTool, onEvent,
  });
  return withFilmConfirmation(input,film,result,signal);
}
