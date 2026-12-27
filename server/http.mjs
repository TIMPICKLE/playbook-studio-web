export const MAX_BODY = 950_000;

// Local workerd can stall the next request when a rejected upload is left
// unread. Drain at most one workspace without parsing or retaining its data.
export async function discardRejectedLocalBody(request) {
  const body = request.body;
  if (!body || request.bodyUsed || body.locked) return;
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(request.url).hostname)) return;
  const length = request.headers.get('content-length');
  if (!length || !/^\d+$/.test(length)) return;
  let remaining = Number(length);
  if (!remaining || remaining > MAX_BODY) return;

  const reader = body.getReader();
  // Cancel a stalled upload without waiting for its client to disconnect.
  const stop = () => { reader.cancel().catch(() => {}); };
  const timer = setTimeout(stop, 50);
  try {
    // Also bound immediately resolved reads that can starve the timer.
    for (let reads = 0; reads < 1024; reads++) {
      const { done, value } = await reader.read();
      if (done) return;
      if (!value.byteLength || value.byteLength > remaining) break;
      remaining -= value.byteLength;
    }
    stop();
  } catch { /* A disconnected sender must not change the original error. */ }
  finally { clearTimeout(timer); reader.releaseLock(); }
}

export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
export const fail = (status, message) => { throw new ApiError(status, message); };
export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...headers } });
export async function readJson(request, limit = MAX_BODY) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) fail(415, '请使用 JSON 请求');
  if (Number(request.headers.get('content-length')) > limit) fail(413, '内容过大，请拆分战术本或导出备份');
  const reader = request.body?.getReader(); if (!reader) fail(400, '请求为空');
  const chunks = []; let size = 0;
  while (true) { const { value, done } = await reader.read(); if (done) break; size += value.byteLength; if (size > limit) { await reader.cancel(); fail(413, '内容过大，请拆分战术本或导出备份'); } chunks.push(value); }
  const bytes = new Uint8Array(size); let offset = 0; for (const c of chunks) { bytes.set(c, offset); offset += c.byteLength; }
  let body; try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch { fail(400, 'JSON 格式不正确'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, '请求内容须为 JSON 对象');
  return body;
}
