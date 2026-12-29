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

async function jsonOrThrow(res) {
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new ApiError(`服务器返回异常（${res.status}）`, { status: res.status }); }
  if (!res.ok) throw new ApiError(data.error || `请求失败（${res.status}）`, { code: data.code, status: res.status });
  return data;
}

function errFromEvent(err) {
  if (!err) return new ApiError('这次没有成功，请再试一次。');
  if (typeof err === 'string') return new ApiError(err);
  return new ApiError(err.message || '这次没有成功，请再试一次。', { code: err.code, hint: err.hint });
}

/** Read an NDJSON response line by line, calling onEvent for each JSON object. */
async function readNdjson(res, onEvent) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let last = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let evt;
      try { evt = JSON.parse(line); } catch { continue; }
      last = evt;
      onEvent?.(evt);
    }
  }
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
    throw new ApiError('连不上本机的开窍服务。请确认电脑上的服务还开着，再试一次。', { code: 'network' });
  }
  if (!res.ok || !res.body) {
    let data = null;
    try { data = await res.json(); } catch { /* ignore */ }
    throw new ApiError(data?.error || `生成失败（${res.status}）`, { code: data?.code, status: res.status });
  }
  let final = null;
  let failure = null;
  await readNdjson(res, (evt) => {
    if (evt.error) failure = evt.error;
    else if (evt.done) final = evt;
    else onEvent?.(evt);
  });
  if (failure) throw errFromEvent(failure);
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
    throw new ApiError(data?.error || '老师暂时没回应。', { code: data?.code, status: res.status });
  }
  let done = null; let failure = null;
  await readNdjson(res, (evt) => {
    if (evt.type === 'delta') onDelta?.(evt.text || '');
    else if (evt.type === 'stage') onStage?.(evt);
    else if (evt.type === 'done') done = evt;
    else if (evt.type === 'error') failure = evt.error;
  });
  if (failure) throw errFromEvent(failure);
  if (!done) throw new ApiError('老师的话没有传完整，请再问一次。', { code: 'interrupted' });
  return done;
}

export async function grade(sessionId, answers, reasonings) {
  let res;
  try {
    res = await fetch(`/api/kaiqiao/session/${sessionId}/grade`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers, reasonings }),
    });
  } catch { throw new ApiError('连不上服务，你的答案还在，稍后再交一次。', { code: 'network' }); }
  return jsonOrThrow(res);
}

export async function resetQuiz(sessionId) {
  const res = await fetch(`/api/kaiqiao/session/${sessionId}/quiz/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  return jsonOrThrow(res);
}

export async function listSessions() {
  const res = await fetch('/api/kaiqiao/sessions');
  return jsonOrThrow(res);
}

export async function getSession(id) {
  const res = await fetch(`/api/kaiqiao/sessions/${id}`);
  return jsonOrThrow(res);
}

export async function deleteSession(id) {
  const res = await fetch(`/api/kaiqiao/sessions/${id}`, { method: 'DELETE' });
  return jsonOrThrow(res);
}

export async function getLibrary() {
  const res = await fetch('/api/kaiqiao/library');
  return jsonOrThrow(res);
}

/** Read an image File into a downscaled data URL (max 1600px) to keep requests small. */
export function fileToDataUrl(file, maxSide = 1280) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(reader.result);
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        if (scale >= 1 && reader.result.length < 1.5e6) return resolve(reader.result);
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.82));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ---------- phone relay ----------
export async function createRelay(base) {
  const res = await fetch('/api/kaiqiao/relay', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(base ? { base } : {}),
  });
  return jsonOrThrow(res);
}

export async function sendRelayPhoto(token, imageDataUrl) {
  const res = await fetch(`/api/kaiqiao/relay/${token}/photo`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imageDataUrl }),
  });
  return jsonOrThrow(res);
}

export function relayEvents(token, onPhoto, onError) {
  const es = new EventSource(`/api/kaiqiao/relay/${token}/events`);
  es.addEventListener('photo', (e) => {
    try { const d = JSON.parse(e.data); if (d?.imageDataUrl) onPhoto(d.imageDataUrl); } catch { /* ignore */ }
  });
  es.onerror = () => { try { onError?.(); } catch { /* ignore */ } };
  return () => es.close();
}
