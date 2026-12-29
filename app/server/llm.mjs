// LLM client for 开窍 KaiQiao.
// Talks to an OpenAI-compatible chat-completions endpoint (configured in .env).
// No third-party SDK: plain fetch so it is easy to audit and swap.
// Supports cancellation (AbortSignal), streaming (SSE) and resilient model fallbacks.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { BlockAssembler, createAssistantMessage, createSystemMessage } from '@deepseek-ai/dsh-llm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// ---- tiny .env loader (does not override real env vars) ----
try {
  const envPath = path.join(ROOT, '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      if (process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
      }
    }
  }
} catch (e) {
  console.warn('[llm] .env load failed:', e.message);
}

export const MODELS = {
  architect: process.env.MODEL_ARCHITECT || 'gpt-6-luna',
  tutor: process.env.MODEL_TUTOR || 'gpt-6-luna',
  vision: process.env.MODEL_VISION || 'gpt-6-luna',
};

let dshLlm = null;
let dshSelection = null;
let dshAttachments = null;

// Data URLs are deduplicated by image bytes so retries and multi-call flows do not
// persist the same photo again. Keep the cache small: entries only hold references,
// not image bytes, but data URLs themselves can be several megabytes.
const DSH_IMAGE_CACHE_LIMIT = 32;
const dshImageCache = new Map();
const IMAGE_DATA_URL_RE = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([\s\S]+)$/i;
const IMAGE_ADMISSION_RE = /^(TOO_MANY_IMAGES|IMAGES_TOO_LARGE|UNSUPPORTED_IMAGE_TYPE|INVALID_IMAGE_BASE64|INVALID_IMAGE|IMAGE_TYPE_MISMATCH|IMAGE_TOO_LARGE|IMAGE_TOO_MANY_PIXELS|IMAGE_DIMENSION_TOO_LARGE)$/;
const EFFORT_ALIASES = { none: 'off', off: 'off', low: 'low', medium: 'low', high: 'high', max: 'max' };

/** Use the DSH host's configured model service instead of the standalone .env endpoint. */
export function setDshLlm(llm, selection, attachments = null) {
  dshLlm = llm;
  dshSelection = selection || null;
  dshAttachments = attachments || null;
  if (selection?.model) {
    MODELS.architect = selection.model;
    MODELS.tutor = selection.model;
    MODELS.vision = selection.model;
  }
}

const BASE_URL = (process.env.LLM_BASE_URL || '').replace(/\/+$/, '');
const API_KEY = process.env.LLM_API_KEY || process.env.ROUTERPLUS_API_KEY || process.env.OPENKODO_API_KEY || '';
// True when the model endpoint is on this machine (Ollama / llama.cpp / vLLM …): no external network needed.
export const LLM_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(BASE_URL);

export class LLMError extends Error {
  constructor(message, { status, body, model } = {}) {
    super(message);
    this.name = 'LLMError';
    this.status = status;
    this.body = body;
    this.model = model;
  }
}

export function isAbortError(e) {
  return e?.name === 'AbortError' || e?.code === 'ABORT_ERR' || e?.code === 'ERR_CANCELED';
}

function abortError() {
  const e = new Error('The operation was aborted');
  e.name = 'AbortError';
  return e;
}

/** Link an outer AbortSignal to a fresh controller + timeout. Returns { ctl, cleanup, timedOut }. */
function makeController(timeoutMs, outerSignal) {
  const ctl = new AbortController();
  const state = { timedOut: false };
  const timer = setTimeout(() => { state.timedOut = true; ctl.abort(); }, timeoutMs);
  const onAbort = () => ctl.abort();
  if (outerSignal) {
    if (outerSignal.aborted) ctl.abort();
    else outerSignal.addEventListener('abort', onAbort, { once: true });
  }
  const cleanup = () => {
    clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener('abort', onAbort);
  };
  return { ctl, cleanup, state };
}

async function toDshMessages(messages, provider, model) {
  const out = [];
  for (const m of messages || []) {
    if (!m || typeof m !== 'object') continue;
    const content = await toDshContent(m.content);
    if (m.role === 'system') {
      const text = content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      out.push(createSystemMessage(text));
    } else if (m.role === 'assistant') {
      out.push(createAssistantMessage({
        content: content.length ? content : [{ type: 'text', text: '' }],
        source: { provider, model },
      }));
    } else {
      // Request-only user input: no id/source is required and it cannot leak into
      // the session log. Image parts carry durable attachment references, which is
      // what DSH's model service accepts; OpenAI-style image_url parts are invalid.
      out.push({ role: 'user', content: content.length ? content : [{ type: 'text', text: '' }] });
    }
  }
  return out;
}

function decodeImageDataUrl(dataUrl) {
  const m = IMAGE_DATA_URL_RE.exec(String(dataUrl || '').trim());
  if (!m) return null;
  const rawType = m[1].toLowerCase();
  const mediaType = rawType === 'image/jpg' ? 'image/jpeg' : rawType;
  let data;
  try {
    data = new Uint8Array(Buffer.from(m[2].replace(/\s+/g, ''), 'base64'));
  } catch {
    return null;
  }
  return data.length ? { mediaType, data } : null;
}

async function dshImageRef(dataUrl) {
  if (!dshAttachments?.saveImage) {
    throw new LLMError('DSH attachment service is not available; cannot send the photo to the model.', { status: 500 });
  }
  const decoded = decodeImageDataUrl(dataUrl);
  if (!decoded) throw new LLMError('Unsupported image data URL; cannot send the photo to the model.', { status: 400 });

  const digest = createHash('sha256').update(decoded.data).digest('hex');
  const cached = dshImageCache.get(digest);
  if (cached) return cached;

  const ext = decoded.mediaType === 'image/jpeg' ? 'jpg' : decoded.mediaType.split('/')[1];
  const pending = Promise.resolve()
    .then(() => dshAttachments.saveImage({
      data: decoded.data,
      mediaType: decoded.mediaType,
      name: `kaiqiao-photo-${digest.slice(0, 12)}.${ext}`,
    }))
    .catch((e) => {
      dshImageCache.delete(digest);
      if (IMAGE_ADMISSION_RE.test(String(e?.code || ''))) {
        throw new LLMError('The model service rejected the photo (too large or unsupported format).', { status: 413, body: e.code });
      }
      throw e;
    });

  if (dshImageCache.size >= DSH_IMAGE_CACHE_LIMIT) {
    const oldest = dshImageCache.keys().next().value;
    if (oldest !== undefined) dshImageCache.delete(oldest);
  }
  dshImageCache.set(digest, pending);
  return pending;
}

async function toDshContent(content) {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : [];
  if (!Array.isArray(content)) return [];
  const blocks = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    if (typeof part.text === 'string') {
      if (part.text) blocks.push({ type: 'text', text: part.text });
      continue;
    }
    if (part.type === 'image_url' && part.image_url) {
      const url = typeof part.image_url === 'string' ? part.image_url : part.image_url.url;
      if (url) blocks.push({ type: 'image', attachment: await dshImageRef(url) });
      continue;
    }
    if (part.type === 'image' && part.attachment) {
      blocks.push({ type: 'image', attachment: part.attachment });
    }
  }
  return blocks;
}

/**
 * DSH providers name the "don't think" effort `off`, while the planner/tutor prompts use the
 * OpenAI-style name `none`. Resolve the request against the model's real effort list so a
 * complex lesson does not silently inherit the user's `high` default and spend its whole
 * 6000-token budget on hidden reasoning. Fall back to the current selection when the model
 * metadata cannot be read.
 */
async function dshReasoningEffort(requested, provider, model, fallback) {
  if (!requested) return fallback;
  const raw = String(requested).toLowerCase();
  const want = EFFORT_ALIASES[raw] || raw;
  try {
    const info = dshLlm?.resolveModelInfo ? await dshLlm.resolveModelInfo(provider, model) : null;
    const ids = (info?.reasoning?.efforts || []).map((e) => e?.id).filter(Boolean);
    if (!ids.length) return undefined; // the model does not expose reasoning effort controls
    if (want === 'off') {
      if (ids.includes('off')) return 'off';
      if (ids.includes('none')) return 'none';
      return ids[0]; // least available effort
    }
    if (ids.includes(want)) return want;
    if (fallback && ids.includes(fallback)) return fallback;
    return ids[0];
  } catch {
    return fallback;
  }
}

async function dshStream(opts, onDelta) {
  if (!dshLlm) throw new LLMError('DSH LLM service is not available');
  const selection = dshSelection || {};
  const provider = selection.provider;
  const model = opts.model || selection.model;
  if (!provider || !model) throw new LLMError('DSH default model is not configured');
  const reasoningEffort = await dshReasoningEffort(opts.extra?.reasoning_effort, provider, model, selection.reasoningEffort);

  const assembler = new BlockAssembler();
  const stream = dshLlm.stream({
    provider,
    model,
    messages: await toDshMessages(opts.messages, provider, model),
    temperature: opts.temperature,
    maxTokens: opts.maxTokens,
    signal: opts.signal,
    ...(reasoningEffort ? { reasoningEffort } : {}),
  });

  let full = '';
  for await (const chunk of stream) {
    assembler.push(chunk);
    if (chunk.type === 'text-delta') {
      full += chunk.text;
      onDelta?.(chunk.text, full);
    }
  }

  const finish = assembler.finish;
  if (finish.kind === 'error' || finish.kind === 'aborted') {
    const failure = finish.failure;
    throw new LLMError(failure?.message || 'DSH LLM call failed', {
      status: failure?.status,
      body: failure?.message,
      model,
    });
  }

  const blocks = assembler.blocks();
  const content = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const reasoning = blocks.filter((b) => b.type === 'reasoning').map((b) => b.text).join('');
  if (!content && finish.kind === 'max-tokens') {
    throw new LLMError('LLM output truncated before any content (max_tokens too small?)', { model });
  }
  return { content, reasoning, usage: assembler.usage || {}, model, finishReason: finish.kind };
}

/**
 * One chat completion call.
 * @param {object} opts
 * @param {string} opts.model
 * @param {Array} opts.messages
 * @param {number} [opts.temperature]
 * @param {number} [opts.maxTokens]
 * @param {boolean} [opts.json]
 * @param {number} [opts.timeoutMs]
 * @param {AbortSignal} [opts.signal]
 * @param {object} [opts.extra]
 */
export async function chat(opts) {
  if (dshLlm) {
    let budget = opts.maxTokens || 8000;
    for (let bump = 0; bump < 3; bump++) {
      try {
        const out = await dshStream({ ...opts, maxTokens: budget });
        if (out.finishReason === 'max-tokens') {
          if (bump < 2) { budget = Math.min(budget * 3, 64000); continue; }
          throw new LLMError('LLM output truncated (budget exhausted)', { model: opts.model || dshSelection?.model });
        }
        return out;
      } catch (e) {
        if (e instanceof LLMError && /truncated before any content/.test(e.message) && bump < 2) { budget = Math.min(budget * 3, 64000); continue; }
        throw e;
      }
    }
    throw new LLMError('LLM output truncated (budget exhausted)');
  }
  let budget = opts.maxTokens || 8000;
  for (let bump = 0; bump < 3; bump++) {
    try {
      return await chatOnce({ ...opts, maxTokens: budget });
    } catch (e) {
      // reasoning models can spend the whole budget on hidden reasoning: retry with a bigger budget
      if (e instanceof LLMError && /truncated before any content/.test(e.message) && bump < 2) { budget = Math.min(budget * 3, 64000); continue; }
      throw e;
    }
  }
  throw new LLMError('LLM output truncated (budget exhausted)');
}

async function chatOnce({ model, messages, temperature = 0.4, maxTokens = 8000, json = false, timeoutMs = 180000, retries = 3, extra = {}, signal }) {
  if (!BASE_URL || !API_KEY) throw new LLMError('LLM endpoint is not configured (.env: LLM_BASE_URL / LLM_API_KEY)');
  if (signal?.aborted) throw abortError();
  const body = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: false,
    ...extra,
  };
  if (json) body.response_format = { type: 'json_object' };

  let lastErr;
  const maxAttempts = Math.max(1, retries);
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const { ctl, cleanup, state } = makeController(timeoutMs, signal);
    try {
      const res = await fetch(`${BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
        body: JSON.stringify(body),
        signal: ctl.signal,
      });
      const text = await res.text();
      cleanup();
      if (!res.ok) {
        lastErr = new LLMError(`LLM HTTP ${res.status}: ${text.slice(0, 300)}`, { status: res.status, body: text.slice(0, 2000), model });
        // 4xx other than 429/408: retrying will not help
        if (res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 408) throw lastErr;
      } else {
        const data = JSON.parse(text);
        const choice = data.choices?.[0];
        const msg = choice?.message || {};
        const content = msg.content ?? '';
        const reasoning = msg.reasoning ?? msg.reasoning_content ?? '';
        if (!content && choice?.finish_reason === 'length') {
          throw new LLMError('LLM output truncated before any content (max_tokens too small?)', { model });
        }
        return { content: typeof content === 'string' ? content : JSON.stringify(content), reasoning, usage: data.usage || {}, model: data.model || model, finishReason: choice?.finish_reason };
      }
    } catch (e) {
      cleanup();
      if (signal?.aborted) throw abortError();
      if (state.timedOut) lastErr = new LLMError('LLM request timed out', { status: 504, model });
      else lastErr = e;
      if (e instanceof LLMError && e.status && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408) throw e;
    }
    if (attempt < maxAttempts - 1) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
  }
  throw lastErr || new LLMError('LLM call failed');
}

/**
 * Streaming chat completion (OpenAI SSE). Calls onDelta(deltaText, fullText) as tokens arrive.
 * Falls back to a normal response if the provider ignores stream:true.
 */
export async function chatStream({ model, messages, temperature = 0.4, maxTokens = 4000, json = false, timeoutMs = 120000, retries = 1, extra = {}, signal, onDelta }) {
  if (dshLlm) return dshStream({ model, messages, temperature, maxTokens, signal, extra }, onDelta);
  if (!BASE_URL || !API_KEY) throw new LLMError('LLM endpoint is not configured (.env: LLM_BASE_URL / LLM_API_KEY)');
  if (signal?.aborted) throw abortError();
  const body = { model, messages, temperature, max_tokens: maxTokens, stream: true, ...extra };
  if (json) body.response_format = { type: 'json_object' };

  let lastErr;
  for (let attempt = 0; attempt < Math.max(1, retries); attempt++) {
    const { ctl, cleanup, state } = makeController(timeoutMs, signal);
    try {
      const res = await fetch(`${BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}`, Accept: 'text/event-stream' },
        body: JSON.stringify(body),
        signal: ctl.signal,
      });
      if (!res.ok) {
        const text = await res.text();
        cleanup();
        throw new LLMError(`LLM HTTP ${res.status}: ${text.slice(0, 300)}`, { status: res.status, body: text.slice(0, 2000), model });
      }
      const ctype = String(res.headers.get('content-type') || '');
      if (!ctype.includes('text/event-stream') || !res.body) {
        const text = await res.text();
        cleanup();
        const data = JSON.parse(text);
        const content = data.choices?.[0]?.message?.content ?? '';
        onDelta?.(content, content);
        return { content, reasoning: '', usage: data.usage || {}, model: data.model || model };
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let full = '';
      let reasoning = '';
      let modelName = model;
      let finishReason = null;
      let usage = {};
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line || !line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;
          let obj;
          try { obj = JSON.parse(payload); } catch { continue; }
          if (obj.model) modelName = obj.model;
          if (obj.usage) usage = obj.usage;
          const choice = obj.choices?.[0];
          if (!choice) continue;
          if (choice.finish_reason) finishReason = choice.finish_reason;
          const d = choice.delta || {};
          const piece = typeof d.content === 'string' ? d.content : Array.isArray(d.content) ? d.content.map((x) => x?.text || '').join('') : '';
          if (d.reasoning_content) reasoning += d.reasoning_content;
          if (piece) { full += piece; onDelta?.(piece, full); }
        }
      }
      cleanup();
      return { content: full, reasoning, usage, model: modelName, finishReason };
    } catch (e) {
      cleanup();
      if (signal?.aborted) throw abortError();
      lastErr = state.timedOut ? new LLMError('LLM request timed out', { status: 504, model }) : e;
      if (e instanceof LLMError && e.status && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408) throw e;
      if (attempt < retries - 1) await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw lastErr || new LLMError('LLM stream failed');
}

/** Extract a JSON object/array from a model reply that may be fenced or chatty. */
export function extractJson(text) {
  if (typeof text !== 'string') throw new Error('extractJson: not a string');
  let s = text.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  try { return JSON.parse(s); } catch { /* keep trying */ }
  const start = s.search(/[{[]/);
  if (start >= 0) {
    const open = s[start];
    const close = open === '{' ? '}' : ']';
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < s.length; i++) {
      const ch = s[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === open) depth++;
      else if (ch === close) {
        depth--;
        if (depth === 0) {
          const candidate = s.slice(start, i + 1);
          try { return JSON.parse(candidate); } catch { break; }
        }
      }
    }
  }
  throw new Error('extractJson: no valid JSON found');
}

export async function chatJson(opts) {
  const out = await chat({ ...opts, json: true });
  try {
    return { ...out, json: extractJson(out.content) };
  } catch (e) {
    if (isAbortError(e)) throw e;
    const out2 = await chat({
      ...opts,
      json: false,
      messages: [...opts.messages, { role: 'assistant', content: out.content }, { role: 'user', content: 'Your previous reply was not valid JSON. Reply again with ONLY the JSON object, no prose, no code fences.' }],
    });
    return { ...out2, json: extractJson(out2.content) };
  }
}

export function llmConfigured() {
  return Boolean(dshLlm) || Boolean(BASE_URL && API_KEY);
}
