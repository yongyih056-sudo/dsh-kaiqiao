// User-facing error mapping. Raw provider bodies (billing URLs, stack traces, model names)
// must never reach the browser. Log them server-side; show a calm, actionable message.

export class PublicError extends Error {
  constructor(code, message, status = 400, extra = {}) {
    super(message);
    this.name = 'PublicError';
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

export function isAbort(e) {
  return e?.name === 'AbortError' || e?.code === 'ABORT_ERR' || e?.code === 'ERR_CANCELED';
}

/** Map any thrown value to a safe { code, message, hint? } object. */
export function publicError(e) {
  if (isAbort(e)) return { code: 'cancelled', message: '已取消。' };
  if (e instanceof PublicError) return { code: e.code, message: e.message, ...e.extra };
  const status = Number(e?.status || 0);
  if (status === 402 || status === 403) {
    return {
      code: 'llm_unavailable',
      message: 'AI 老师暂时没法开工（服务额度不足）。你的问题还在，稍后再试一次。',
      hint: '也可以先点下面的现成互动课，马上就能玩。',
    };
  }
  if (status === 401) {
    return { code: 'llm_unavailable', message: 'AI 老师的钥匙失效了，请联系管理员检查配置。你的问题已保留。' };
  }
  if (status === 429) {
    return { code: 'llm_busy', message: '现在问的人有点多，AI 老师忙不过来。稍等半分钟再试一次，问题不会丢。' };
  }
  if (status === 408 || status === 504 || /timeout|timed out|aborted/i.test(String(e?.message || ''))) {
    return { code: 'llm_timeout', message: 'AI 老师想得有点久，这次超时了。问题已保留，再试一次通常就好。' };
  }
  return { code: 'internal', message: '这次没有成功，内容都还在。再试一次吧。' };
}

/** Map a structured pipeline error code (no raw provider text) to a user-facing message. */
export function publicErrorForCode(code) {
  if (code === 'llm_unavailable') return publicError({ status: 402 });
  if (code === 'llm_busy') return publicError({ status: 429 });
  if (code === 'llm_timeout') return publicError({ status: 504 });
  if (code === 'llm_unreachable') return { code, message: '连不上 AI 老师（网络不通）。你的问题还在；下面的现成互动课不用联网也能打开。' };
  if (code === 'image_rejected') return { code, message: '这张照片没能传给 AI 老师（可能太大或格式不支持）。请换一张更小的 JPG/PNG 照片，或者直接把题目写下来。' };
  if (code === 'cancelled') return { code: 'cancelled', message: '已取消。' };
  if (code === 'checks_failed') return { code, message: '生成的互动页没有通过自动检查，这次没有交付，也不会留下半成品记录。你的问题还在，再试一次通常就好。' };
  return { code: code || 'generation_failed', message: '这次没能把这道题做成互动课。你的问题还在，再试一次吧。' };
}

/** Short server-side log line without dumping secrets. */
export function logError(where, e) {
  const msg = String(e?.message || e).replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***').slice(0, 300);
  console.error(`[${where}]`, e?.status ? `HTTP ${e.status}` : '', msg);
}
