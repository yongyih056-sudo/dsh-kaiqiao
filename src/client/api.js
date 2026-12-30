// API helpers for the 开窍 frontend.

export class ApiError extends Error {
  constructor(message, { code = 'error', status = 0, hint = '' } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.hint = hint;
  }
}

const DEFAULT_HINT = '请稍等几秒再试一次；如果一直不行，可以刷新页面或重启 DSH。';

/** Turn a bare HTTP status into a Chinese message when the server did not send one. */
function httpMessage(status) {
  if (status === 401 || status === 403) return '登录状态失效了，请刷新页面后再试一次。';
  if (status === 404) return '这节课可能已经被删除了，回首页刷新一下记录。';
  if (status === 408) return '服务响应超时了，请稍后再试一次。';
  if (status === 413) return '这次的内容太大了，请精简题目，或换一张更小的照片。';
  if (status === 429) return '请求有点频繁，稍等几秒再试。';
  if (status >= 500) return '开窍服务暂时出了点问题，稍后再试一次。';
  return `请求没有成功（${status}）。`;
}

function hintOf(data) {
  return typeof data?.hint === 'string' ? data.hint : '';
}

async function jsonOrThrow(res) {
  let text = '';
  try {
    text = await res.text();
  } catch {
    throw new ApiError('读取服务器回复时连接中断了，请再试一次。', { code: 'network', status: res.status, hint: DEFAULT_HINT });
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ApiError(
      res.ok ? `服务器返回了看不懂的内容（${res.status}），请再试一次。` : httpMessage(res.status),
      { code: res.ok ? 'bad_response' : 'http', status: res.status, hint: res.ok ? DEFAULT_HINT : '' },
    );
  }
  if (!res.ok) {
    throw new ApiError(data?.error || httpMessage(res.status), {
      code: data?.code || 'http', status: res.status, hint: hintOf(data),
    });
  }
  return data;
}

/** fetch with a timeout, used for short JSON requests so a hung service cannot spin forever. */
async function fetchWithTimeout(url, init, timeoutMs) {
  if (!timeoutMs) return fetch(url, init);
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } catch (e) {
    if (timedOut) {
      const err = new Error('timeout');
      err.code = 'timeout';
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Wrapped JSON request: network failures, timeouts and stream/body errors all become Chinese ApiErrors. */
async function requestJson(url, { timeoutMs = 20000, networkMessage, timeoutMessage, ...init } = {}) {
  let res;
  try {
    res = await fetchWithTimeout(url, init, timeoutMs);
  } catch (e) {
    if (e?.code === 'timeout') {
      throw new ApiError(
        timeoutMessage || `服务响应有点慢，等了 ${Math.max(1, Math.round(timeoutMs / 1000))} 秒还没回来，请稍后再试一次。`,
        { code: 'timeout', hint: '如果一直很慢，可以刷新页面或重启 DSH 后再试；你的输入还在。' },
      );
    }
    if (e?.name === 'AbortError') throw new ApiError('请求已取消。', { code: 'aborted' });
    throw new ApiError(networkMessage || '连不上本机的开窍服务。请确认 DSH 还开着，再试一次。', {
      code: 'network', hint: '检查网络或服务后再试；你写的内容还在。',
    });
  }
  return jsonOrThrow(res);
}

function errFromEvent(err, fallback = '这次没有成功，请再试一次。') {
  if (!err) return new ApiError(fallback, { hint: DEFAULT_HINT });
  if (typeof err === 'string') return new ApiError(err, { hint: DEFAULT_HINT });
  return new ApiError(err.message || fallback, { code: err.code, hint: err.hint || '' });
}

/**
 * Read an NDJSON response line by line, calling onEvent for each JSON object.
 * Stream/network read failures are converted to Chinese ApiErrors; user aborts stay AbortError.
 */
async function readNdjson(res, onEvent, { interruptedMessage = '连接中断了，没有收到完整的结果。', code = 'interrupted' } = {}) {
  if (!res.body || typeof res.body.getReader !== 'function') {
    throw new ApiError('当前浏览器不支持流式读取，请换一个浏览器再试一次。', { code: 'unsupported' });
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let last = null;
  const handleLine = (line) => {
    const t = line.trim();
    if (!t) return;
    let evt;
    try { evt = JSON.parse(t); } catch { return; }
    last = evt;
    onEvent?.(evt);
  };
  for (;;) {
    let chunk;
    try {
      chunk = await reader.read();
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      throw new ApiError(interruptedMessage, {
        code, hint: '网络或服务中断了。你写的内容还在，请检查网络后再试一次。',
      });
    }
    const { value, done } = chunk;
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      handleLine(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
    }
  }
  buf += dec.decode();
  handleLine(buf);
  return last;
}

/** Start generating a lesson. Streams NDJSON progress events; resolves with the final event. */
export async function startLesson({ input, imageDataUrl, hint, alt, previousSpec, visualize, signal }, onEvent) {
  let res;
  try {
    res = await fetch('/api/kaiqiao/lesson', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, imageDataUrl, hint, alt, previousSpec, visualize }),
      signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError('连不上本机的开窍服务。请确认电脑上的服务还开着，再试一次。', {
      code: 'network', hint: '你写的问题和图片还在，检查网络或服务后再试。',
    });
  }
  if (!res.ok || !res.body) {
    let data = null;
    try { data = await res.json(); } catch { /* ignore */ }
    if (res.ok) {
      throw new ApiError('服务器没有返回生成结果，请再试一次。', { code: 'empty_response', hint: DEFAULT_HINT });
    }
    throw new ApiError(data?.error || httpMessage(res.status), {
      code: data?.code || 'http', status: res.status, hint: hintOf(data),
    });
  }
  let final = null;
  let failure = null;
  try {
    await readNdjson(res, (evt) => {
      if (evt.error) failure = evt.error;
      else if (evt.done) final = evt;
      else onEvent?.(evt);
    }, { interruptedMessage: '生成中断了，没有收到结果。你的问题还在，再试一次吧。' });
  } catch (e) {
    if (e?.name === 'AbortError' || e instanceof ApiError) throw e;
    throw new ApiError('生成中断了，没有收到结果。你的问题还在，再试一次吧。', {
      code: 'interrupted', hint: '网络或服务中断了，请再试一次。',
    });
  }
  if (failure) throw errFromEvent(failure, '生成失败，请再试一次。');
  if (!final) throw new ApiError('生成中断了，没有收到结果。你的问题还在，再试一次吧。', { code: 'interrupted' });
  return final;
}

/** Generate an interactive HTML demo from a problem. Streams NDJSON progress events. */
export async function startDemo({ input, imageDataUrl, request, previousHtml, signal }, onEvent) {
  let res;
  try {
    res = await fetch('/api/kaiqiao/demo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, imageDataUrl, request, previousHtml }),
      signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError('连不上本机的开窍服务。请确认电脑上的服务还开着，再试一次。', {
      code: 'network', hint: '你写的问题和图片还在，检查网络或服务后再试。',
    });
  }
  if (!res.ok || !res.body) {
    let data = null;
    try { data = await res.json(); } catch { /* ignore */ }
    if (res.ok) {
      throw new ApiError('服务器没有返回生成结果，请再试一次。', { code: 'empty_response', hint: DEFAULT_HINT });
    }
    throw new ApiError(data?.error || httpMessage(res.status), {
      code: data?.code || 'http', status: res.status, hint: hintOf(data),
    });
  }
  let final = null;
  let failure = null;
  try {
    await readNdjson(res, (evt) => {
      if (evt.error) failure = evt.error;
      else if (evt.done) final = evt;
      else onEvent?.(evt);
    }, { interruptedMessage: '生成中断了，没有收到结果。你的问题还在，再试一次吧。' });
  } catch (e) {
    if (e?.name === 'AbortError' || e instanceof ApiError) throw e;
    throw new ApiError('生成中断了，没有收到结果。你的问题还在，再试一次吧。', {
      code: 'interrupted', hint: '网络或服务中断了，请再试一次。',
    });
  }
  if (failure) throw errFromEvent(failure, '生成失败，请再试一次。');
  if (!final) throw new ApiError('生成中断了，没有收到结果。你的问题还在，再试一次吧。', { code: 'interrupted' });
  return final;
}

/** Ask the tutor. Streams reply text through onDelta; resolves with the final payload. */
export async function askStream(sessionId, message, varValues, { signal, onDelta, onStage } = {}) {
  let res;
  try {
    res = await fetch(`/api/kaiqiao/session/${sessionId}/ask`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, varValues, stream: true }), signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError('连不上服务，请稍后再问一次。', { code: 'network' });
  }
  if (!res.ok || !res.body) {
    let data = null; try { data = await res.json(); } catch { /* ignore */ }
    if (res.ok) {
      throw new ApiError('老师没有返回内容，请再问一次。', { code: 'empty_response', hint: DEFAULT_HINT });
    }
    throw new ApiError(data?.error || '老师暂时没回应。', {
      code: data?.code || 'http', status: res.status, hint: hintOf(data),
    });
  }
  let done = null; let failure = null;
  try {
    await readNdjson(res, (evt) => {
      if (evt.type === 'delta') onDelta?.(evt.text || '');
      else if (evt.type === 'stage') onStage?.(evt);
      else if (evt.type === 'done') done = evt;
      else if (evt.type === 'error') failure = evt.error;
    }, { interruptedMessage: '老师的话没有传完整，请再问一次。' });
  } catch (e) {
    if (e?.name === 'AbortError' || e instanceof ApiError) throw e;
    throw new ApiError('老师的话没有传完整，请再问一次。', {
      code: 'interrupted', hint: '网络或服务中断了，请再试一次。',
    });
  }
  if (failure) throw errFromEvent(failure, '老师暂时没回应，请再问一次。');
  if (!done) throw new ApiError('老师的话没有传完整，请再问一次。', { code: 'interrupted' });
  return done;
}

export async function grade(sessionId, answers, reasonings) {
  return requestJson(`/api/kaiqiao/session/${sessionId}/grade`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ answers, reasonings }),
    timeoutMs: 180000,
    networkMessage: '连不上服务，你的答案还在，稍后再交一次。',
    timeoutMessage: '批改等了很久还没回来，你的答案还在，稍后再交一次。',
  });
}

export async function resetQuiz(sessionId) {
  return requestJson(`/api/kaiqiao/session/${sessionId}/quiz/reset`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', timeoutMs: 20000,
  });
}

export async function listSessions() {
  return requestJson('/api/kaiqiao/sessions', { timeoutMs: 15000 });
}

export async function getSession(id) {
  return requestJson(`/api/kaiqiao/sessions/${id}`, { timeoutMs: 20000 });
}

export async function deleteSession(id) {
  return requestJson(`/api/kaiqiao/sessions/${id}`, { method: 'DELETE', timeoutMs: 15000 });
}

/** Create a one-time phone camera relay; resolves with { token, url, qr, expiresAt }. */
export async function createRelay() {
  return requestJson('/api/kaiqiao/relay', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', timeoutMs: 20000,
  });
}

/** Poll the authenticated desktop side of a relay; returns { state, imageDataUrl? }. */
export async function pollRelay(token) {
  return requestJson(`/api/kaiqiao/relay/${encodeURIComponent(token)}`, { timeoutMs: 10000 });
}

/** Best-effort cleanup when the pairing dialog closes before a photo arrives. */
export async function cancelRelay(token) {
  try { await fetch(`/api/kaiqiao/relay/${encodeURIComponent(token)}`, { method: 'DELETE' }); } catch { /* already gone */ }
}


/** Read an image File into a downscaled data URL (max 1280px) to keep requests small. */
export function fileToDataUrl(file, maxSide = 1280) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const raw = String(reader.result || '');
      // Formats the server already accepts can be sent as-is; anything else (e.g. a browser-decodable
      // HEIC) must go through the canvas so it reaches the server as JPEG.
      const rawMime = /^data:([^;,]+)[;,]/.exec(raw)?.[1]?.toLowerCase() || '';
      const passthrough = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'].includes(rawMime);
      const img = new Image();
      img.onerror = () => resolve(raw);
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        if (passthrough && scale >= 1 && raw.length < 1.5e6) return resolve(raw);
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * scale));
        c.height = Math.max(1, Math.round(img.height * scale));
        const ctx = c.getContext('2d');
        if (!ctx) return resolve(raw);
        // Transparent PNGs turn black when encoded as JPEG; lay down white paper first.
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.82));
      };
      img.src = raw;
    };
    reader.readAsDataURL(file);
  });
}
