import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import {
  buildModelRequest,
  providerSupportsVision,
  resolveModelEndpoint,
} from '../web/model-protocol.js';
import {
  compileVisionPlay,
  normalizeOrientationPoint,
  broadcastYardsToBoard,
} from '../web/vision-compiler.js';
import {
  sanitizeScoutDiagrams,
  requestVisionDiagrams,
  scoutVisionPages,
  extractVisionDiagrams,
} from '../web/vision-agent.js';
import {
  starterWorkspace,
  encodeWorkspace,
  decodeWorkspace,
  validatePlay,
  STORAGE_KEY,
} from '../web/model.js';
import { ONBOARDING_STORAGE_KEY } from '../web/onboarding.js';
import { handleApi } from '../server/api.mjs';
import { database } from './helpers/db.mjs';

const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_B64}`;

const visionFixture = resolveModelEndpoint({provider:'openai',model:'gpt-4o',apiKey:'test-fixture-only'});
const diagram = {id:'p0-d0',pageIndex:0,mediaType:'image/png',data:TINY_PNG_B64};
const source = {pages:[diagram],diagrams:[diagram]};

test('cancel during authorization sends no diagrams, in either stage',async()=>{
  for (const stage of [scoutVisionPages,extractVisionDiagrams]) {
    const controller = new AbortController();
    let sent=0;
    await assert.rejects(stage(visionFixture,source,{
      signal:controller.signal,
      reauthorize:async()=>controller.abort(),
      fetchImpl:async()=>{ sent++; return Response.json({}); }
    }),{name:'AbortError'});
    assert.equal(sent,0);
  }
});

test('a fatal batch error cancels concurrent uploads and never starts queued pages',async()=>{
  for (const stage of [scoutVisionPages,extractVisionDiagrams]) {
    const inputs=Array.from({length:6},(_,i)=>({...diagram,id:'d'+i,pageIndex:i}));
    const sent=[];
    let release;
    const blocked=new Promise(done=>{release=done;});
    const fetchImpl=async(_url,{signal})=>{
      sent.push(signal);
      if (sent.length===1) return Response.json({},{status:429});
      await blocked;
      return Response.json({choices:[{message:{content:'{"diagrams":[]}'}}]});
    };
    await assert.rejects(stage(visionFixture,{pages:inputs,diagrams:inputs},{fetchImpl}),/429/);
    const count=sent.length;
    release();
    await new Promise(done=>setImmediate(done));
    assert.equal(sent.length,count);
    assert.ok(count>1 && count<=3);
    assert.ok(sent.slice(1).every(signal=>signal.aborted));
  }
});

test('model transport failures never trigger a second image upload or echo provider text',async()=>{
  for (const stage of [scoutVisionPages,extractVisionDiagrams]) {
    for (const status of [0,401,415,429,503]) {
      let calls=0;
      const fetchImpl=async()=>{
        calls++;
        if(!status)throw new TypeError('untrusted network detail');
        return Response.json({error:{message:'untrusted image detail '+visionFixture.apiKey}},{status});
      };
      await assert.rejects(stage(visionFixture,source,{fetchImpl}),err=>{
        assert.doesNotMatch(err.message,/untrusted|test-fixture-only/);
        if (status) assert.ok(err.message.includes('HTTP '+status));
        return true;
      });
      assert.equal(calls,1);
    }
  }
});

test('diagram repair is limited to invalid model content, with localized failure instead of parser excerpts',async()=>{
  const malformed = () => Response.json({choices:[{message:{content:'{"private-scout-data":}'}}]});
  await assert.rejects(scoutVisionPages(visionFixture,source,{fetchImpl:malformed}),/格式无效/);
  let calls=0;
  const fetchImpl=async()=>{calls++; return malformed();};
  const result=await extractVisionDiagrams(visionFixture,source,{fetchImpl});
  assert.equal(calls,2);
  assert.equal(result.items.length,0);
  assert.equal(result.errors.length,1);
  assert.match(result.errors[0].message,/格式无效/);
  assert.doesNotMatch(result.errors[0].message,/private-scout-data|JSON/);
});

test('Vision protocol: translates canonical image blocks across OpenAI Chat, Responses, and Anthropic while blocking non-vision DeepSeek', () => {
  const messages = [
    { role: 'system', content: 'Extract football diagrams.' },
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Locate plays on page 1.' },
        { type: 'image', mediaType: 'image/png', data: TINY_PNG_B64, detail: 'high' },
      ],
    },
  ];
  const snapshot = structuredClone(messages);

  const chat = buildModelRequest({ provider: 'openai', protocol: 'openai', model: 'gpt-4o', apiKey: 'sk-test' }, messages, { maxTokens: 4096, jsonOnly: true }).body;
  assert.deepEqual(chat.messages[1].content, [
    { type: 'text', text: 'Locate plays on page 1.' },
    { type: 'image_url', image_url: { url: TINY_PNG_DATA_URL, detail: 'high' } },
  ]);
  assert.equal(chat.max_completion_tokens, 4096);

  const responses = buildModelRequest({ provider: 'openai', protocol: 'responses', model: 'gpt-4o', apiKey: 'sk-test' }, messages, { maxTokens: 4096, jsonOnly: true }).body;
  assert.deepEqual(responses.input[0].content, [
    { type: 'input_text', text: 'Locate plays on page 1.' },
    { type: 'input_image', image_url: TINY_PNG_DATA_URL, detail: 'high' },
  ]);
  assert.equal(responses.max_output_tokens, 4096);

  const claude = buildModelRequest({ provider: 'anthropic', protocol: 'anthropic', model: 'claude-sonnet-4-6', apiKey: 'sk-ant' }, messages, { maxTokens: 4096 }).body;
  assert.deepEqual(claude.messages[0].content, [
    { type: 'text', text: 'Locate plays on page 1.' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: TINY_PNG_B64 } },
  ]);
  assert.equal(claude.max_tokens, 4096);

  // Input messages must remain completely unmutated
  assert.deepEqual(messages, snapshot);

  // DeepSeek official provider fails fast before sending pixels
  assert.equal(providerSupportsVision('deepseek'), false);
  assert.equal(providerSupportsVision('openai'), true);
  assert.throws(
    () => buildModelRequest({ provider: 'deepseek', protocol: 'openai', model: 'deepseek-chat', apiKey: 'sk-ds' }, messages),
    err => err.code === 'MODEL_NO_VISION',
  );

  // Remote URLs / invalid MIME types are rejected
  assert.throws(
    () => buildModelRequest({ provider: 'openai', protocol: 'openai', model: 'gpt-4o', apiKey: 'sk-test' }, [
      { role: 'user', content: [{ type: 'image', mediaType: 'image/png', data: 'https://evil.example/a.png' }] },
    ]),
    err => err.code === 'MODEL_INVALID_MEDIA',
  );
  assert.throws(
    () => buildModelRequest({ provider: 'openai', protocol: 'openai', model: 'gpt-4o', apiKey: 'sk-test' }, [
      { role: 'user', content: [{ type: 'image', mediaType: 'image/svg+xml', data: TINY_PNG_B64 }] },
    ]),
    err => err.code === 'MODEL_INVALID_MEDIA',
  );
});

test('Vision compiler: normalizes orientations, anchors routes + post-motion chains, and enforces broadcast no-route factuality', () => {
  // Orientation check: offense attacking right (+x) rotates 90deg CCW to attack up (-y)
  const rightTop = normalizeOrientationPoint(100, 0, 'right');
  assert.ok(rightTop.x < 10 && rightTop.y < 10, 'offense left-downfield maps to top-left');

  // Broadcast yard-line calibration
  const qbShotgun = broadcastYardsToBoard(0, -5);
  assert.equal(qbShotgun.x, 50);
  assert.equal(qbShotgun.y, 77);
  const deepSafety = broadcastYardsToBoard(8, 14);
  assert.equal(deepSafety.x, 65);
  assert.equal(deepSafety.y, 39);

  // 2D diagram with slightly misaligned route start, pre-snap motion chain, and stacked OL
  const compiled2d = compileVisionPlay({
    title: 'Jet Flood Right',
    formation: 'Gun Trips',
    book: 'offense',
    sourceLosY: 70,
    players: [
      { key: 'lt', label: 'LT', side: 'offense', x: 46, y: 70 },
      { key: 'lg', label: 'LG', side: 'offense', x: 48, y: 70 },
      { key: 'c', label: 'C', side: 'offense', x: 50, y: 70 },
      { key: 'rg', label: 'RG', side: 'offense', x: 52, y: 70 },
      { key: 'rt', label: 'RT', side: 'offense', x: 54, y: 70 },
      { key: 'qb', label: 'QB', side: 'offense', x: 50, y: 80 },
      { key: 'z', label: 'Z', side: 'offense', x: 86, y: 70 },
    ],
    routes: [
      { playerKey: 'z', kind: 'motion', points: [{ x: 84, y: 71 }, { x: 64, y: 73 }], duration: 1.4 },
      { playerKey: 'z', kind: 'route', afterMotion: true, points: [{ x: 63, y: 72 }, { x: 64, y: 40 }, { x: 88, y: 40 }], color: 'red' },
      { playerKey: 'c', kind: 'block', points: [{ x: 51, y: 70 }, { x: 50, y: 60 }] },
    ],
    zones: [{ x: 75, y: 30, rx: 14, ry: 12, label: 'DEEP 1/3' }],
    annotations: [{ x: 20, y: 20, text: 'Read high to low' }],
    ball: { holderKey: 'qb', receiverKey: 'z', passAt: 2.2, arriveAt: 3.1 },
  }, { sourceType: 'diagram_2d', locale: 'en' });

  assert.doesNotThrow(() => validatePlay(compiled2d.play));
  assert.equal(compiled2d.play.reference, undefined);
  assert.equal(compiled2d.play.diagramSource, undefined);
  const zPlayer = compiled2d.play.players.find(p => p.label === 'Z');
  const zMotion = compiled2d.play.routes.find(r => r.playerId === zPlayer.id && r.kind === 'motion');
  const zRoute = compiled2d.play.routes.find(r => r.playerId === zPlayer.id && r.kind === 'route');
  assert.ok(zMotion && zRoute);
  assert.ok(Math.hypot(zMotion.points[0].x - zPlayer.x, zMotion.points[0].y - zPlayer.y) <= 0.01);
  assert.ok(Math.hypot(zRoute.points[0].x - zMotion.points.at(-1).x, zRoute.points[0].y - zMotion.points.at(-1).y) <= 0.01);
  assert.ok(zRoute.delay >= zMotion.delay + zMotion.duration);
  assert.equal(compiled2d.play.routes.find(r => r.kind === 'block').endCap, 'bar');

  // Broadcast photo WITHOUT telestrator lines MUST strip hallucinated routes
  const broadcast = compileVisionPlay({
    title: '3rd & 7 Shotgun vs Two-High',
    sourceType: 'broadcast_photo',
    hasTelestratorRoutes: false,
    players: [
      { key: 'c', label: 'C', side: 'offense', yardsRightOfCenter: 0, yardsDownfieldFromLos: 0 },
      { key: 'qb', label: 'QB', side: 'offense', yardsRightOfCenter: 0, yardsDownfieldFromLos: -5 },
      { key: 'x', label: 'X', side: 'offense', yardsRightOfCenter: -18, yardsDownfieldFromLos: 0 },
      { key: 'fs', label: 'FS', side: 'defense', yardsRightOfCenter: -6, yardsDownfieldFromLos: 13 },
      { key: 'ss', label: 'SS', side: 'defense', yardsRightOfCenter: 7, yardsDownfieldFromLos: 13 },
    ],
    // Model tries to invent a route even though hasTelestratorRoutes is false (and overrides a mistaken Stage 1 true hint)
    routes: [
      { playerKey: 'x', kind: 'route', points: [{ yardsRightOfCenter: -18, yardsDownfieldFromLos: 0 }, { yardsRightOfCenter: -18, yardsDownfieldFromLos: 15 }] },
    ],
    ball: { holderKey: 'qb', receiverKey: 'x', passAt: 2, arriveAt: 3 },
  }, { sourceType: 'broadcast_photo', hasTelestratorRoutes: true, locale: 'zh-CN' });

  assert.doesNotThrow(() => validatePlay(broadcast.play));
  assert.equal(broadcast.play.routes.length, 0, 'no routes may be invented on plain broadcast photos');
  assert.equal(broadcast.play.ball.receiverId, '', 'receiverId cleared when no pass graphic exists');
  assert.ok(broadcast.warnings.some(w => /未检测到转播画线|未凭空编造/.test(w)));
});

test('Vision agent: scouts multi-diagram PDF page in reading order, crops every sub-diagram, and self-repairs malformed JSON', async () => {
  // Reading-order check on shuffled 2x2 grid
  const ordered = sanitizeScoutDiagrams([
    { title: 'Bottom Right', bbox: [0.52, 0.52, 0.96, 0.96], sourceType: 'diagram_2d' },
    { title: 'Top Right', bbox: [0.52, 0.04, 0.96, 0.48], sourceType: 'whiteboard' },
    { title: 'Top Left', bbox: [0.04, 0.05, 0.48, 0.48], sourceType: 'diagram_2d' },
    { title: 'Bottom Left', bbox: [0.04, 0.54, 0.48, 0.96], sourceType: 'broadcast_photo', hasTelestratorRoutes: false },
  ], 0);
  assert.deepEqual(ordered.map(d => d.title), ['Top Left', 'Top Right', 'Bottom Left', 'Bottom Right']);

  const cropsCalled = [];
  const events = [];
  let diagram2Attempts = 0;

  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    const sys = body.messages[0].content;
    const userText = typeof body.messages[1].content === 'string'
      ? body.messages[1].content
      : body.messages[1].content.find(b => b.type === 'text')?.text || '';

    if (sys.includes('layout scout')) {
      return Response.json({
        choices: [{
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              pageSummary: '4-play PDF sheet',
              diagrams: [
                { title: 'Mesh Concept', sourceType: 'diagram_2d', orientation: 'up', book: 'offense', bbox: [0.04, 0.05, 0.48, 0.48] },
                { title: 'Whiteboard Smash', sourceType: 'whiteboard', orientation: 'up', book: 'offense', bbox: [0.52, 0.05, 0.96, 0.48] },
                { title: 'All-22 Cover 2', sourceType: 'broadcast_photo', orientation: 'up', book: 'defense', hasTelestratorRoutes: false, bbox: [0.04, 0.52, 0.48, 0.96] },
              ],
            }),
          },
        }],
      });
    }

    const spec = JSON.parse(userText);
    if (spec.scoutHint.title === 'Whiteboard Smash') {
      diagram2Attempts++;
      if (diagram2Attempts === 1) {
        // First attempt returns invalid empty players -> triggers automatic 1-turn self-repair!
        return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ title: 'Whiteboard Smash', players: [] }) } }] });
      }
      return Response.json({
        choices: [{
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              title: 'Whiteboard Smash',
              formation: 'Gun Doubles',
              book: 'offense',
              players: [
                { key: 'qb', label: 'QB', side: 'offense', x: 50, y: 78 },
                { key: 'x', label: 'X', side: 'offense', x: 14, y: 67 },
                { key: 'y', label: 'Y', side: 'offense', x: 28, y: 70 },
              ],
              routes: [
                { playerKey: 'x', kind: 'route', points: [{ x: 14, y: 67 }, { x: 14, y: 55 }] },
                { playerKey: 'y', kind: 'route', points: [{ x: 28, y: 70 }, { x: 28, y: 45 }, { x: 10, y: 28 }] },
              ],
            }),
          },
        }],
      });
    }

    if (spec.scoutHint.sourceType === 'broadcast_photo') {
      return Response.json({
        choices: [{
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              title: 'All-22 Cover 2',
              formation: '4–3',
              book: 'defense',
              sourceType: 'broadcast_photo',
              hasTelestratorRoutes: false,
              players: [
                { key: 'cb1', label: 'CB', side: 'defense', yardsRightOfCenter: -18, yardsDownfieldFromLos: 4 },
                { key: 'fs', label: 'FS', side: 'defense', yardsRightOfCenter: -7, yardsDownfieldFromLos: 14 },
                { key: 'ss', label: 'SS', side: 'defense', yardsRightOfCenter: 7, yardsDownfieldFromLos: 14 },
              ],
              routes: [],
            }),
          },
        }],
      });
    }

    return Response.json({
      choices: [{
        finish_reason: 'stop',
        message: {
          content: JSON.stringify({
            title: 'Mesh Concept',
            formation: 'Gun Trips',
            book: 'offense',
            players: [
              { key: 'qb', label: 'QB', side: 'offense', x: 50, y: 77 },
              { key: 'y', label: 'Y', side: 'offense', x: 70, y: 70 },
            ],
            routes: [{ playerKey: 'y', kind: 'route', points: [{ x: 70, y: 70 }, { x: 64, y: 58 }, { x: 28, y: 58 }] }],
          }),
        },
      }],
    });
  };

  const outcome = await requestVisionDiagrams({
    pages: [{ pageIndex: 0, label: 'sheet.pdf · p.1', mediaType: 'image/png', data: TINY_PNG_B64, width: 1200, height: 1600 }],
    instruction: 'Extract all plays',
    locale: 'zh-CN',
    model: { provider: 'openai', protocol: 'openai', model: 'gpt-4o', apiKey: 'sk-test' },
    fetchImpl: mockFetch,
    onEvent: e => events.push(e),
    cropPageDiagram: (page, bbox) => {
      cropsCalled.push({ pageIndex: page.pageIndex, bbox });
      return { mediaType: 'image/png', data: TINY_PNG_B64, dataUrl: TINY_PNG_DATA_URL, width: 500, height: 600 };
    },
  });

  assert.equal(cropsCalled.length, 3, 'every scouted bbox is cropped from source page');
  assert.equal(diagram2Attempts, 2, 'invalid diagram JSON automatically self-repaired on attempt 2');
  assert.equal(outcome.items.length, 3);
  assert.equal(outcome.errors.length, 0);
  assert.deepEqual(outcome.items.map(i => i.play.title), ['Mesh Concept', 'Whiteboard Smash', 'All-22 Cover 2']);
  assert.equal(outcome.items[2].play.routes.length, 0, 'broadcast frame keeps zero invented routes');
  assert.ok(outcome.items.every(i => i.cropDataUrl === TINY_PNG_DATA_URL));
  assert.ok(events.some(e => e.type === 'scout_done' && e.diagramCount === 3));
});

test('Cloud API /vision-diagrams enforces write access, blocks DeepSeek, and streams NDJSON scout + extract', async t => {
  const db = database(t);
  const owner = { userId: 'coach-owner', email: 'owner@example.com', displayName: 'Owner' };
  const viewer = { userId: 'coach-viewer', email: 'viewer@example.com', displayName: 'Viewer' };

  const callAs = (actor, path, method = 'GET', body) => handleApi(
    new Request(`https://playbook.test/api${path}`, {
      method,
      headers: { Origin: 'https://playbook.test', 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    { DB: db },
    actor,
  );

  const created = await callAs(owner, '/workspaces', 'POST', { title: 'Vision Lab', data: starterWorkspace() });
  assert.equal(created.status, 201);
  const ws = await created.json();
  await db.prepare('INSERT INTO users(id,email,name,created_at) VALUES(?,?,?,?)').bind(viewer.userId, viewer.email, viewer.displayName, Date.now()).run();
  await db.prepare('INSERT INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?)').bind(ws.id, viewer.userId, 'viewer', Date.now()).run();

  // Viewer is rejected with 403 upfront
  const viewerResp = await callAs(viewer, `/workspaces/${ws.id}/vision-diagrams`, 'POST', {
    stage: 'scout',
    pages: [{ pageIndex: 0, mediaType: 'image/png', data: TINY_PNG_B64 }],
    model: { provider: 'openai', protocol: 'openai', model: 'gpt-4o', apiKey: 'sk-test' },
  });
  assert.equal(viewerResp.status, 403);

  // DeepSeek non-vision provider is rejected with 400 upfront
  const dsResp = await callAs(owner, `/workspaces/${ws.id}/vision-diagrams`, 'POST', {
    stage: 'scout',
    pages: [{ pageIndex: 0, mediaType: 'image/png', data: TINY_PNG_B64 }],
    model: { provider: 'deepseek', protocol: 'openai', model: 'deepseek-chat', apiKey: 'sk-ds' },
  });
  assert.equal(dsResp.status, 400);

  // Empty pages payload returns HTTP 400 (not 502)
  const emptyResp = await callAs(owner, `/workspaces/${ws.id}/vision-diagrams`, 'POST', {
    stage: 'scout',
    pages: [],
    model: { provider: 'openai', protocol: 'openai', model: 'gpt-4o', apiKey: 'sk-test' },
  });
  assert.equal(emptyResp.status, 400);

  // Mock global fetch for owner NDJSON scout + extract
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    assert.equal(init.redirect,'manual','use the Worker redirect policy for both vision stages');
    assert.equal(init.credentials,'omit');
    const req = JSON.parse(init.body);
    const sys = req.messages[0].content;
    if (sys.includes('layout scout')) {
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ pageSummary: '1 play', diagrams: [{ title: 'Cloud Slants', sourceType: 'diagram_2d', orientation: 'up', book: 'offense', bbox: [0, 0, 1, 1] }] }) } }],
      });
    }
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ title: 'Cloud Slants', formation: 'Gun Doubles', book: 'offense', players: [{ key: 'qb', label: 'QB', side: 'offense', x: 50, y: 78 }, { key: 'x', label: 'X', side: 'offense', x: 14, y: 67 }], routes: [{ playerKey: 'x', kind: 'route', points: [{ x: 14, y: 67 }, { x: 14, y: 58 }, { x: 35, y: 40 }] }] }) } }],
    });
  };
  t.after(() => { globalThis.fetch = origFetch; });

  const scoutRes = await callAs(owner, `/workspaces/${ws.id}/vision-diagrams`, 'POST', {
    stage: 'scout',
    stream: true,
    pages: [{ pageIndex: 0, mediaType: 'image/png', data: TINY_PNG_B64 }],
    model: { provider: 'openai', protocol: 'openai', model: 'gpt-4o', apiKey: 'sk-test' },
  });
  assert.equal(scoutRes.status, 200);
  const scoutLines = (await scoutRes.text()).trim().split('\n').map(l => JSON.parse(l));
  assert.equal(scoutLines.at(-1).type, 'result');
  assert.equal(scoutLines.at(-1).result.diagrams.length, 1);

  const extractRes = await callAs(owner, `/workspaces/${ws.id}/vision-diagrams`, 'POST', {
    stage: 'extract',
    stream: true,
    diagrams: [{ id: 'p0-d0', title: 'Cloud Slants', sourceType: 'diagram_2d', orientation: 'up', book: 'offense', mediaType: 'image/png', data: TINY_PNG_B64 }],
    model: { provider: 'openai', protocol: 'openai', model: 'gpt-4o', apiKey: 'sk-test' },
  });
  assert.equal(extractRes.status, 200);
  const extractLines = (await extractRes.text()).trim().split('\n').map(l => JSON.parse(l));
  const finalResult = extractLines.at(-1).result;
  assert.equal(finalResult.items.length, 1);
  assert.equal(finalResult.items[0].play.title, 'Cloud Slants');
  assert.doesNotThrow(() => validatePlay(finalResult.items[0].play));
});

test('Independent import: review both extracted plays with source comparison, apply atomically and undo', async t => {
  const win = new Window({ url: 'http://localhost:3000/local.html', width: 1440, height: 960 });
  const doc = win.document;
  doc.body.innerHTML = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8').split('<body>')[1].split('</body>')[0];
  win.localStorage.setItem(STORAGE_KEY, encodeWorkspace(starterWorkspace()));
  win.localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify({ dismissed: true, completed: [] }));
  win.Element.prototype.animate = () => ({ cancel() {}, finished: Promise.resolve() });

  const mockFetch = async (_url, init) => {
    const req = JSON.parse(init.body);
    const sys = req.messages[0].content;
    if (sys.includes('layout scout')) {
      return Response.json({
        choices: [{
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              pageSummary: 'Two plays on one sheet',
              diagrams: [
                { title: 'PDF Dagger', sourceType: 'diagram_2d', orientation: 'up', book: 'offense', bbox: [0.02, 0.02, 0.48, 0.95] },
                { title: 'TV Cover 3 Frame', sourceType: 'broadcast_photo', orientation: 'up', book: 'defense', hasTelestratorRoutes: false, bbox: [0.52, 0.02, 0.98, 0.95] },
              ],
            }),
          },
        }],
      });
    }
    const textPart = req.messages[1].content.find(b => b.type === 'text')?.text || '{}';
    const spec = JSON.parse(textPart);
    if (spec.scoutHint.title === 'TV Cover 3 Frame') {
      return Response.json({
        choices: [{
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              title: 'TV Cover 3 Frame',
              formation: '4–3',
              book: 'defense',
              sourceType: 'broadcast_photo',
              hasTelestratorRoutes: false,
              players: [
                { key: 'cb1', label: 'CB', side: 'defense', yardsRightOfCenter: -18, yardsDownfieldFromLos: 6 },
                { key: 'fs', label: 'FS', side: 'defense', yardsRightOfCenter: 0, yardsDownfieldFromLos: 14 },
                { key: 'cb2', label: 'CB', side: 'defense', yardsRightOfCenter: 18, yardsDownfieldFromLos: 6 },
              ],
              routes: [],
            }),
          },
        }],
      });
    }
    return Response.json({
      choices: [{
        finish_reason: 'stop',
        message: {
          content: JSON.stringify({
            title: 'PDF Dagger',
            formation: 'Gun Trips',
            book: 'offense',
            players: [
              { key: 'qb', label: 'QB', side: 'offense', x: 50, y: 77 },
              { key: 'x', label: 'X', side: 'offense', x: 14, y: 67 },
              { key: 'y', label: 'Y', side: 'offense', x: 70, y: 70 },
            ],
            routes: [
              { playerKey: 'x', kind: 'route', points: [{ x: 14, y: 67 }, { x: 14, y: 40 }, { x: 48, y: 40 }] },
              { playerKey: 'y', kind: 'route', points: [{ x: 70, y: 70 }, { x: 70, y: 20 }] },
            ],
          }),
        },
      }],
    });
  };

  const globals = ['window', 'document', 'navigator', 'localStorage', 'location', 'history', 'Image', 'Blob', 'File', 'FileReader', 'requestAnimationFrame', 'cancelAnimationFrame', 'fetch'];
  const prior = Object.fromEntries(globals.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)]));
  for (const n of globals) {
    Object.defineProperty(globalThis, n, {
      configurable: true,
      value: n === 'fetch'
        ? mockFetch
        : ['requestAnimationFrame', 'cancelAnimationFrame'].includes(n) ? win[n].bind(win) : win[n],
    });
  }
  t.after(async () => {
    win.dispatchEvent(new win.Event('pagehide'));
    await win.happyDOM.abort();
    for (const [n, d] of Object.entries(prior)) {
      if (d) Object.defineProperty(globalThis, n, d);
      else delete globalThis[n];
    }
  });

  await import(`../web/app.js?vision-ui-test=${Date.now()}`);
  const q = s => doc.querySelector(s);
  const initialCount = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays.length;

  // Open AI assistant & configure OpenAI gpt-4o
  q('[data-ba="open"]').click();
  q('[data-ba="settings"]').click();
  q('[data-ba-model]').value = 'gpt-4o';
  q('[data-ba-key]').value = 'sk-vision-test';
  q('[data-ba="done"]').click();

  // Attach PNG file via hidden file input
  const pngBytes = Buffer.from(TINY_PNG_B64, 'base64');
  const file = new win.File([pngBytes], 'sheet-2up.png', { type: 'image/png' });
  q('[data-ba="attach"]').click();
  const deadline = Date.now() + 6000;
  while (!q('.vision-import') && Date.now()<deadline) await new Promise(r=>setTimeout(r,15));
  const fileInput = q('.vision-import input[type=file]');
  Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
  fileInput.dispatchEvent(new win.Event('change', { bubbles: true }));

  while (!q('.vi-pages img') && Date.now()<deadline) await new Promise(r=>setTimeout(r,15));
  q('[data-vi="analyze"]').click();
  while (!q('.vi-detail') && Date.now()<deadline) await new Promise(r=>setTimeout(r,15));
  assert.ok(q('.vi-detail figure img') && q('.vi-detail figure svg'));
  assert.match(q('.vi-detail strong').textContent,/PDF Dagger/);
  q('[data-preview="1"]').click();
  assert.match(q('.vi-detail strong').textContent,/TV Cover 3 Frame/);
  for (const box of doc.querySelectorAll('[data-choice]')) if (!box.checked) box.click();
  q('[data-vi="commit"]').click();
  while (decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays.length === initialCount && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 20));
  }
  const afterApply = decodeWorkspace(win.localStorage.getItem(STORAGE_KEY));
  assert.equal(afterApply.plays.length, initialCount + 2, 'both extracted plays appended in one batch');
  assert.ok(afterApply.plays.some(p => p.title === 'PDF Dagger' && p.routes.length === 2));
  assert.ok(afterApply.plays.some(p => p.title === 'TV Cover 3 Frame' && p.routes.length === 0));

  // Single undo atomically removes both imported plays
  q('[data-action="undo"]').click();
  assert.equal(decodeWorkspace(win.localStorage.getItem(STORAGE_KEY)).plays.length, initialCount, 'one undo removes entire vision import batch');
});
