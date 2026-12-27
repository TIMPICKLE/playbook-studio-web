import { buildModelRequest, parseModelResponse, providerSupportsVision, resolveModelEndpoint, VISION_MEDIA_TYPES } from './model-protocol.js';
import { compileVisionPlay, VISION_ORIENTATIONS, VISION_SOURCE_TYPES } from './vision-compiler.js';
import { providerFailureMessage, workspaceLimitError } from './locales/assistant-provider.js';

export const VISION_LIMITS = Object.freeze({
  maxPages: 6,
  maxDiagrams: 12,
  maxConcurrency: 3,
  scoutTokens: 2048,
  extractTokens: 4096,
  timeoutMs: 90000,
  maxCloudBatchBytes: 4_400_000,
});

const SCOUT_SYSTEM_PROMPT = `You are a football playbook layout scout. Inspect the provided image or PDF page and locate EVERY distinct American football play diagram shown on the page.
Return ONLY valid JSON matching this schema:
{
  "pageSummary": "short description",
  "diagrams": [
    {
      "title": "visible play name or empty string",
      "sourceType": "diagram_2d" | "whiteboard" | "broadcast_photo",
      "orientation": "up" | "down" | "left" | "right",
      "book": "offense" | "defense" | "special",
      "league": 5 | 7 | 11 | null,
      "hasTelestratorRoutes": false,
      "bbox": [x0, y0, x1, y1]
    }
  ]
}
Rules:
- If a PDF sheet or screenshot contains multiple mini-diagrams (e.g. 2, 4, 6 or 9 plays in a grid), output ONE entry per diagram with a tight bounding box [x0, y0, x1, y1] normalized to 0..1 (include each diagram's immediate play title/caption above or below it, exclude neighboring diagrams).
- If the whole image is one single play diagram or one TV frame, return one entry with bbox [0, 0, 1, 1] (or tighter around the diagram if surrounded by large UI chrome).
- If the page is pure text/cover with NO football diagram or field alignment, return "diagrams": [].
- sourceType:
  - "diagram_2d": Madden play art, Hudl/digital diagrams, printed/PDF playbook sheets.
  - "whiteboard": hand-drawn marker whiteboard, chalkboard, or paper pen sketch.
  - "broadcast_photo": live TV broadcast, All-22 game film, or real-field camera photo.
- orientation: direction the OFFENSE is attacking in the raw image ("up" = toward top edge, "down" = toward bottom edge, "left" = toward left edge, "right" = toward right edge).
- hasTelestratorRoutes: true ONLY if a broadcast_photo visibly has drawn arrows/routes overlaid on the broadcast video; false for plain live game footage.`;

const EXTRACT_COMMON_SCHEMA = `{
  "title": "string (visible play title or concise football name)",
  "formation": "string (e.g. Gun Trips, Gun Doubles, Gun Empty, I Formation, Singleback, Pistol, 4-3, 3-4, Nickel, Dime, Flag 5 Spread, or custom visible name)",
  "book": "offense" | "defense" | "special",
  "league": 5 | 7 | 11,
  "category": "string (short category e.g. 传球/跑球/区域防守 or Pass/Run/Zone)",
  "personnel": "string (e.g. 11 Personnel, 4-3, 5v5 Flag)",
  "orientation": "up" | "down" | "left" | "right",
  "sourceLosY": number (0..100 position of Line of Scrimmage along the attack axis: y for up/down, x for left/right; omit if broadcast_photo),
  "hasTelestratorRoutes": boolean,
  "confidence": "high" | "medium" | "low",
  "notes": "string (visible coaching text/reads on the diagram, if any)",
  "warnings": ["short factual caveats if parts are occluded or ambiguous"],
  "players": [
    {
      "key": "p1",
      "label": "QB|RB|X|Y|Z|H|TE|FB|LT|LG|C|RG|RT|CB|FS|SS|DE|DT|LB|NB|...",
      "side": "offense" | "defense",
      "x": number (0..100 left-to-right in raw crop),
      "y": number (0..100 top-to-bottom in raw crop),
      "yardsRightOfCenter": number (ONLY for broadcast_photo: lateral yards from center/ball, negative left, positive right),
      "yardsDownfieldFromLos": number (ONLY for broadcast_photo: yards from LOS, negative = offense backfield, positive = defense side),
      "shape": "circle" | "square" | "triangle",
      "color": "yellow|red|blue|white|purple|#rrggbb"
    }
  ],
  "routes": [
    {
      "playerKey": "p1",
      "kind": "route" | "block" | "motion" | "pass",
      "points": [{"x": number, "y": number}],
      "smooth": boolean,
      "optional": boolean,
      "endCap": "arrow" | "bar" | "dot",
      "color": "yellow|red|blue|cyan|white|#rrggbb",
      "afterMotion": boolean
    }
  ],
  "zones": [
    { "x": number, "y": number, "rx": number, "ry": number, "label": "string", "color": "#88bfff" }
  ],
  "annotations": [
    { "x": number, "y": number, "text": "string" }
  ],
  "ball": {
    "holderKey": "p1 or empty string",
    "receiverKey": "p2 or empty string (ONLY if a pass target/arrow is explicitly marked)",
    "passAt": 2,
    "arriveAt": 3
  }
}`;

function specialistSystemPrompt(sourceType, locale) {
  const langRule = locale === 'en'
    ? 'Write title fallbacks, category, notes and warnings in English (keep visible play titles verbatim).'
    : '将补充说明、类别、备注与提示写成简体中文（图中原本的英文战术名与阵型名保持原样）。';

  if (sourceType === 'broadcast_photo') {
    return `You are an American football All-22 & TV broadcast alignment analyst. Reconstruct ONLY the visibly present players and on-screen graphics from this live football frame into valid JSON matching:
${EXTRACT_COMMON_SCHEMA}
Strict broadcast rules:
1. Perspective calibration: DO NOT copy distorted screen pixel ratios directly. Use the painted turf 5-yard lines, field numbers, and hash marks as a perspective grid to estimate each visible player's true football coordinates in yards:
   - yardsRightOfCenter: lateral yards from the ball/center (-26.6 left sideline .. 0 ball .. +26.6 right sideline; college/NFL hashes are ~3 to 6.5 yards from center).
   - yardsDownfieldFromLos: yards relative to Line of Scrimmage (0 = LOS, negative = offensive backfield e.g. -1 under-center QB, -5 shotgun QB, -7 RB; positive = defensive side e.g. +1 DL, +4.5 LB, +12..15 deep safety).
2. FACTUALITY HARD RULE — NEVER INVENT ROUTES:
   - If there are NO drawn telestrator arrows/routes painted on the broadcast image, you MUST set "hasTelestratorRoutes": false and "routes": [] and "ball.receiverKey": "".
   - Only extract routes/zones if explicit broadcast telestrator arrows/ovals are actually drawn on the image ("hasTelestratorRoutes": true).
3. Include all clearly visible offensive and defensive players (note occluded/off-screen players in "warnings" rather than guessing).
4. ${langRule}
Return ONLY the JSON object, with no extra prose.`;
  }

  if (sourceType === 'whiteboard') {
    return `You are an American football hand-drawn whiteboard & sketch extractor. Transcribe this hand-drawn coaching diagram accurately into valid JSON matching:
${EXTRACT_COMMON_SCHEMA}
Whiteboard rules:
1. Interpret standard hand-drawn football symbols: circles (O), triangles, or position letters (X, Y, Z, H, F, T, Q, R, C, G, LT, RT) as offensive players; X/squares/letters (E, T, N, M, W, S, B, C, FS, SS, $) on the opposite side of the line as defenders.
2. Locate the drawn Line of Scrimmage (horizontal/slanted reference line or offensive line) and report its normalized 0..100 position in "sourceLosY".
3. Extract every drawn line accurately:
   - Arrowhead paths -> kind: "route" (include each sharp break corner as a waypoint; set smooth: true for curved swings/wheels/arcs).
   - Flat perpendicular T-bar endings -> kind: "block", endCap: "bar".
   - Dashed/squiggly pre-snap lateral lines -> kind: "motion". If a receiver runs a route from the end of a motion, set "afterMotion": true on that route.
   - Shaded/drawn ovals -> "zones".
   - Handwritten callouts / reads / play name -> "annotations", "title", and "notes".
4. Anchor every route's first point at its player's coordinates (or motion endpoint). Never invent players or routes that are not drawn.
5. ${langRule}
Return ONLY the JSON object, with no extra prose.`;
  }

  return `You are a precision 2D American football diagram extractor (Madden play art, Hudl, and printed PDF playbook sheets). Reconstruct EVERY visible player, route, block, motion, coverage zone, and caption into valid JSON matching:
${EXTRACT_COMMON_SCHEMA}
2D Diagram rules:
1. Extract exact normalized (x: 0..100, y: 0..100) coordinates in this cropped diagram for every visible player (do not omit OL or backfield players; for 5v5 flag diagrams keep all 5 players and set league: 5).
2. Report the Line of Scrimmage vertical position (0..100) in "sourceLosY".
3. Preserve route geometry faithfully:
   - Primary/highlighted routes (e.g., red or yellow in Madden) -> kind: "route", color: "red" / "yellow".
   - Blocking assignments (flat end cap or blue/white pass-pro/run-block lines) -> kind: "block", endCap: "bar".
   - Pre-snap dashed motion lines -> kind: "motion".
   - Secondary/option/dashed alternative routes -> optional: true.
   - Curved paths (wheel, flat swing, Texas/angle curves) -> smooth: true with 3–5 waypoints along the curve; sharp cuts (slant, out, dig, post, corner, curl) -> smooth: false with exact break vertices.
4. Preserve coverage zones (deep thirds, flats, hooks, etc.) in "zones" with approximate center (x, y) and radii (rx, ry).
5. Extract visible play name into "title" and formation into "formation". Never invent players or routes not present in the image.
6. ${langRule}
Return ONLY the JSON object, with no extra prose.`;
}

function localizedError(locale, key, extra = '') {
  const en = locale === 'en';
  const map = {
    noVision: en
      ? 'The selected provider does not support image input. Switch to OpenAI, Anthropic / Claude, OpenRouter, or a vision-capable custom model.'
      : '当前所选服务商不支持图片输入（如 DeepSeek 官方接口仅支持文本）。请切换到 OpenAI、Anthropic / Claude、OpenRouter 或支持视觉的自定义模型。',
    settings: en
      ? 'Enter a valid model ID and API key in model settings first.'
      : '请先在模型设置中填写有效的模型 ID 和 API Key。',
    noDiagrams: en
      ? 'No football play diagrams were detected in the uploaded image(s).'
      : '未在上传的图片或 PDF 页面中检测到清晰的橄榄球战术图。',
    timeout: en
      ? 'The vision model timed out while analyzing the diagram. Try fewer pages or a faster vision model.'
      : '识图模型响应超时，请减少单次页数或切换更快的视觉模型重试。',
    network: en
      ? 'Could not reach the model service. Check your network, API URL, or CORS settings.'
      : '无法连接到模型服务，请检查网络、API 地址或跨域（CORS）设置。',
    failed: en
      ? 'The vision model request failed. Check that the selected model supports image input.'
      : '识图请求失败，请确认所选模型 ID 支持图片输入且密钥有效。',
    invalid: en
      ? 'The vision model returned an unreadable diagram structure.'
      : '模型返回的战术结构格式无效，无法解析。',
  };
  return (map[key] || map.failed) + (extra ? ` ${extra}` : '');
}

// Only show local copy, including for errors received over the stream.
export function visionFailureMessage(locale, error) {
  const {status, message} = error || {};
  const limit = workspaceLimitError(locale, status, error?.payload || error);
  if (limit) return limit.message;
  for (const code of ['timeout','network','invalid','noVision']) {
    const text = localizedError(locale,code);
    if (message === text || message?.startsWith?.(text + ' (HTTP ')) return text;
  }
  if (Number.isInteger(status) && status >= 400 && status <= 599) {
    const hint = providerFailureMessage(locale,status);
    if (status === 429 || status >= 500 || message === hint) return hint;
  }
  return localizedError(locale,'failed');
}

export function parseJsonObject(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('Empty model response.');
  }
  const stripped = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    const parsed = JSON.parse(stripped);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch { /* Try extracting outermost JSON object below. */ }
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start >= 0 && end > start) {
    const parsed = JSON.parse(stripped.slice(start, end + 1));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  }
  throw new Error('Model response did not contain a valid JSON object.');
}

async function callVisionModel(config, messages, {
  maxTokens = VISION_LIMITS.extractTokens,
  jsonOnly = true,
  locale = 'zh-CN',
  fetchImpl = fetch,
  readResponse = r => r.json(),
  signal,
  reauthorize,
} = {}) {
  if (signal?.aborted) throw signal.reason || new DOMException('Vision request cancelled.', 'AbortError');
  if (reauthorize) await reauthorize();
  if (signal?.aborted) throw signal.reason || new DOMException('Vision request cancelled.', 'AbortError');
  const payload = buildModelRequest(config, messages, {
    maxTokens,
    browser: config.browser === true,
    jsonOnly: config.protocol !== 'anthropic' && jsonOnly,
  });

  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  let reading = false;
  let rejectAbort;
  const aborted = new Promise((_, reject) => { rejectAbort = reject; });
  const stopped = () => rejectAbort(controller.signal.reason);
  controller.signal.addEventListener('abort', stopped, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, VISION_LIMITS.timeoutMs);

  let response;
  let data;
  try {
    const run = async () => {
      const res = await fetchImpl(config.endpoint, {
        method: 'POST',
        headers: payload.headers,
        credentials: 'omit',
        redirect: 'error',
        body: JSON.stringify(payload.body),
        signal: controller.signal,
      });
      reading = true;
      let parsed;
      try { parsed = await readResponse(res); }
      catch (err) {
        if (res.ok || controller.signal.aborted) throw err;
        parsed = {};
      }
      return { res, parsed };
    };
    const outcome = await Promise.race([run(), aborted]);
    response = outcome.res;
    data = outcome.parsed;
  } catch (err) {
    if (signal?.aborted) throw signal.reason || new DOMException('Vision request cancelled.', 'AbortError');
    if (err?.status) throw err;
    throw new Error(timedOut ? localizedError(locale, 'timeout') : reading ? localizedError(locale, 'invalid') : localizedError(locale, 'network'));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    controller.signal.removeEventListener('abort', stopped);
  }

  if (!response.ok) {
    const detail = String(data?.error?.message || data?.message || '').slice(0, 220);
    const maybeNoVision = [400, 415, 422].includes(response.status) && /image|vision|multimodal|content.?type|media/i.test(detail);
    const hint = maybeNoVision ? localizedError(locale, 'noVision', '(HTTP ' + response.status + ')')
      : providerFailureMessage(locale, response.status, data);
    throw Object.assign(new Error(hint), {status: response.status});
  }

  const normalized = parseModelResponse(config, data);
  return normalized.content || '';
}

function clamp01(v) {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

export function sanitizeScoutDiagrams(rawDiagrams, pageIndex = 0, pageLabel = '') {
  const list = Array.isArray(rawDiagrams) ? rawDiagrams : [];
  const valid = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rawBox = Array.isArray(item.bbox) && item.bbox.length === 4 ? item.bbox.map(Number) : [0, 0, 1, 1];
    let x0 = clamp01(rawBox[0]);
    let y0 = clamp01(rawBox[1]);
    let x1 = clamp01(rawBox[2]);
    let y1 = clamp01(rawBox[3]);
    if (x1 < x0) [x0, x1] = [x1, x0];
    if (y1 < y0) [y0, y1] = [y1, y0];
    if (x1 - x0 < 0.06 || y1 - y0 < 0.06) continue;
    const area = (x1 - x0) * (y1 - y0);
    const sourceType = VISION_SOURCE_TYPES.includes(item.sourceType) ? item.sourceType : 'diagram_2d';
    const orientation = VISION_ORIENTATIONS.includes(item.orientation) ? item.orientation : 'up';
    const book = ['offense', 'defense', 'special'].includes(item.book) ? item.book : 'offense';
    const league = [5, 6, 7, 8, 9, 11, 12].includes(Number(item.league)) ? Number(item.league) : null;
    valid.push({
      pageIndex,
      pageLabel: typeof pageLabel === 'string' ? pageLabel.slice(0, 80) : '',
      title: typeof item.title === 'string' ? item.title.trim().slice(0, 120) : '',
      sourceType,
      orientation,
      book,
      league,
      hasTelestratorRoutes: item.hasTelestratorRoutes === true,
      bbox: [
        Math.round(x0 * 1000) / 1000,
        Math.round(y0 * 1000) / 1000,
        Math.round(x1 * 1000) / 1000,
        Math.round(y1 * 1000) / 1000,
      ],
      isFullFrame: area >= 0.82 && list.length === 1,
    });
  }

  // Sort top-to-bottom in row bands (tolerance 0.12), then left-to-right within each row.
  valid.sort((a, b) => {
    const dy = a.bbox[1] - b.bbox[1];
    if (Math.abs(dy) > 0.12) return dy;
    return a.bbox[0] - b.bbox[0];
  });

  return valid.map((item, idx) => ({
    ...item,
    id: `p${pageIndex}-d${idx}`,
    diagramIndex: idx,
  }));
}

async function runPool(items, concurrency, worker, signal) {
  const results = new Array(items.length);
  const pool = new AbortController();
  const cancel = () => pool.abort(signal.reason);
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel, {once:true});
  let cursor = 0;
  try {
    const slots = Array.from({length:Math.min(concurrency, items.length)}, async () => {
      while (cursor < items.length) {
        if (pool.signal.aborted) throw pool.signal.reason;
        const idx = cursor++;
        try { results[idx] = await worker(items[idx], idx, pool.signal); }
        catch (error) {
          // Promise.all alone would let other slots keep sending queued images.
          pool.abort(error);
          throw error;
        }
      }
    });
    await Promise.all(slots);
    return results;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

export async function scoutVisionPages(config, {
  pages = [],
  instruction = '',
  locale = 'zh-CN',
  currentBook = 'offense',
  currentLeague = 11,
} = {}, { fetchImpl = fetch, readResponse = r => r.json(), signal, onEvent, reauthorize } = {}) {
  if (!providerSupportsVision(config.provider)) {
    throw Object.assign(new Error(localizedError(locale, 'noVision')), { code: 'MODEL_NO_VISION', status: 400 });
  }
  if (!Array.isArray(pages) || !pages.length || pages.length > VISION_LIMITS.maxPages) {
    throw Object.assign(new Error(`Expected 1–${VISION_LIMITS.maxPages} pages to scout.`), { status: 400 });
  }
  for (const page of pages) {
    if (!VISION_MEDIA_TYPES.includes(page?.mediaType) || typeof page?.data !== 'string' || !page.data.length) {
      throw Object.assign(new Error('Invalid page image payload.'), { status: 400 });
    }
  }

  onEvent?.({ type: 'scout_start', pageCount: pages.length });
  const pageResults = await runPool(pages, Math.min(2, VISION_LIMITS.maxConcurrency), async (page, idx, taskSignal) => {
    const pageIndex = Number.isInteger(page.pageIndex) ? page.pageIndex : idx;
    const promptText = JSON.stringify({
      task: 'Locate every football play diagram on this page.',
      pageNumber: pageIndex + 1,
      totalPages: pages.length,
      imageSize: page.width && page.height ? { width: page.width, height: page.height } : undefined,
      userInstruction: String(instruction || '').slice(0, 600),
      workspaceHint: { currentBook, currentLeague },
    });
    const messages = [
      { role: 'system', content: SCOUT_SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          { type: 'text', text: promptText },
          { type: 'image', mediaType: page.mediaType, data: page.data, detail: 'high' },
        ],
      },
    ];
    const rawText = await callVisionModel(config, messages, {
      maxTokens: VISION_LIMITS.scoutTokens,
      jsonOnly: true,
      locale,
      fetchImpl,
      readResponse,
      signal: taskSignal,
      reauthorize,
    });
    let parsed;
    try { parsed = parseJsonObject(rawText); }
    catch { throw new Error(localizedError(locale, 'invalid')); }
    return {
      pageIndex,
      pageSummary: typeof parsed.pageSummary === 'string' ? parsed.pageSummary.slice(0, 300) : '',
      diagrams: sanitizeScoutDiagrams(parsed.diagrams, pageIndex, page.label || ''),
    };
  }, signal);

  const all = pageResults.flatMap(r => r.diagrams);
  const truncatedCount = Math.max(0, all.length - VISION_LIMITS.maxDiagrams);
  const diagrams = all.slice(0, VISION_LIMITS.maxDiagrams).map((d, globalIndex) => ({ ...d, globalIndex }));
  onEvent?.({ type: 'scout_done', pageCount: pages.length, diagramCount: diagrams.length, truncatedCount });
  return { diagrams, truncatedCount, pages: pageResults.map(({ pageIndex, pageSummary }) => ({ pageIndex, pageSummary })) };
}

export async function extractVisionDiagrams(config, {
  diagrams = [],
  instruction = '',
  locale = 'zh-CN',
  idFactory,
  now = new Date().toISOString(),
} = {}, { fetchImpl = fetch, readResponse = r => r.json(), signal, onEvent, reauthorize } = {}) {
  if (!providerSupportsVision(config.provider)) {
    throw Object.assign(new Error(localizedError(locale, 'noVision')), { code: 'MODEL_NO_VISION', status: 400 });
  }
  if (!Array.isArray(diagrams) || !diagrams.length || diagrams.length > VISION_LIMITS.maxDiagrams) {
    throw Object.assign(new Error(`Expected 1–${VISION_LIMITS.maxDiagrams} diagrams to extract.`), { status: 400 });
  }
  for (const diagram of diagrams) {
    if (!VISION_MEDIA_TYPES.includes(diagram?.mediaType) || typeof diagram?.data !== 'string' || !diagram.data.length) {
      throw Object.assign(new Error('Invalid diagram image payload.'), { status: 400 });
    }
  }

  const total = diagrams.length;
  const items = [];
  const errors = [];

  await runPool(diagrams, VISION_LIMITS.maxConcurrency, async (diagram, idx, taskSignal) => {
    const sourceType = VISION_SOURCE_TYPES.includes(diagram.sourceType) ? diagram.sourceType : 'diagram_2d';
    const orientation = VISION_ORIENTATIONS.includes(diagram.orientation) ? diagram.orientation : 'up';
    const fallbackTitle = typeof diagram.title === 'string' && diagram.title.trim()
      ? diagram.title.trim()
      : (locale === 'en' ? `Imported Play ${idx + 1}` : `识图战术 ${idx + 1}`);

    onEvent?.({ type: 'diagram_start', index: idx, total, id: diagram.id || `d-${idx}`, title: fallbackTitle, sourceType });

    const systemPrompt = specialistSystemPrompt(sourceType, locale);
    const userSpec = JSON.stringify({
      diagramNumber: idx + 1,
      totalDiagrams: total,
      scoutHint: {
        title: diagram.title || '',
        sourceType,
        orientation,
        book: diagram.book || 'offense',
        league: diagram.league ?? null,
        hasTelestratorRoutes: diagram.hasTelestratorRoutes === true,
      },
      userInstruction: String(instruction || '').slice(0, 600),
    });

    const baseMessages = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'text', text: userSpec },
          { type: 'image', mediaType: diagram.mediaType, data: diagram.data, detail: 'high' },
        ],
      },
    ];

    let compiled = null;
    let lastErr = null;
    let rawReply = '';

    for (let attempt = 0; attempt < 2; attempt++) {
      const turnMessages = attempt === 0
        ? baseMessages
        : [
            ...baseMessages,
            { role: 'assistant', content: rawReply.slice(0, 6000) || '{}' },
            {
              role: 'user',
              content: `Your previous JSON failed diagram validation with: ${lastErr?.message || 'invalid format'}. Return ONLY a complete, valid JSON object with at least 1 player and valid 0..100 coordinates.`,
            },
          ];

      rawReply = await callVisionModel(config, turnMessages, {
        maxTokens: VISION_LIMITS.extractTokens,
        jsonOnly: true,
        locale,
        fetchImpl,
        readResponse,
        signal: taskSignal,
        reauthorize,
      });

      // Repair only invalid diagram content. Never resend an image because
      // of a provider, authorization or network failure.
      try {
        const parsed = parseJsonObject(rawReply);
        compiled = compileVisionPlay(parsed, {
          locale,
          fallbackTitle,
          fallbackBook: diagram.book || 'offense',
          sourceType,
          orientation,
          hasTelestratorRoutes: diagram.hasTelestratorRoutes === true,
          ...(idFactory ? { idFactory } : {}),
          now,
        });
        break;
      } catch (err) {
        if (err?.name === 'AbortError' || taskSignal.aborted) throw err;
        lastErr = err;
      }
    }

    if (compiled) {
      const entry = {
        id: diagram.id || `d-${idx}`,
        index: idx,
        pageIndex: Number.isInteger(diagram.pageIndex) ? diagram.pageIndex : 0,
        diagramIndex: Number.isInteger(diagram.diagramIndex) ? diagram.diagramIndex : idx,
        ...compiled,
      };
      items.push(entry);
      onEvent?.({
        type: 'diagram_ready',
        index: idx,
        total,
        id: entry.id,
        title: entry.play.title,
        sourceType: entry.sourceType,
        playerCount: entry.play.players.length,
        routeCount: entry.play.routes.length,
      });
    } else {
      const failure = {
        id: diagram.id || `d-${idx}`,
        index: idx,
        title: fallbackTitle,
        message: localizedError(locale, 'invalid'),
      };
      errors.push(failure);
      onEvent?.({ type: 'diagram_error', ...failure, total });
    }
  }, signal);

  items.sort((a, b) => a.index - b.index);
  errors.sort((a, b) => a.index - b.index);
  return { items, errors };
}

async function cloudVisionTurn(path, body, { request, fetchImpl, signal, onEvent, locale }) {
  if (!onEvent && request) return request(path, { method: 'POST', body, signal });
  const response = await (fetchImpl || fetch)(path, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  });
  if (!response.ok) {
    let payload;
    try { payload = await response.json(); } catch { payload = {}; }
    throw workspaceLimitError(locale, response.status, payload)
      || Object.assign(new Error(payload?.error || localizedError(locale, 'failed')), { status: response.status });
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let result = null;
  const handleLine = line => {
    if (!line) return;
    const event = JSON.parse(line);
    if (event.type === 'result') result = event.result;
    else if (event.type === 'error') throw Object.assign(new Error(event.error), { status: event.status });
    else onEvent?.(event);
  };
  while (true) {
    const { value, done } = await reader.read();
    pending += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) handleLine(line.trim());
    if (done) {
      handleLine(pending.trim());
      break;
    }
  }
  if (!result) throw new Error(localizedError(locale, 'invalid'));
  return result;
}

function chunkDiagramBatches(diagrams, maxBytes = VISION_LIMITS.maxCloudBatchBytes) {
  const batches = [];
  let current = [];
  let size = 0;
  for (const d of diagrams) {
    const entrySize = (d.data?.length || 0) + 1200;
    if (current.length && size + entrySize > maxBytes) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(d);
    size += entrySize;
  }
  if (current.length) batches.push(current);
  return batches;
}

export async function requestVisionDiagrams({
  pages = [],
  instruction = '',
  locale = 'zh-CN',
  currentBook = 'offense',
  currentLeague = 11,
  model,
  workspace,
  request,
  fetchImpl = fetch,
  signal,
  onEvent,
  cropPageDiagram,
} = {}) {
  const provider = model?.provider || 'openai';
  if (!providerSupportsVision(provider)) {
    throw Object.assign(new Error(localizedError(locale, 'noVision')), { code: 'MODEL_NO_VISION' });
  }
  const modelId = model?.model?.trim() || '';
  const apiKey = model?.apiKey?.trim() || '';
  if (!modelId || modelId.length > 160 || !apiKey || apiKey.length > 512 || /[^\x21-\x7e]/.test(apiKey)) {
    throw new Error(localizedError(locale, 'settings'));
  }
  const rawConfig = { ...model, provider, model: modelId, apiKey };

  const scoutPagesPayload = pages.slice(0, VISION_LIMITS.maxPages).map((p, idx) => ({
    pageIndex: Number.isInteger(p.pageIndex) ? p.pageIndex : idx,
    label: p.label || '',
    mediaType: p.mediaType,
    data: p.data,
    width: p.width,
    height: p.height,
  }));

  let scoutResult;
  let resolvedDirect = null;
  const cloudPath = workspace ? '/api/workspaces/' + encodeURIComponent(workspace.id) + '/vision-diagrams' : '';

  if (workspace) {
    scoutResult = await cloudVisionTurn(cloudPath, {
      stage: 'scout',
      pages: scoutPagesPayload,
      instruction,
      locale,
      currentBook,
      currentLeague,
      model: rawConfig,
    }, { request, fetchImpl, signal, onEvent, locale });
  } else {
    try { resolvedDirect = { ...resolveModelEndpoint(rawConfig), browser: true }; }
    catch (err) { throw new Error(localizedError(locale, 'settings', err?.message || '')); }
    scoutResult = await scoutVisionPages(resolvedDirect, {
      pages: scoutPagesPayload,
      instruction,
      locale,
      currentBook,
      currentLeague,
    }, { fetchImpl, signal, onEvent });
  }

  const detected = scoutResult?.diagrams || [];
  if (!detected.length) {
    return { items: [], errors: [], scoutCount: 0, truncatedCount: 0, pageCount: scoutPagesPayload.length };
  }

  // Stage 1.5: Slice high-resolution local crops for every detected bounding box.
  const cropUrls = new Map();
  const extractInputs = [];
  for (const diag of detected) {
    signal?.throwIfAborted?.();
    const sourcePage = pages.find((p, idx) => (Number.isInteger(p.pageIndex) ? p.pageIndex : idx) === diag.pageIndex) || pages[0];
    let cropped = null;
    if (typeof cropPageDiagram === 'function') {
      cropped = await cropPageDiagram(sourcePage, diag.bbox, { isFullFrame: diag.isFullFrame });
    }
    const mediaType = cropped?.mediaType || sourcePage.mediaType;
    const data = cropped?.data || sourcePage.data;
    const dataUrl = cropped?.dataUrl || sourcePage.dataUrl || `data:${mediaType};base64,${data}`;
    cropUrls.set(diag.id, dataUrl);
    extractInputs.push({
      id: diag.id,
      pageIndex: diag.pageIndex,
      diagramIndex: diag.diagramIndex,
      title: diag.title,
      sourceType: diag.sourceType,
      orientation: diag.orientation,
      book: diag.book,
      league: diag.league,
      hasTelestratorRoutes: diag.hasTelestratorRoutes,
      mediaType,
      data,
    });
  }

  const allItems = [];
  const allErrors = [];
  const batches = workspace ? chunkDiagramBatches(extractInputs) : [extractInputs];

  let offset = 0;
  for (const batch of batches) {
    signal?.throwIfAborted?.();
    const batchOffset = offset;
    offset += batch.length;
    const forwardEvent = evt => {
      if (!onEvent) return;
      if (evt && typeof evt.index === 'number') {
        onEvent({ ...evt, index: batchOffset + evt.index, total: extractInputs.length });
      } else {
        onEvent(evt);
      }
    };

    const batchOutcome = workspace
      ? await cloudVisionTurn(cloudPath, {
          stage: 'extract',
          diagrams: batch,
          instruction,
          locale,
          model: rawConfig,
        }, { request, fetchImpl, signal, onEvent: forwardEvent, locale })
      : await extractVisionDiagrams(resolvedDirect, {
          diagrams: batch,
          instruction,
          locale,
        }, { fetchImpl, signal, onEvent: forwardEvent });

    for (const item of batchOutcome.items || []) {
      allItems.push({
        ...item,
        index: batchOffset + item.index,
        cropDataUrl: cropUrls.get(item.id) || '',
      });
    }
    for (const err of batchOutcome.errors || []) {
      allErrors.push({ ...err, index: batchOffset + err.index });
    }
  }

  allItems.sort((a, b) => a.index - b.index);
  allErrors.sort((a, b) => a.index - b.index);

  return {
    items: allItems,
    errors: allErrors,
    scoutCount: detected.length,
    truncatedCount: scoutResult.truncatedCount || 0,
    pageCount: scoutPagesPayload.length,
  };
}
