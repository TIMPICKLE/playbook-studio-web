import test from 'node:test';
import assert from 'node:assert/strict';
import { boardAssistantInput, requestBoardAssistant } from '../web/assistant-provider.js';
import { runBoardAssistant } from '../web/assistant-harness.js';
import * as runtime from '@langchain/langgraph';
import { handleApi } from '../server/api.mjs';
import { database } from './helpers/db.mjs';

const board = { playId: 'p1', players: [
  { id: 'c', label: 'C', name: 'Coach Example', side: 'offense', x: 50, y: 50 },
  { id: 'd', label: 'DT', side: 'defense', x: 50, y: 45 },
  { id: 'l', label: 'LB', name: 'Avery', side: 'defense', x: 48, y: 25 },
] };
const model = { provider: 'openai', apiKey: 'unit-test-key' };
const edit = { kind: 'edit', operations: [{ kind: 'block', playerId: 'c', targetIds: ['d', 'l'] }] };
const invoke = (name, args, id = name) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const resolve = (args, id) => invoke('resolve_player', args, id);
const calls = (...tool_calls) => ({ role: 'assistant', content: null, tool_calls });
const final = result => calls(invoke('submit_result', { result }));
const response = m => Response.json({ choices: [{ message: m }] });
const messageAfter = (messages, callId) => JSON.parse(messages.find(m => m.tool_call_id === callId).content);

function editModel(messages) {
  const results = messages.filter(m => m.role === 'tool');
  if (!results.length) return calls(resolve({ role: 'C' }, 'center'), resolve({ name: 'Avery', role: 'LB' }, 'backer'));
  if (results.length === 2) {
    const center = messageAfter(messages, 'center').candidates[0];
    return calls(resolve({ role: 'DT', relation: 'in_front', relativeToId: center.id }, 'tackle'));
  }
  if (results.length === 3) return calls(invoke('preview_edit', { operations: edit.operations }, 'preview'));
  assert.ok(messageAfter(messages, 'preview').effects.length);
  return final(edit);
}

test('static browser LangGraph resolves a relative and named opponent through native multi-turn tools', async () => {
  let count = 0;
  const result = await requestBoardAssistant({ instruction: 'C blocks DT then Avery', board, model,
    fetchImpl: async(url, opts) => {
      count++;
      assert.equal(url, 'https://api.openai.com/v1/chat/completions');
      assert.equal(opts.redirect,'error','direct browser requests still reject redirects');
      assert.equal(opts.headers.Authorization, 'Bearer unit-test-key');
      assert.doesNotMatch(opts.body, /unit-test-key/);
      const payload = JSON.parse(opts.body);
      assert.equal(payload.model, 'gpt-6.1-terra');
      assert.equal(payload.reasoning_effort, 'none');
      assert.ok(payload.tools.some(t => t.function.name === 'resolve_player'));
      return response(editModel(payload.messages));
    } });
  assert.deepEqual(result.operations, edit.operations);
  assert.deepEqual(result.toolsUsed, ['resolve_player', 'resolve_player', 'resolve_player', 'preview_edit', 'submit_result']);
  assert.equal(count, 4);
});

test('the Terra compatibility setting is specific to the OpenAI model and endpoint', async () => {
  for (const [provider, modelId] of [['openai', 'another-model'], ['openrouter', 'gpt-6.1-terra']]) {
    await requestBoardAssistant({ instruction: 'Clarify', board, model: { ...model, provider, model: modelId },
      fetchImpl: async (_url, { body }) => {
        assert.equal('reasoning_effort' in JSON.parse(body), false);
        return response(final({ kind: 'clarify', message: 'Which player?' }));
      } });
  }
});

test('provider errors show the right next step in each locale without exposing a response or adding calls', async () => {
  for (const [status, zh, en, code] of [
    [400, /请求格式|协议/, /request format|protocol/i],
    [401, /API Key/, /API key/i],
    [402, /余额|额度/, /balance|credit/i],
    [403, /权限/, /permission|access/i],
    [404, /模型.*地址/, /model.*endpoint/i],
    [408, /超时/, /timed out/i],
    [413, /过大|过长/, /too large|too long/i],
    [422, /请求格式|协议/, /request format|protocol/i],
    [429, /频繁|限流/, /rate limit|too many/i],
    [429, /额度|余额/, /quota|credit/i, 'insufficient_quota'],
    [500, /稍后重试/, /try again later/i],
    [503, /稍后重试/, /try again later/i],
    [504, /超时/, /timed out/i],
  ]) {
    for (const [locale, pattern] of [['zh-CN',zh],['en',en]]) {
      let calls = 0;
      const run = requestBoardAssistant({instruction:'Read X',board,model,locale,runtime,fetchImpl:async()=>{
        calls++;
        return Response.json({error:{code,message:'upstream-detail ' + model.apiKey}}, {status});
      }});
      await assert.rejects(run, error => {
        assert.match(error.message,pattern);
        assert.ok(error.message.includes('(HTTP ' + status + ')'));
        assert.doesNotMatch(error.message,/upstream-detail|unit-test-key|insufficient_quota/);
        if (status !== 401) assert.doesNotMatch(error.message,/API key/i);
        return true;
      });
      assert.equal(calls,1);
    }
  }
});

test('timeouts, non-JSON provider errors and incomplete output have safe recovery guidance', async () => {
  for (const [fetchImpl,pattern] of [
    [async()=>{throw new DOMException('upstream-detail', 'TimeoutError');}, /超时/],
    [async()=>new Response('<html>upstream-detail</html>',{status:503}), /稍后重试.*HTTP 503/],
    [async()=>Response.json({choices:[{finish_reason:'length',message:{content:'upstream-detail'}}]}), /分步|分次|拆分/],
    [async()=>Response.json({choices:[{finish_reason:'content_filter',message:{refusal:'upstream-detail'}}]}), /换个说法|换一种|重新描述/],
    [async()=>new Response('upstream-detail'), /格式|解析/],
  ]) {
    await assert.rejects(requestBoardAssistant({instruction:'Read X',board,model,locale:'zh-CN',runtime,fetchImpl}), error => {
      assert.match(error.message,pattern);
      assert.doesNotMatch(error.message,/upstream-detail|unit-test-key/);
      return true;
    });
  }
});

test('a provider failure on the forced-tool fallback is reported once with the final status', async () => {
  let reads = 0, forced = 0, fallbacks = 0;
  await assert.rejects(requestBoardAssistant({instruction:'Read X',board,model,locale:'en',runtime,fetchImpl:async(_url,options)=>{
    const body = JSON.parse(options.body);
    if (body.tool_choice === 'auto') return response(calls(invoke('read_board',{},'read-'+(++reads))));
    if (body.tool_choice) {
      forced++;
      return Response.json({error:{message:'tool_choice is not supported'}},{status:422});
    }
    fallbacks++;
    return Response.json({error:{message:'upstream-detail ' + model.apiKey}},{status:503});
  }}), error=>{
    assert.match(error.message,/try again later.*HTTP 503/i);
    assert.doesNotMatch(error.message,/upstream-detail|unit-test-key|tool_choice/);
    return true;
  });
  assert.equal(forced,1);
  assert.equal(fallbacks,1);
});

test('a limited workspace reports the remaining window without contacting the provider again', async t => {
  const db = database(t), owner = {userId:'coach',email:'coach@example.com'};
  const send = (path,body) => handleApi(new Request('https://test.local' + path,{
    method:'POST',headers:{origin:'https://test.local','content-type':'application/json'},body:JSON.stringify(body),
  }), {DB:db},owner);
  const book = await (await send('/api/workspaces',{title:'Board'})).json();
  const fetch = t.mock.method(globalThis,'fetch',async()=>Response.json({},{status:503}));
  const input={board,instruction:'Read X',model:{...model,model:'test'},workspace:book,locale:'en',onEvent(){}};
  const path='/api/workspaces/'+book.id+'/board-assistant';
  await send(path,{...input,revision:book.revision});
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  db.sql.prepare('UPDATE auth_throttles SET attempts=12, started_at=?').run(now-41000);
  const fetchImpl=async(url,{body})=>{
    const response=await send(url,JSON.parse(body));
    assert.equal(response.status,429);
    assert.equal(response.headers.get('Retry-After'),'19');
    return response;
  };
  await assert.rejects(requestBoardAssistant({...input,fetchImpl}),err=>{
    assert.equal(err.code,'ai_rate_limit');
    assert.match(err.message,/19 seconds/);
    return true;
  });
  assert.equal(fetch.mock.callCount(),1);
  db.sql.prepare('UPDATE auth_throttles SET started_at=?').run(now-61000);
  assert.equal((await send(path,{...input,revision:book.revision})).status,502);
  assert.equal(fetch.mock.callCount(),2,'the next window accepts a new request');
});

test('Worker JSON and stream preserve the local provider hint and keep their own error envelopes', async t => {
  const db = database(t), owner = {userId:'coach',email:'coach@example.com'};
  const post = (path,body) => handleApi(new Request('https://test.local/api' + path,{
    method:'POST',headers:{origin:'https://test.local','content-type':'application/json'},body:JSON.stringify(body),
  }), {DB:db},owner);
  const book = await (await post('/workspaces',{title:'Board'})).json();
  const path = '/workspaces/' + book.id + '/board-assistant';
  const body = {board,instruction:'Read X',model:{...model,model:'test'},revision:book.revision,locale:'zh-CN'};
  const fetch = t.mock.method(globalThis,'fetch',async()=>Response.json({error:{message:'upstream-detail ' + model.apiKey}},{status:429}));
  const response = await post(path,body);
  assert.equal(response.status,502);
  const {error} = await response.json();
  assert.match(error,/频繁.*HTTP 429/);
  assert.doesNotMatch(error,/upstream-detail|unit-test-key|API key/i);
  const stream = await post(path,{...body,stream:true});
  assert.equal(stream.status,200);
  const event = JSON.parse((await stream.text()).trim().split('\n').at(-1));
  assert.deepEqual(event,{type:'error',status:502,error});
  assert.equal(fetch.mock.callCount(),2);
  for (const {arguments:[,options]} of fetch.mock.calls) {
    assert.equal(options.redirect,'manual','workerd does not implement redirect: error');
    assert.equal(options.credentials,'omit');
  }
  const redirected = new Response('not a provider payload',{status:307,headers:{location:'https://redirect.invalid/'}});
  fetch.mock.mockImplementation(async()=>redirected);
  const blocked = await post(path,body);
  assert.equal(blocked.status,502);
  assert.equal(fetch.mock.callCount(),3,'a redirect never forwards model credentials');
  assert.doesNotMatch(await blocked.text(),/redirect.invalid|not a provider payload|unit-test-key/);
  assert.equal(redirected.bodyUsed,true,'the unused redirect body is released');
});

test('harness repairs an invented ID once, and stops a model that repeatedly returns no new evidence', async () => {
  const input = boardAssistantInput({ instruction: 'edit', board });
  let count = 0;
  await assert.rejects(runBoardAssistant({ input, runtime, callModel: async() => {count++; return final(edit);} }));
  assert.equal(count, 2);
  count = 0;
  const stalled = await runBoardAssistant({ input, runtime, callModel: async() => {count++; return calls(invoke('read_board', {}));} });
  assert.equal(stalled.kind,'clarify');
  assert.match(stalled.message,/重复查询/);
  assert.doesNotMatch(stalled.message,/上限/);
  assert.equal(count, 5);
});

test('a model can refine a zero-result catalog search before selecting a returned play', async () => {
  const input = boardAssistantInput({ instruction: 'Cover 3', board });
  const queries = [];
  const result = await runBoardAssistant({ input, runtime, searchCatalog: async args => {
    queries.push(args);
    return args.concepts.includes('flood') ? [{ id: 'flood', name: 'PA Flood' }] : [];
  }, callModel: async messages => {
    const tools = messages.filter(m => m.role === 'tool');
    if (!tools.length) return calls(invoke('search_madden', { concepts: ['no result'] }, 'first'));
    if (tools.length === 1 && !messageAfter(messages, 'first').candidates.length) return calls(invoke('search_madden', { concepts: ['flood'] }, 'refined'));
    return final({ kind: 'search', matches: [{ id: messageAfter(messages, 'refined').candidates[0].id, reason: 'Conditional sideline stretch.' }] });
  } });
  assert.deepEqual(queries, [{ concepts: ['no result'] }, { concepts: ['flood'] }]);
  assert.equal(result.matches[0].id, 'flood');
  assert.equal(result.modelCalls, 3);
});

test('worker enforces membership and valid revisions and searches its own packaged catalog', async t => {
  const db = database(t), owner = { userId: 'coach', email: 'coach@example.com' }, viewer = { userId: 'player', email: 'player@example.com' };
  const post = async(path, user, body) => handleApi(new Request('https://test.local/api' + path, { method: 'POST',
    headers: { origin: 'https://test.local', 'content-type': 'application/json' }, body: JSON.stringify(body) }), { DB: db }, user);
  const book = await (await post('/workspaces', owner, { title: 'Board' })).json();
  const path = '/workspaces/' + book.id + '/board-assistant';
  const fullBoard = boardAssistantInput({ instruction: 'working copy', board }).board.play;
  book.data.plays = [fullBoard];
  db.sql.prepare('UPDATE workspaces SET data_json=? WHERE id=?').run(JSON.stringify(book.data), book.id);
  const body = { board: {...fullBoard, playId:fullBoard.id}, instruction: 'find plays vs Cover 3', model: { ...model, model: 'test' }, revision: book.revision,
    candidates: [{ id: 'client-fake' }] };
  let count = 0, isEdit = false;
  t.mock.method(globalThis, 'fetch', async(_url, opts) => {
    count++;
    const { messages } = JSON.parse(opts.body);
    if (isEdit) return response(editModel(messages));
    if (messages.length === 2) return response(calls(invoke('search_madden', { concepts: ['flood'] }, 'find')));
    const row = messageAfter(messages, 'find').candidates[0];
    assert.match(row.name, /flood/i);
    assert.notEqual(row.id, 'client-fake');
    return response(final({ kind: 'search', matches: [{ id: row.id, reason: 'Sideline levels against a three-deep shell.' }] }));
  });
  assert.equal((await post(path, viewer, body)).status, 404);
  assert.equal((await post(path, owner, { ...body, revision: 0 })).status, 400);
  assert.equal(count, 0);
  db.sql.prepare('INSERT INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?)').run(book.id, viewer.userId, 'viewer', Date.now());
  assert.equal((await (await post(path, viewer, body)).json()).kind, 'search');
  const streamed = await post(path, viewer, {...body, stream:true});
  assert.match(streamed.headers.get('content-type'), /ndjson/);
  const events = (await streamed.text()).trim().split('\n').map(line => JSON.parse(line));
  assert.ok(events.some(event => event.type === 'tool' && event.name === 'search_madden'));
  assert.equal(events.at(-1).result.kind, 'search');
  isEdit = true;
  body.instruction = 'C blocks DT then Avery';
  assert.equal((await post(path, viewer, body)).status, 403);
  assert.deepEqual((await (await post(path, owner, body)).json()).operations, edit.operations);
});


test('worker accepts unrelated concurrent edits and rejects changes to involved players', async t => {
  const db = database(t), owner = { userId:'coach', email:'coach@example.com' };
  const post = async (path, body) => handleApi(new Request('https://test.local/api' + path, {
    method:'POST', headers:{origin:'https://test.local','content-type':'application/json'}, body:JSON.stringify(body),
  }), {DB:db}, owner);
  const book = await (await post('/workspaces', {title:'Concurrent board'})).json();
  const play = boardAssistantInput({instruction:'working copy',board}).board.play;
  const data = {...book.data,plays:[play]};
  const path = '/workspaces/' + book.id + '/board-assistant';
  let changePlayer = false, changed = false;
  t.mock.method(globalThis,'fetch',async (_url, options) => {
    if (!changed) {
      changed = true;
      const latest = structuredClone(data);
      if (changePlayer) latest.plays[0].players.find(player=>player.id==='c').x+=1;
      else latest.plays[0].title='A concurrent title';
      db.sql.prepare('UPDATE workspaces SET data_json=?,revision=? WHERE id=?').run(JSON.stringify(latest),book.revision+1,book.id);
    }
    return response(editModel(JSON.parse(options.body).messages));
  });
  for (const expected of [200,409]) {
    changed = false;
    db.sql.prepare('UPDATE workspaces SET data_json=?,revision=? WHERE id=?').run(JSON.stringify(data),book.revision,book.id);
    const result = await post(path,{board:{...play,playId:play.id},instruction:'C blocks DT then Avery',model:{...model,model:'test'},revision:book.revision});
    assert.equal(result.status,expected);
    if (expected===200) assert.deepEqual((await result.json()).operations,edit.operations);
    else assert.match((await result.json()).error,/对象已改变/);
    changePlayer=true;
  }
});
