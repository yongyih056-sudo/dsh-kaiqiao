// LLM client for 开窍 KaiQiao.
// Talks to an OpenAI-compatible chat-completions endpoint (configured in .env).
// No third-party SDK: plain fetch so it is easy to audit and swap.
// Supports cancellation (AbortSignal), streaming (SSE) and resilient model fallbacks.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { BlockAssembler, createAssistantMessage, createSystemMessage } from '@deepseek-ai/dsh-llm';
import { debugLog, errLine } from './debug.mjs';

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

// Standalone (.env) fallbacks. In DSH mode the live default selection always wins;
// MODELS is a set of getters so planner/tutor/health see a model switch without a reload.
const ENV_MODELS = {
  architect: process.env.MODEL_ARCHITECT || 'gpt-6-luna',
  tutor: process.env.MODEL_TUTOR || 'gpt-6-luna',
  vision: process.env.MODEL_VISION || 'gpt-6-luna',
};

export const MODELS = {
  get architect() { return currentModel('architect'); },
  get tutor() { return currentModel('tutor'); },
  get vision() { return currentModel('vision'); },
};

let dshLlm = null;
let dshSelectionSource = null;
let dshAttachmentsSource = null;

// Data URLs are deduplicated by image bytes so retries and multi-call flows do not
// persist the same photo again. Keep the cache small: entries only hold references,
// not image bytes, but data URLs themselves can be several megabytes.
const DSH_IMAGE_CACHE_LIMIT = 32;
const dshImageCache = new Map();
const IMAGE_DATA_URL_RE = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([\s\S]+)$/i;
const IMAGE_ADMISSION_RE = /^(TOO_MANY_IMAGES|IMAGES_TOO_LARGE|UNSUPPORTED_IMAGE_TYPE|INVALID_IMAGE_BASE64|INVALID_IMAGE|IMAGE_TYPE_MISMATCH|IMAGE_TOO_LARGE|IMAGE_TOO_MANY_PIXELS|IMAGE_DIMENSION_TOO_LARGE)$/;
const EFFORT_ALIASES = { none: 'off', off: 'off', low: 'low', medium: 'low', high: 'high', max: 'max' };

/**
 * Use the DSH host's configured model service instead of the standalone .env endpoint.
 *
 * The selection and attachment arguments may each be a plain value (legacy signature),
 * a getter function, or a service object (`currentSelection()` / `getSelection()` /
 * `getAttachments()`). The live default model is then read on every call, so changing
 * the default model in DSH settings takes effect without reloading the plugin.
 */
export function setDshLlm(llm, selection, attachments = null, extra = null) {
  dshLlm = llm || null;
  let selectionSource = selection || null;
  let attachmentsSource = attachments || null;

  // setDshLlm(llm, { selection, attachments, getSelection, getAttachments })
  if (selectionSource && typeof selectionSource === 'object' && !Array.isArray(selectionSource)
    && !('currentSelection' in selectionSource)
    && !('provider' in selectionSource) && !('model' in selectionSource)
    && ('selection' in selectionSource || 'attachments' in selectionSource
      || 'getSelection' in selectionSource || 'getAttachments' in selectionSource)) {
    const opts = selectionSource;
    selectionSource = opts.getSelection || opts.selection || null;
    attachmentsSource = opts.getAttachments || opts.attachments || attachments || null;
  }
  if (extra && typeof extra === 'object') {
    if (typeof extra.getSelection === 'function') selectionSource = extra.getSelection;
    if (typeof extra.getAttachments === 'function') attachmentsSource = extra.getAttachments;
  }
  // Tolerate a 4th getter argument as an override for the live selection source.
  if (typeof extra === 'function') selectionSource = extra;

  dshSelectionSource = selectionSource;
  dshAttachmentsSource = attachmentsSource;
  // A new service/selection may point at different attachments: never reuse old refs.
  dshImageCache.clear();
}

function readSelection() {
  const src = dshSelectionSource;
  if (!src) return null;
  try {
    if (typeof src === 'function') return src() || null;
    if (typeof src.getSelection === 'function') return src.getSelection() || null;
    if (typeof src.currentSelection === 'function') return src.currentSelection() || null;
    if (typeof src === 'object') return src;
  } catch {
    return null;
  }
  return null;
}

function readAttachments() {
  const src = dshAttachmentsSource;
  if (!src) return null;
  try {
    if (typeof src === 'function') return src() || null;
    if (typeof src.getAttachments === 'function') return src.getAttachments() || null;
    return src;
  } catch {
    return null;
  }
}

function currentModel(kind) {
  const selection = readSelection();
  return (selection && typeof selection.model === 'string' && selection.model) || ENV_MODELS[kind];
}

/** Current DSH default selection (detached snapshot), or null in standalone mode. */
export function getDshSelection() {
  return readSelection();
}

const BASE_URL = (process.env.LLM_BASE_URL || '').replace(/\/+$/, '');
const API_KEY = process.env.LLM_API_KEY || process.env.ROUTERPLUS_API_KEY || process.env.OPENKODO_API_KEY || '';
// True when the model endpoint is on this machine (Ollama / llama.cpp / vLLM …): no external network needed.
export const LLM_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(BASE_URL);

const LOCAL_URL_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|host\.docker\.internal)(:|\/|$)/i;
const LOCAL_PROVIDER_RE = /(?:^|[-_.\s])(?:local|localhost|ollama|llama(?:\.cpp)?|llamacpp|lmstudio|vllm|sglang)(?:[-_.\s]|$)/i;

/**
 * Whether the model actually in use is local. In DSH mode this follows the live
 * default selection (not the legacy app/.env endpoint): a provider route whose
 * default endpoint is on this machine, or a clearly local provider id/name.
 */
export function isLlmLocal() {
  if (!dshLlm) return LLM_LOCAL;
  const selection = readSelection() || {};
  const provider = typeof selection.provider === 'string' ? selection.provider : '';
  if (selection.local === true) return true;
  if (selection.local === false) return false;
  if (typeof selection.baseURL === 'string') return LOCAL_URL_RE.test(selection.baseURL);
  if (!provider) return false;
  try {
    if (typeof dshLlm.listConfigurableProviders === 'function') {
      const list = dshLlm.listConfigurableProviders() || [];
      const entry = list.find((p) => p && p.provider === provider);
      if (entry) {
        if (typeof entry.defaultBaseURL === 'string' && entry.defaultBaseURL) {
          return LOCAL_URL_RE.test(entry.defaultBaseURL);
        }
        for (const name of entry.baseURLEnv || []) {
          const value = process.env[name];
          if (typeof value === 'string' && value) return LOCAL_URL_RE.test(value);
        }
      }
    }
    let info = null;
    try { info = typeof dshLlm.providerInfo === 'function' ? dshLlm.providerInfo(provider) : null; } catch { /* unknown provider */ }
    if (info && (LOCAL_PROVIDER_RE.test(String(info.id || '')) || LOCAL_PROVIDER_RE.test(String(info.name || '')))) return true;
    if (LOCAL_PROVIDER_RE.test(provider)) return true;
  } catch {
    /* fall through to the safe default */
  }
  return false;
}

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

// A stream that stops producing chunks (provider stall, dead proxy connection, a gateway that
// keeps the socket open) used to burn the whole per-call timeout silently. An idle timeout
// turns that into a fast, retryable failure.
export const DEFAULT_IDLE_TIMEOUT_MS = 45000;

/**
 * Link an outer AbortSignal to a fresh controller + total timeout + idle timeout.
 * Returns { ctl, cleanup, state, touch }: call `touch()` on every received chunk to reset
 * the idle timer. `state.timedOut` / `state.idle` say which limit stopped the call.
 */
function makeController(timeoutMs, outerSignal, idleMs = 0) {
  const ctl = new AbortController();
  const state = { timedOut: false, idle: false };
  let timer = null;
  let idleTimer = null;
  const stop = (why) => {
    if (ctl.signal.aborted) return;
    state[why] = true;
    ctl.abort();
  };
  if (Number.isFinite(timeoutMs) && timeoutMs > 0) timer = setTimeout(() => stop('timedOut'), timeoutMs);
  const touch = () => {
    if (!(idleMs > 0) || ctl.signal.aborted) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => stop('idle'), idleMs);
  };
  touch();
  const onAbort = () => ctl.abort();
  if (outerSignal) {
    if (outerSignal.aborted) ctl.abort();
    else outerSignal.addEventListener('abort', onAbort, { once: true });
  }
  const cleanup = () => {
    if (timer) clearTimeout(timer);
    if (idleTimer) clearTimeout(idleTimer);
    timer = null;
    idleTimer = null;
    if (outerSignal) outerSignal.removeEventListener('abort', onAbort);
  };
  return { ctl, cleanup, state, touch };
}

function idleTimeoutError(model) {
  return new LLMError('LLM stream stalled (no output)', { status: 504, model, body: 'idle_timeout' });
}

function deadlineError(model) {
  return new LLMError('LLM deadline exceeded', { status: 504, model, body: 'deadline' });
}

/** Remaining wall-clock budget for one call, or the plain timeout when there is no deadline. */
function callTimeout(timeoutMs, deadline) {
  const base = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 180000;
  if (!Number.isFinite(deadline)) return base;
  return Math.max(0, Math.min(base, deadline - Date.now()));
}

/** A connection-level failure worth one quick retry (not a model timeout or a 4xx). */
function isTransientNet(e) {
  if (!(e instanceof LLMError)) return false;
  if (e.status && e.status >= 400 && e.status < 500) return false;
  const s = `${e.message || ''} ${e.body || ''} ${e.code || ''} ${e.cause?.code || ''}`;
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|UND_ERR|Connect Timeout|connect timeout|socket hang up|network/i.test(s);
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
  const attachments = readAttachments();
  if (!attachments?.saveImage) {
    throw new LLMError('DSH attachment service is not available; cannot send the photo to the model.', { status: 500 });
  }
  const decoded = decodeImageDataUrl(dataUrl);
  if (!decoded) throw new LLMError('Unsupported image data URL; cannot send the photo to the model.', { status: 400 });

  const digest = createHash('sha256').update(decoded.data).digest('hex');
  const cached = dshImageCache.get(digest);
  if (cached) return cached;

  const ext = decoded.mediaType === 'image/jpeg' ? 'jpg' : decoded.mediaType.split('/')[1];
  const pending = Promise.resolve()
    .then(() => attachments.saveImage({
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
const EFFORT_PRIORITY = ['off', 'none', 'low', 'medium', 'high', 'max'];

function lowestEffort(ids) {
  for (const effort of EFFORT_PRIORITY) if (ids.includes(effort)) return effort;
  return ids[0];
}

async function dshReasoningEffort(requested, provider, model, fallback, signal) {
  if (!requested) return fallback;
  const raw = String(requested).toLowerCase();
  const want = EFFORT_ALIASES[raw] || raw;
  try {
    const info = dshLlm?.resolveModelInfo
      ? await raceAbort(dshLlm.resolveModelInfo(provider, model, signal), signal)
      : null;
    const ids = (info?.reasoning?.efforts || []).map((e) => e?.id).filter(Boolean);
    if (!ids.length) return undefined; // the model does not expose reasoning effort controls
    if (want === 'off') {
      if (ids.includes('off')) return 'off';
      if (ids.includes('none')) return 'none';
      return lowestEffort(ids); // least available effort, never an arbitrary ids[0]
    }
    if (ids.includes(want)) return want;
    if (fallback && ids.includes(fallback)) return fallback;
    return lowestEffort(ids);
  } catch (e) {
    if (signal?.aborted || isAbortError(e)) throw abortError();
    return fallback;
  }
}

/** Race a promise against an AbortSignal so a stuck provider call cannot outlive its timeout. */
function raceAbort(promise, signal) {
  if (!signal) return Promise.resolve(promise);
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (err) => { signal.removeEventListener('abort', onAbort); reject(err); },
    );
  });
}

/** Read the next chunk, but stop waiting as soon as the signal aborts. */
function nextWithAbort(iterator, signal) {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    let pending;
    try { pending = iterator.next(); } catch (e) {
      signal.removeEventListener('abort', onAbort);
      reject(e);
      return;
    }
    Promise.resolve(pending).then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (err) => { signal.removeEventListener('abort', onAbort); reject(err); },
    );
  });
}

async function dshStream(opts, onDelta) {
  if (!dshLlm) throw new LLMError('DSH LLM service is not available');
  // Read the live default selection on every request: DSH saves model switches
  // without restarting the plugin. In DSH mode the live selection model wins over
  // opts.model so a provider/model pair can never be mixed across a mid-flight switch.
  const selection = readSelection() || {};
  const provider = selection.provider;
  const model = (typeof selection.model === 'string' && selection.model) || opts.model;
  if (!provider || !model) throw new LLMError('DSH default model is not configured');
  if (opts.signal?.aborted) throw abortError();

  const timeoutMs = callTimeout(opts.timeoutMs, opts.deadline);
  if (timeoutMs <= 0) throw deadlineError(model);
  const idleMs = Number.isFinite(opts.idleTimeoutMs) && opts.idleTimeoutMs > 0 ? opts.idleTimeoutMs : DEFAULT_IDLE_TIMEOUT_MS;
  const { ctl, cleanup, state, touch } = makeController(timeoutMs, opts.signal, idleMs);
  let iterator = null;
  const startedAt = Date.now();
  try {
    const reasoningEffort = await dshReasoningEffort(
      opts.extra?.reasoning_effort, provider, model, selection.reasoningEffort, ctl.signal,
    );
    touch();
    const messages = await raceAbort(toDshMessages(opts.messages, provider, model), ctl.signal);
    touch();
    if (ctl.signal.aborted) throw abortError();

    const assembler = new BlockAssembler();
    debugLog('llm', `start provider=${provider} model=${model} effort=${reasoningEffort ?? '(default)'} msgs=${messages.length} maxTokens=${opts.maxTokens} timeout=${Math.round(timeoutMs)} idle=${idleMs}`);
    const stream = dshLlm.stream({
      provider,
      model,
      messages,
      temperature: opts.temperature,
      maxTokens: opts.maxTokens,
      signal: ctl.signal,
      ...(reasoningEffort ? { reasoningEffort } : {}),
    });
    iterator = stream[Symbol.asyncIterator]();

    let full = '';
    const counts = {};
    for (;;) {
      const next = await nextWithAbort(iterator, ctl.signal);
      if (next.done) break;
      touch();
      const chunk = next.value;
      counts[chunk.type] = (counts[chunk.type] || 0) + 1;
      assembler.push(chunk);
      if (chunk.type === 'text-delta') {
        full += chunk.text;
        onDelta?.(chunk.text, full);
      }
    }

    if (opts.signal?.aborted) throw abortError();
    if (state.idle) throw idleTimeoutError(model);
    if (state.timedOut) throw new LLMError('LLM request timed out', { status: 504, model });

    const finish = assembler.finish;
    if (finish.kind === 'error' || finish.kind === 'aborted') {
      const failure = finish.failure;
      debugLog('llm', `finish=${finish.kind} failure=${failure?.code || ''} status=${failure?.status || 0} elapsed=${Date.now() - startedAt}ms chunks=${JSON.stringify(counts)}`);
      throw new LLMError(failure?.message || 'DSH LLM call failed', {
        status: failure?.status,
        body: failure?.message,
        model,
      });
    }

    const blocks = assembler.blocks();
    const content = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const reasoning = blocks.filter((b) => b.type === 'reasoning').map((b) => b.text).join('');
    debugLog('llm', `done finish=${finish.kind} chars=${content.length} reasoningChars=${reasoning.length} elapsed=${Date.now() - startedAt}ms chunks=${JSON.stringify(counts)}`);
    if (!content && finish.kind === 'max-tokens') {
      throw new LLMError('LLM output truncated before any content (max_tokens too small?)', { model });
    }
    return { content, reasoning, usage: assembler.usage || {}, model, finishReason: finish.kind };
  } catch (e) {
    if (opts.signal?.aborted) { debugLog('llm', `aborted by caller elapsed=${Date.now() - startedAt}ms`); throw abortError(); }
    if (state.idle) { debugLog('llm', `idle-timeout after ${Date.now() - startedAt}ms`); throw idleTimeoutError(model); }
    if (state.timedOut) { debugLog('llm', `timeout after ${Date.now() - startedAt}ms`); throw new LLMError('LLM request timed out', { status: 504, model }); }
    if (e instanceof LLMError) { debugLog('llm', `error ${errLine(e)} elapsed=${Date.now() - startedAt}ms`); throw e; }
    if (isAbortError(e)) { debugLog('llm', `abort-error elapsed=${Date.now() - startedAt}ms`); throw abortError(); }
    debugLog('llm', `throw ${errLine(e)} elapsed=${Date.now() - startedAt}ms`);
    throw e;
  } finally {
    cleanup();
    // Best-effort close; never await it, or a provider that ignores the abort would
    // keep the caller (and DELETE) waiting forever.
    if (iterator && typeof iterator.return === 'function') {
      try { Promise.resolve(iterator.return()).catch(() => {}); } catch { /* already closed */ }
    }
  }
}

/**
 * One chat completion call.
 *
 * A call is bounded twice: `timeoutMs` per request and an optional absolute `deadline`
 * (epoch ms) for the whole caller — a retry with a bigger token budget never runs past it.
 * `onDelta(text, fullText)` receives streamed text in DSH mode so a UI can show progress.
 *
 * @param {object} opts
 * @param {string} opts.model
 * @param {Array} opts.messages
 * @param {number} [opts.temperature]
 * @param {number} [opts.maxTokens]
 * @param {boolean} [opts.json]
 * @param {number} [opts.timeoutMs]
 * @param {number} [opts.idleTimeoutMs]
 * @param {number} [opts.deadline] absolute epoch ms; no request (or retry) starts after it
 * @param {AbortSignal} [opts.signal]
 * @param {object} [opts.extra]
 * @param {(delta: string, full: string) => void} [opts.onDelta]
 */
export async function chat(opts) {
  const deadline = Number.isFinite(opts.deadline) ? opts.deadline : Infinity;
  const total = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : 180000;
  // DSH caps one reply by the model's output window (≤ 32768 tokens); asking for more is
  // pointless, and a budget bump only helps when the request was below that cap.
  const CAP = 32000;
  const canRetry = () => (deadline - Date.now()) > 15000;
  if (dshLlm) {
    let budget = opts.maxTokens || 8000;
    let bumps = 0;
    let netRetries = 0;
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw deadlineError(opts.model);
      try {
        const out = await dshStream({ ...opts, timeoutMs: Math.min(total, remaining), maxTokens: budget }, opts.onDelta);
        if (out.finishReason === 'max-tokens') {
          if (bumps < 2 && budget < CAP && canRetry()) { bumps += 1; budget = Math.min(budget * 3, CAP); continue; }
          throw new LLMError('LLM output truncated (budget exhausted)', { model: readSelection()?.model || opts.model });
        }
        return out;
      } catch (e) {
        if (e instanceof LLMError && /truncated before any content/.test(e.message) && bumps < 2 && budget < CAP && canRetry()) {
          // The reply was cut off before any answer text (e.g. a thinking model spent the
          // whole budget on hidden reasoning): give the retry the full output window in one
          // step instead of climbing 6k → 18k → 32k with a fresh request each time.
          bumps += 1;
          budget = CAP;
          continue;
        }
        // A dropped connection / connect timeout is worth one quick retry while time remains.
        if (netRetries < 1 && isTransientNet(e) && canRetry()) {
          netRetries += 1;
          debugLog('llm', `transient network error, retrying once: ${errLine(e)}`);
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        throw e;
      }
    }
  }
  let budget = opts.maxTokens || 8000;
  for (let bump = 0; bump < 3; bump++) {
    if (deadline - Date.now() <= 0) throw deadlineError(opts.model);
    try {
      const out = await chatOnce({ ...opts, maxTokens: budget, timeoutMs: Math.min(total, Math.max(0, deadline - Date.now())) });
      if (out.content) opts.onDelta?.(out.content, out.content);
      return out;
    } catch (e) {
      // reasoning models can spend the whole budget on hidden reasoning: retry with a bigger budget
      if (e instanceof LLMError && /truncated before any content/.test(e.message) && bump < 2 && budget < CAP && canRetry()) {
        budget = CAP;
        continue;
      }
      throw e;
    }
  }
  throw new LLMError('LLM output truncated (budget exhausted)');
}

async function chatOnce({ model, messages, temperature = 0.4, maxTokens = 8000, json = false, timeoutMs = 180000, retries = 3, extra = {}, signal }) {
  if (!BASE_URL || !API_KEY) throw new LLMError('LLM endpoint is not configured (.env: LLM_BASE_URL / LLM_API_KEY)');
  if (signal?.aborted) throw abortError();
  if (!(timeoutMs > 0)) throw deadlineError(model);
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
export async function chatStream({ model, messages, temperature = 0.4, maxTokens = 4000, json = false, timeoutMs = 120000, retries = 1, extra = {}, signal, onDelta, deadline, idleTimeoutMs }) {
  if (dshLlm) return dshStream({ model, messages, temperature, maxTokens, signal, extra, timeoutMs, deadline, idleTimeoutMs }, onDelta);
  if (!BASE_URL || !API_KEY) throw new LLMError('LLM endpoint is not configured (.env: LLM_BASE_URL / LLM_API_KEY)');
  if (signal?.aborted) throw abortError();
  const body = { model, messages, temperature, max_tokens: maxTokens, stream: true, ...extra };
  if (json) body.response_format = { type: 'json_object' };

  let lastErr;
  for (let attempt = 0; attempt < Math.max(1, retries); attempt++) {
    const left = callTimeout(timeoutMs, deadline);
    if (left <= 0) throw deadlineError(model);
    const idleMs = Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0 ? idleTimeoutMs : DEFAULT_IDLE_TIMEOUT_MS;
    const { ctl, cleanup, state, touch } = makeController(left, signal, idleMs);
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
        touch();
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
      if (state.idle) lastErr = idleTimeoutError(model);
      else lastErr = state.timedOut ? new LLMError('LLM request timed out', { status: 504, model }) : e;
      if (e instanceof LLMError && e.status && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408) throw e;
      if (attempt < retries - 1) await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw lastErr || new LLMError('LLM stream failed');
}

/**
 * Extract a JSON object/array from a model reply that may be fenced or chatty.
 *
 * Models frequently emit JSON with raw newlines/tabs inside string literals, a trailing comma
 * before a closing brace, or a "<think>" block in front. These repair passes make the reply
 * usable instead of throwing the whole lesson away.
 */
function repairJsonText(s) {
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) { out += ch; esc = false; continue; }
      if (ch === '\\') { out += ch; esc = true; continue; }
      if (ch === '"') {
        // A quote ends the string only when a structural character follows (`,` `}` `]` `:` or
        // end of input). Anything else is a raw quote inside the text — escape it.
        let j = i + 1;
        while (j < s.length && /\s/.test(s[j])) j++;
        const nx = s[j];
        if (nx === undefined || nx === ',' || nx === '}' || nx === ']' || nx === ':') { inStr = false; out += ch; continue; }
        out += '\\"';
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        out += ch === '\n' ? '\\n' : ch === '\r' ? '\\r' : ch === '\t' ? '\\t' : `\\u${code.toString(16).padStart(4, '0')}`;
        continue;
      }
      out += ch;
      continue;
    }
    if (ch === '"') { inStr = true; out += ch; continue; }
    if (ch === ',') {
      // Drop a trailing comma: only whitespace between it and the closing brace/bracket.
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j])) j++;
      if (s[j] === '}' || s[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

/** Append the closing brackets for containers left open at the end of a cut-off reply. */
function closeOpenContainers(s) {
  const stack = [];
  let inStr = false;
  let esc = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if (ch === '}' || ch === ']') { if (stack[stack.length - 1] === ch) stack.pop(); }
  }
  if (!stack.length && !inStr) return s;
  let out = s.replace(/[\s,]+$/, '');
  if (inStr) out += '"';
  return out + stack.reverse().join('');
}

export function extractJson(text) {
  if (typeof text !== 'string') throw new Error('extractJson: not a string');
  let s = text.trim();
  s = s.replace(/<(think(?:ing)?|reasoning)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '').trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  let firstErr = null;
  const attempt = (candidate) => {
    try { return { ok: true, value: JSON.parse(candidate) }; }
    catch (e) { if (!firstErr) firstErr = e; return { ok: false }; }
  };
  let r = attempt(s);
  if (r.ok) return r.value;
  r = attempt(repairJsonText(s));
  if (r.ok) return r.value;
  // A reply cut off (or missing a closing brace) can be completed by closing open containers.
  r = attempt(closeOpenContainers(repairJsonText(s)));
  if (r.ok) return r.value;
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
          r = attempt(candidate);
          if (r.ok) return r.value;
          r = attempt(repairJsonText(candidate));
          if (r.ok) return r.value;
          break;
        }
      }
    }
  }
  const why = firstErr ? String(firstErr.message || firstErr).slice(0, 160) : '';
  throw new Error(`extractJson: no valid JSON found${why ? ` (${why})` : ''}`);
}

export async function chatJson(opts) {
  const out = await chat({ ...opts, json: true });
  try {
    return { ...out, json: extractJson(out.content) };
  } catch (e) {
    if (isAbortError(e)) throw e;
    debugLog('json', `parse-failed finish=${out.finishReason || ''} chars=${String(out.content || '').length} reason=${String(e.message || e).slice(0, 160)} tail=${JSON.stringify(String(out.content || '').slice(-120))}`);
    const out2 = await chat({
      ...opts,
      json: false,
      messages: [...opts.messages, { role: 'assistant', content: out.content }, { role: 'user', content: 'Your previous reply was not valid JSON. Reply again with ONLY the JSON object, no prose, no code fences.' }],
    });
    try {
      return { ...out2, json: extractJson(out2.content) };
    } catch (e2) {
      debugLog('json', `parse-failed(repair) finish=${out2.finishReason || ''} chars=${String(out2.content || '').length} reason=${String(e2.message || e2).slice(0, 160)} tail=${JSON.stringify(String(out2.content || '').slice(-120))}`);
      throw e2;
    }
  }
}

export function llmConfigured() {
  return Boolean(dshLlm) || Boolean(BASE_URL && API_KEY);
}
