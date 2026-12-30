// 开窍 KaiQiao — API-only handler, mounted by the DSH plugin.

import { llmConfigured, isLlmLocal, MODELS, chat } from './llm.mjs';
import { planLesson, generateLesson, PLAN_DEADLINE_MS } from './pipeline/planner.mjs';
import { tutorReply } from './pipeline/tutor.mjs';
import { quickTriage, checkHomework, HOMEWORK_DEADLINE_MS } from './pipeline/triage.mjs';
import { gradeAnswers, summarize, quizQuestions } from './pipeline/assess.mjs';
import { createSession, getSession, saveSession, listSessions, deleteSession, cleanupInvalidSessions, isValidSession, isSessionDeleted, markSessionDeleted } from './store.mjs';
import { publicError, publicErrorForCode, logError, isAbort } from './errors.mjs';
import { listLibrary, matchLibrary, normalizeQuestion } from './library.mjs';
import { createRelay, getRelay, closeRelay } from './relay.mjs';
import { generateDemo, checkDemoHtml, MAX_DEMO_HTML, DEMO_DEADLINE_MS } from './pipeline/demo.mjs';
import { debugLog } from './debug.mjs';

const routes = [];
function get(path, handler) { routes.push({ method: 'GET', path, handler }); }
function post(path, handler) { routes.push({ method: 'POST', path, handler }); }
function del(path, handler) { routes.push({ method: 'DELETE', path, handler }); }

const MAX_INPUT = 20000;
const MAX_MESSAGE = 8000;
const MAX_IMAGE = 12 * 1024 * 1024;
const MAX_HINT = 500;
const MAX_LEARNER_ID = 64;
const MAX_ANSWER_VALUE = 2000;
const MAX_ANSWERS_BYTES = 32 * 1024;
const SELFTEST_MIN_INTERVAL_MS = 10000;
const IMAGE_RE = /^data:image\/(png|jpe?g|webp|gif);base64,/i;
function badImage(value) {
  return value !== undefined && (typeof value !== 'string' || !IMAGE_RE.test(value) || value.length > MAX_IMAGE);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseHint(value) {
  if (value === undefined || value === null) return { ok: true, value: '' };
  if (typeof value !== 'string') return { ok: false, code: 'bad_hint' };
  const text = value.trim();
  if (text.length > MAX_HINT) return { ok: false, code: 'hint_too_long' };
  return { ok: true, value: text };
}

function parseLearnerId(value) {
  if (value === undefined || value === null || value === '') return { ok: true, value: 'default' };
  if (typeof value !== 'string') return { ok: false };
  const text = value.trim();
  if (!text) return { ok: true, value: 'default' };
  if (text.length > MAX_LEARNER_ID || /[\u0000-\u001f\u007f]/.test(text)) return { ok: false };
  return { ok: true, value: text };
}

/** varValues may only name the lesson's own controls and hold finite numbers. */
function parseVarValues(spec, value) {
  if (value === undefined || value === null) return { ok: true, value: {} };
  if (!isPlainObject(value)) return { ok: false };
  const allowed = new Set((spec?.contract?.vars || []).map((v) => (v && typeof v.id === 'string' ? v.id : null)).filter(Boolean));
  const entries = Object.entries(value);
  if (entries.length > allowed.size) return { ok: false };
  const out = {};
  for (const [key, raw] of entries) {
    if (!allowed.has(key)) return { ok: false };
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return { ok: false };
    out[key] = raw;
  }
  return { ok: true, value: out };
}

/** answers may only name this lesson's quiz questions; size is bounded per value and in total. */
function parseAnswers(spec, value) {
  if (value === undefined || value === null) return { ok: true, value: {} };
  if (!isPlainObject(value)) return { ok: false, code: 'bad_answers' };
  const allowed = new Set(quizQuestions(spec).map((q) => String(q.id)));
  const entries = Object.entries(value);
  if (entries.length > allowed.size) return { ok: false, code: 'bad_answers' };
  for (const [key, raw] of entries) {
    if (!allowed.has(key)) return { ok: false, code: 'bad_answers' };
    if (typeof raw !== 'string' && typeof raw !== 'number') return { ok: false, code: 'bad_answers' };
    if (String(raw).length > MAX_ANSWER_VALUE) return { ok: false, code: 'bad_answers' };
  }
  let bytes = 0;
  try { bytes = Buffer.byteLength(JSON.stringify(value), 'utf8'); } catch { return { ok: false, code: 'bad_answers' }; }
  if (bytes > MAX_ANSWERS_BYTES) return { ok: false, code: 'answers_too_large' };
  return { ok: true, value };
}

// ---------- speed: instant cache of already-generated lessons ----------
const lessonCache = new Map(); // normalized question + level -> session id
function cacheKey(text, visualize = true) { return (visualize === false ? 't:' : 'v:') + normalizeQuestion(text); }
function rememberLesson(session) {
  if (session?.input && session?.spec) lessonCache.set(cacheKey(session.input, session.visualize !== false), session.id);
}
function rebuildLessonCache() {
  lessonCache.clear();
  for (const item of listSessions(500)) {
    if (item.kind !== 'lesson' || !item.input) continue;
    const s = getSession(item.id);
    if (isValidSession(s)) rememberLesson(s);
  }
}

/**
 * A session belongs to a bundled lesson only when it explicitly says so: an exact
 * templateId, or a legacy instant copy marked instant===true. A user-generated
 * lesson that merely happens to share the title is never matched, reused or deleted.
 */
function isLibrarySession(s, lib) {
  if (!s || s.kind !== 'lesson') return false;
  if (s.templateId) return s.templateId === lib.id;
  return s.instant === true && s.title === lib.title;
}

function templateScore(s) {
  return (s.assessment?.graded ? 100 : 0) + (s.messages?.length || 0) * 2;
}

/** A bundled lesson should have one home in the course tray: reuse the best existing copy. */
function findExistingTemplateSession(lib) {
  let best = null; let bestScore = -1;
  for (const item of listSessions(500)) {
    if (item.kind !== 'lesson') continue;
    if (item.templateId && item.templateId !== lib.id) continue;
    const s = getSession(item.id);
    if (!isValidSession(s) || !isLibrarySession(s, lib)) continue;
    const score = templateScore(s);
    if (score > bestScore || (score === bestScore && best && s.updatedAt > best.updatedAt)) { best = s; bestScore = score; }
  }
  return best;
}

/** Remove empty duplicate copies created by clicking a bundled lesson more than once. */
function cleanupDuplicateLibrarySessions() {
  let removed = 0;
  for (const lib of listLibrary()) {
    const full = listSessions(500)
      .filter((x) => x.kind === 'lesson')
      .map((x) => getSession(x.id))
      .filter((s) => isValidSession(s) && isLibrarySession(s, lib));
    if (full.length < 2) continue;
    full.sort((a, b) => templateScore(b) - templateScore(a) || (a.updatedAt < b.updatedAt ? 1 : -1));
    for (const extra of full.slice(1)) {
      const untouched = !extra.assessment?.graded && !(extra.messages?.length);
      if (untouched) { deleteSession(extra.id); removed++; }
    }
  }
  return removed;
}

/** Abort upstream work if the browser goes away (cancel button, tab closed). */
function abortOnClose(res) {
  const ctl = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ctl.abort(); });
  return ctl;
}

// In-flight tutor requests per session. DELETE aborts and waits for them; the
// store's tombstone (store.mjs) stops a late save from recreating a deleted session.
const inflight = new Map(); // session id -> Set<{ ctl, done }>

function cancelledError() {
  const e = new Error('The operation was aborted');
  e.name = 'AbortError';
  return e;
}
function registerInflight(id, ctl) {
  let set = inflight.get(id);
  if (!set) { set = new Set(); inflight.set(id, set); }
  let release;
  const done = new Promise((resolve) => { release = resolve; });
  const entry = { ctl, done };
  set.add(entry);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    set.delete(entry);
    if (!set.size) inflight.delete(id);
    release();
  };
}
function deleteWaitMs() {
  const n = Number(process.env.KAIQIAO_DELETE_WAIT_MS);
  return Number.isFinite(n) && n >= 10 ? Math.min(n, 30000) : 3000;
}
async function abortInflight(id) {
  const set = inflight.get(id);
  if (!set || !set.size) return;
  const entries = [...set];
  for (const entry of entries) { try { entry.ctl.abort(); } catch { /* already gone */ } }
  const waitMs = deleteWaitMs();
  await Promise.all(entries.map((entry) => new Promise((resolve) => {
    const timer = setTimeout(resolve, waitMs);
    timer.unref?.();
    entry.done.then(() => { clearTimeout(timer); resolve(); });
  })));
}
/** Save only if the session still exists and the request was not cancelled. */
function saveIfAlive(session, signal) {
  if (signal?.aborted || isSessionDeleted(session.id)) return false;
  saveSession(session);
  return true;
}

function ndjson(res) {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  return (obj) => { try { if (!res.writableEnded) res.write(JSON.stringify(obj) + '\n'); } catch { /* client gone */ } };
}

function envMs(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 1000 ? n : fallback;
}
/** Wall clock for one lesson request (all model calls included). */
export function lessonDeadlineMs() { return envMs('KAIQIAO_LESSON_DEADLINE_MS', PLAN_DEADLINE_MS); }
/** Wall clock for one demo request. */
export function demoDeadlineMs() { return envMs('KAIQIAO_DEMO_DEADLINE_MS', DEMO_DEADLINE_MS); }
/** Wall clock for one homework check. */
export function homeworkDeadlineMs() { return envMs('KAIQIAO_HOMEWORK_DEADLINE_MS', HOMEWORK_DEADLINE_MS); }

/**
 * Last-resort stop for a streaming response: whatever the pipeline is doing, the browser
 * gets a terminal error event and the response ends at the deadline. Closing the response
 * also aborts the in-flight model call (abortOnClose). Cleared when the response finishes.
 */
function deadlineGuard(res, send, ms, code = 'llm_timeout') {
  const timer = setTimeout(() => {
    try { send({ error: publicErrorForCode(code) }); } catch { /* client gone */ }
    try { if (!res.writableEnded) res.end(); } catch { /* closed */ }
  }, Math.max(1000, ms));
  timer.unref?.();
  const clear = () => clearTimeout(timer);
  res.once('close', clear);
  res.once('finish', clear);
  return clear;
}

// ---------- health / library ----------
get('/api/kaiqiao/health', (req, res) => {
  res.json({
    ok: true,
    llmConfigured: llmConfigured(),
    llmLocal: isLlmLocal(),
    models: { architect: MODELS.architect, tutor: MODELS.tutor, vision: MODELS.vision },
    instantLessons: listLibrary().length,
    time: new Date().toISOString(),
  });
});
get('/api/kaiqiao/library', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({ items: listLibrary() });
});

// ---------- phone camera relay ----------
post('/api/kaiqiao/relay', async (req, res) => {
  try {
    const r = await createRelay();
    res.json({ ok: true, token: r.token, url: r.url, qr: r.qr, expiresAt: r.expiresAt });
  } catch (e) {
    logError('relay', e);
    const code = e?.code || 'relay_failed';
    res.status(503).json({
      ok: false,
      code,
      error: code === 'no_lan'
        ? '没找到可用的局域网地址，请确认电脑和手机在同一 Wi-Fi，或改用「选择图片文件」。'
        : '手机拍照服务没有启动成功，请再试一次，或改用「选择图片文件」。',
    });
  }
});
get('/api/kaiqiao/relay/:token', (req, res) => {
  const r = getRelay(req.params.token);
  if (!r) return res.status(404).json({ ok: false, code: 'relay_expired', error: '二维码已过期，请在电脑上重新生成。' });
  if (r.state === 'sent' && r.photo) {
    const imageDataUrl = r.photo;
    r.photo = null;
    r.state = 'claimed';
    return res.json({ ok: true, state: 'claimed', imageDataUrl });
  }
  res.json({ ok: true, state: r.state, expiresAt: r.expiresAt });
});
del('/api/kaiqiao/relay/:token', (req, res) => {
  closeRelay(req.params.token);
  res.json({ ok: true });
});

// ---------- create lesson (instant library/cache → streaming NDJSON progress) ----------
post('/api/kaiqiao/lesson', async (req, res) => {
  // alt/previousSpec were never implemented and are no longer read; legacy clients may
  // still send them and they are ignored rather than treated as a reason to skip instant lessons.
  const { input, imageDataUrl, hint, learnerId, visualize: vizIn } = req.body || {};
  const visualize = vizIn !== false;
  const text = String(input || '').trim();
  if (!text && !imageDataUrl) {
    return res.status(400).json({ error: '请先写下一个问题，或上传一张题目照片。', code: 'empty_input' });
  }
  if (text.length > MAX_INPUT) {
    return res.status(400).json({ error: `题目太长了，请精简到 ${MAX_INPUT} 字以内。`, code: 'input_too_long' });
  }
  if (badImage(imageDataUrl)) {
    return res.status(400).json({ error: '图片格式不支持或太大了，请换一张 JPG/PNG/WebP 照片。', code: 'bad_image' });
  }
  const parsedHint = parseHint(hint);
  if (!parsedHint.ok) {
    return res.status(400).json({
      error: parsedHint.code === 'hint_too_long' ? `补充说明太长了，请精简到 ${MAX_HINT} 字以内。` : '补充说明格式不对。',
      code: parsedHint.code,
    });
  }
  const parsedLearner = parseLearnerId(learnerId);
  if (!parsedLearner.ok) {
    return res.status(400).json({ error: `学习者标识必须是 ${MAX_LEARNER_ID} 字以内的短字符串。`, code: 'bad_learner_id' });
  }
  const hintText = parsedHint.value;
  const learner = parsedLearner.value;
  const send = ndjson(res);

  // 1) Instant path: bundled verified lesson (no network, no waiting).
  if (text && !imageDataUrl && !hintText && visualize !== false) {
    const lib = matchLibrary(text);
    if (lib) {
      send({ stage: 'instant', detail: '已找到现成的互动课' });
      const existing = findExistingTemplateSession(lib);
      if (existing) {
        send({ done: true, kind: 'lesson', session: existing, instant: true, cached: true });
        return res.end();
      }
      const spec = JSON.parse(JSON.stringify(lib.spec));
      spec.assessment = (spec.assessment || []).filter((q) => q.type !== 'predict');
      const session = createSession({
        kind: 'lesson', title: lib.title, input: text, learnerId: learner, templateId: lib.id,
        spec, verification: lib.verification, messages: [], instant: true,
      });
      rememberLesson(session);
      send({ done: true, kind: 'lesson', session, instant: true });
      return res.end();
    }
    // 2) Instant cache: exactly the same question was generated before.
    const cid = lessonCache.get(cacheKey(text));
    const cached = cid ? getSession(cid) : null;
    if (isValidSession(cached)) {
      send({ stage: 'instant', detail: '已找到你之前学过的这节课' });
      send({ done: true, kind: 'lesson', session: cached, instant: true, cached: true });
      return res.end();
    }
  }

  const ctl = abortOnClose(res);
  const t0 = Date.now();
  const deadline = t0 + lessonDeadlineMs();
  deadlineGuard(res, send, deadline - Date.now() + 4000);
  try {
    // 3) Obvious small talk never reaches a model.
    const quick = quickTriage({ input: text, imageDataUrl });
    if (quick) {
      send({ done: true, kind: 'none', message: quick.note });
      return res.end();
    }

    send({ stage: 'read', detail: imageDataUrl ? '正在看清照片里的题目…' : '正在读懂你的问题…' });
    const planned = await planLesson({
      input: text, imageDataUrl, visualize, hint: hintText || undefined, signal: ctl.signal, deadline,
      onStage: (stage, detail) => send({ stage, detail }),
      onLive: (live) => send({ live }),
    });
    debugLog('lesson', `planned kind=${planned.kind}${planned.errorCode ? ` code=${planned.errorCode}` : ''}${planned.detail ? ` detail=${planned.detail.join(' / ').slice(0, 200)}` : ''} elapsed=${Date.now() - t0}ms`);
    if (ctl.signal.aborted) { try { res.end(); } catch { /* closed */ } return; }
    if (planned.kind === 'none') {
      send({ done: true, kind: 'none', message: planned.note || '这张图/这段话里没有看到可以学习的题目。换一张清晰的，或者直接打字告诉我。' });
      return res.end();
    }
    if (planned.kind === 'homework') {
      send({ stage: 'check', detail: '正在一道一道检查…' });
      const homework = await checkHomework({
        input: text, imageDataUrl, questions: planned.questions, signal: ctl.signal,
        deadline: Math.min(deadline, Date.now() + homeworkDeadlineMs()),
      });
      if (ctl.signal.aborted) { try { res.end(); } catch { /* closed */ } return; }
      const session = createSession({
        kind: 'homework', title: homework.title || '作业检查', subject: homework.subject || '', input: text,
        hasImage: Boolean(imageDataUrl), learnerId: learner, homework, messages: [],
      });
      send({ done: true, kind: 'homework', sessionId: session.id, session });
      return res.end();
    }
    if (planned.kind !== 'lesson' || !planned.spec) {
      send({ error: publicErrorForCode(planned.errorCode || 'generation_failed') });
      return res.end();
    }
    if (ctl.signal.aborted) { try { res.end(); } catch { /* closed */ } return; }
    const session = createSession({
      kind: 'lesson', title: planned.spec.meta?.title || '互动课', input: text, visualize,
      hasImage: Boolean(imageDataUrl), learnerId: learner, spec: planned.spec, verification: planned.verification, messages: [],
    });
    if (text) rememberLesson(session);
    send({ done: true, kind: 'lesson', sessionId: session.id, session });
    return res.end();
  } catch (e) {
    if (isAbort(e) || ctl.signal.aborted) { try { res.end(); } catch { /* closed */ } return; }
    logError('lesson', e);
    send({ error: publicError(e) });
    try { res.end(); } catch { /* closed */ }
  }
});

// ---------- problem -> interactive HTML demo (sandboxed on the client) ----------
post('/api/kaiqiao/demo', async (req, res) => {
  const { input, imageDataUrl, request, previousHtml, learnerId } = req.body || {};
  const text = String(input || '').trim();
  if (!text && !imageDataUrl) {
    return res.status(400).json({ error: '请先写下一个问题，或上传一张题目照片。', code: 'empty_input' });
  }
  if (text.length > MAX_INPUT) {
    return res.status(400).json({ error: `题目太长了，请精简到 ${MAX_INPUT} 字以内。`, code: 'input_too_long' });
  }
  if (badImage(imageDataUrl)) {
    return res.status(400).json({ error: '图片格式不支持或太大了，请换一张 JPG/PNG/WebP 照片。', code: 'bad_image' });
  }
  const reqText = String(request || '').trim();
  if (reqText.length > 2000) {
    return res.status(400).json({ error: '修改要求太长了，请精简到 2000 字以内。', code: 'request_too_long' });
  }
  let previous = '';
  if (previousHtml !== undefined && previousHtml !== null && previousHtml !== '') {
    if (typeof previousHtml !== 'string' || previousHtml.length > MAX_DEMO_HTML) {
      return res.status(400).json({ error: '上一版演示内容无效或太大了。', code: 'bad_previous' });
    }
    if (checkDemoHtml(previousHtml).length) {
      return res.status(400).json({ error: '上一版演示没有通过安全检查，请重新生成。', code: 'bad_previous' });
    }
    previous = previousHtml;
  }
  const parsedLearner = parseLearnerId(learnerId);
  if (!parsedLearner.ok) {
    return res.status(400).json({ error: `学习者标识必须是 ${MAX_LEARNER_ID} 字以内的短字符串。`, code: 'bad_learner_id' });
  }
  const send = ndjson(res);
  const ctl = abortOnClose(res);
  const t0 = Date.now();
  const deadline = t0 + demoDeadlineMs();
  deadlineGuard(res, send, deadline - Date.now() + 4000);
  try {
    send({ stage: 'read', detail: imageDataUrl ? '正在看清照片里的题目…' : '正在读懂你的问题…' });
    const out = await generateDemo({
      input: text, imageDataUrl, request: reqText, previousHtml: previous, signal: ctl.signal, deadline,
      onStage: (stage, detail) => send({ stage, detail }),
      onLive: (live) => send({ live }),
    });
    debugLog('demo', `generated kind=${out.kind}${out.errorCode ? ` code=${out.errorCode}` : ''} elapsed=${Date.now() - t0}ms`);
    if (ctl.signal.aborted) { try { res.end(); } catch { /* closed */ } return; }
    if (out.kind !== 'demo') {
      const err = publicErrorForCode(out.errorCode || 'generation_failed');
      const message = out.errorCode === 'generation_failed' ? '这次没能生成互动演示。你的问题还在，再试一次吧。' : err.message;
      send({ error: { ...err, message } });
      return res.end();
    }
    const d = out.demo;
    const session = createSession({
      kind: 'demo', title: d.title || '互动演示', input: text || d.question || d.title,
      hasImage: Boolean(imageDataUrl), learnerId: parsedLearner.value,
      spec: {
        meta: { title: d.title, subject: d.subject, summary: d.summary, domain: 'other', question: d.question || text },
        experience: { kind: 'demo', html: d.html, title: d.title },
        contract: { vars: [] }, solution: { answer: '', steps: [] },
        tutor: { opening: '', followups: [] }, assessment: [],
      },
      verification: out.verification, messages: [],
    });
    send({ done: true, kind: 'demo', sessionId: session.id, session });
    return res.end();
  } catch (e) {
    if (isAbort(e) || ctl.signal.aborted) { try { res.end(); } catch { /* closed */ } return; }
    logError('demo', e);
    send({ error: publicError(e) });
    try { res.end(); } catch { /* closed */ }
  }
});

// ---------- follow-up question (streaming by default for the app; plain JSON for API callers) ----------
async function runTutor({ session, message, varValues, stream, send, signal }) {
  const history = session.messages.slice(-12).map((m) => ({ role: m.role, content: m.content }));
  let quizSummary = '';
  if (session.assessment?.graded && session.assessment.summary) {
    const sm = session.assessment.summary;
    quizSummary = `答对 ${sm.correctCount}/${sm.total} 题${sm.unanswered ? `，${sm.unanswered} 题未作答` : ''}${sm.misconceptionHits?.length ? '；暴露的误解：' + sm.misconceptionHits.map((m) => m.text).join('；') : '；没有命中常见误解'}`;
  }
  const out = await tutorReply({
    design: session.spec, varValues: varValues || {}, history, message, quizSummary, signal,
    onDelta: (text) => { if (stream) send({ type: 'delta', text }); },
  });
  // A cancelled request, or a session deleted while the model was thinking, must not
  // append messages or write the file back.
  if (signal?.aborted || isSessionDeleted(session.id)) throw cancelledError();
  session.messages.push({ role: 'user', content: message, at: Date.now() });
  session.messages.push({ role: 'assistant', content: out.reply, actions: out.actions, followups: out.followups, at: Date.now() });
  if (!saveIfAlive(session, signal)) throw cancelledError();

  let rebuilt = false;
  let rebuildFailed = false;
  if (out.rebuild) {
    try {
      if (stream) send({ type: 'stage', stage: 'rebuild', detail: '想换一种讲法，正在重新搭一个互动…' });
      const alt = await generateLesson({
        input: session.input || session.spec?.meta?.question || session.title, hint: '学生想换一种讲法：请保持同样的知识点与评估目标，换一种不同的可视化方式。',
        alt: true, previousDesign: session.spec, signal, deadline: Date.now() + lessonDeadlineMs(),
        onStage: (stage, detail) => { if (stream) send({ type: 'stage', stage, detail }); },
        onLive: (live) => { if (stream) send({ type: 'live', live }); },
      });
      if (signal?.aborted || isSessionDeleted(session.id)) throw cancelledError();
      if (alt.spec && ['verified', 'verified_repaired', 'checks_only', 'unverified'].includes(alt.verification?.status)) {
        session.spec = alt.spec;
        session.verification = alt.verification;
        session.title = alt.spec.meta.title;
        session.assessment = { answers: {}, results: {}, graded: false };
        session.messages.push({ role: 'assistant', content: '（已为你换了一种新的讲法，界面已更新。）', at: Date.now(), kind: 'system' });
        if (!saveIfAlive(session, signal)) throw cancelledError();
        rebuilt = true;
      } else rebuildFailed = true;
    } catch (e) {
      if (isAbort(e)) throw e;
      rebuildFailed = true;
    }
  }
  return { ...out, rebuilt, rebuildFailed, session };
}

post('/api/kaiqiao/session/:id/ask', async (req, res) => {
  const id = req.params.id;
  if (isSessionDeleted(id)) return res.status(404).json({ error: '这节课找不到了，请回到首页重新打开。', code: 'not_found' });
  const session = getSession(id);
  if (!session?.spec) return res.status(404).json({ error: '这节课找不到了，请回到首页重新打开。', code: 'not_found' });
  const { message, varValues, stream } = req.body || {};
  if (!message || !String(message).trim()) return res.status(400).json({ error: '想问我什么？写下来或点一个推荐问题。', code: 'empty_message' });
  const text = String(message).trim();
  if (text.length > MAX_MESSAGE) return res.status(400).json({ error: `问题太长了，请精简到 ${MAX_MESSAGE} 字以内。`, code: 'message_too_long' });
  const parsedVars = parseVarValues(session.spec, varValues);
  if (!parsedVars.ok) {
    return res.status(400).json({ error: '可调变量的取值不合法，请刷新页面后再试。', code: 'bad_var_values' });
  }
  if (!stream) {
    const ctl = abortOnClose(res);
    const release = registerInflight(id, ctl);
    try {
      const out = await runTutor({ session, message: text, varValues: parsedVars.value, stream: false, signal: ctl.signal });
      return res.json(out);
    } catch (e) {
      if (isAbort(e) || ctl.signal.aborted) {
        try { res.status(499).json({ error: '已取消。', code: 'cancelled' }); } catch { /* client gone */ }
        return;
      }
      logError('ask', e);
      const pe = publicError(e);
      return res.status(pe.code === 'cancelled' ? 499 : 502).json({ error: pe.message, code: pe.code });
    } finally {
      release();
    }
  }
  const send = ndjson(res);
  const ctl = abortOnClose(res);
  const release = registerInflight(id, ctl);
  try {
    const out = await runTutor({ session, message: text, varValues: parsedVars.value, stream: true, send, signal: ctl.signal });
    if (ctl.signal.aborted || isSessionDeleted(id)) { try { res.end(); } catch { /* closed */ } return; }
    send({ type: 'done', reply: out.reply, actions: out.actions, followups: out.followups, rebuilt: out.rebuilt, rebuildFailed: out.rebuildFailed, session: out.session });
  } catch (e) {
    if (isAbort(e) || ctl.signal.aborted) { try { res.end(); } catch { /* closed */ } return; }
    logError('ask', e);
    send({ type: 'error', error: publicError(e) });
  } finally {
    release();
  }
  try { res.end(); } catch { /* closed */ }
});

// ---------- optional self-check quiz: deterministic multiple-choice grading only ----------
post('/api/kaiqiao/session/:id/grade', (req, res) => {
  const id = req.params.id;
  if (isSessionDeleted(id)) return res.status(404).json({ error: '这节课找不到了。', code: 'not_found' });
  const session = getSession(id);
  if (!session?.spec) return res.status(404).json({ error: '这节课找不到了。', code: 'not_found' });
  const parsed = parseAnswers(session.spec, req.body?.answers);
  if (!parsed.ok) {
    return res.status(400).json({
      error: parsed.code === 'answers_too_large' ? '提交的答案内容太大了，请刷新页面后再试。' : '提交的答案格式不对，请刷新页面后再试。',
      code: parsed.code,
    });
  }
  const answers = { ...(session.assessment?.answers || {}), ...parsed.value };
  try {
    const results = gradeAnswers({ spec: session.spec, answers });
    const summary = summarize(session.spec, results);
    session.assessment = { answers, reasonings: {}, results, graded: true, summary, gradedAt: Date.now() };
    if (!saveIfAlive(session)) return res.status(404).json({ error: '这节课找不到了。', code: 'not_found' });
    res.json({ results, summary });
  } catch (e) {
    logError('grade', e);
    res.status(500).json({ error: '批改没有完成，请再试一次。', code: 'grade_failed' });
  }
});

// ---------- retake the optional self-check ----------
post('/api/kaiqiao/session/:id/quiz/reset', (req, res) => {
  const id = req.params.id;
  if (isSessionDeleted(id)) return res.status(404).json({ error: '这节课找不到了。', code: 'not_found' });
  const session = getSession(id);
  if (!session?.spec) return res.status(404).json({ error: '这节课找不到了。', code: 'not_found' });
  session.assessment = { answers: {}, reasonings: {}, results: {}, graded: false };
  if (!saveIfAlive(session)) return res.status(404).json({ error: '这节课找不到了。', code: 'not_found' });
  res.json({ session });
});

// ---------- sessions ----------
get('/api/kaiqiao/sessions', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ sessions: listSessions().filter((s) => !isSessionDeleted(s.id)) });
});
get('/api/kaiqiao/sessions/:id', (req, res) => {
  if (isSessionDeleted(req.params.id)) return res.status(404).json({ error: '这条记录已经不在了。', code: 'not_found' });
  const s = getSession(req.params.id);
  if (!isValidSession(s)) return res.status(404).json({ error: '这条记录不完整，已经帮你隐藏了。', code: 'not_found' });
  res.setHeader('Cache-Control', 'no-store');
  // Older records counted the warm-up guess in the quiz score; recompute with the current rules.
  if (s.spec && s.assessment?.graded && s.assessment.summary && s.assessment.summary.unanswered === undefined) {
    s.assessment.summary = summarize(s.spec, s.assessment.results || {});
  }
  res.json({ session: s });
});
del('/api/kaiqiao/sessions/:id', async (req, res) => {
  const id = req.params.id;
  if (!getSession(id) && !inflight.has(id)) return res.status(404).json({ error: '这条记录已经不在了。', code: 'not_found' });
  // Tombstone first: any late save from an in-flight request will be refused even if
  // the provider ignores the abort and outlives the wait below.
  markSessionDeleted(id);
  await abortInflight(id);
  deleteSession(id);
  rebuildLessonCache();
  res.json({ ok: true });
});

// ---------- tiny echo endpoint to check model reachability ----------
const SELFTEST_ENV = 'KAIQIAO_SELFTEST';
let lastSelftestAt = 0;
function selftestEnabled() {
  const value = String(process.env[SELFTEST_ENV] || '').trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'on' || value === 'yes';
}
post('/api/kaiqiao/selftest', async (req, res) => {
  if (!selftestEnabled()) {
    return res.status(403).json({ ok: false, code: 'selftest_disabled', error: `自检接口默认关闭；设置 ${SELFTEST_ENV}=1 后可用。` });
  }
  const now = Date.now();
  const waitMs = SELFTEST_MIN_INTERVAL_MS - (now - lastSelftestAt);
  if (waitMs > 0) {
    res.setHeader('Retry-After', String(Math.ceil(waitMs / 1000)));
    return res.status(429).json({ ok: false, code: 'rate_limited', error: '自检请求太频繁，请稍后再试。' });
  }
  lastSelftestAt = now;
  const ctl = abortOnClose(res);
  try {
    const t0 = Date.now();
    const out = await chat({ model: MODELS.tutor, messages: [{ role: 'user', content: 'Reply with exactly: ok' }], maxTokens: 300, timeoutMs: 30000, retries: 1, signal: ctl.signal, extra: { reasoning_effort: 'none' } });
    if (ctl.signal.aborted) { try { res.end(); } catch { /* closed */ } return; }
    res.json({ ok: true, ms: Date.now() - t0, reply: out.content.slice(0, 80), model: out.model });
  } catch (e) {
    if (isAbort(e) || ctl.signal.aborted) { try { res.end(); } catch { /* closed */ } return; }
    res.status(503).json({ ok: false, code: 'llm_unavailable', error: 'AI 服务暂时不可用。' });
  }
});

const removed = cleanupInvalidSessions();
const deduped = cleanupDuplicateLibrarySessions();
if (deduped) console.log(`  已合并 ${deduped} 条重复的现成课记录`);
rebuildLessonCache();
if (removed) console.log(`  已清理 ${removed} 条不完整的旧记录`);

function match(pathname, pattern) {
  const a = pathname.split('/').filter(Boolean);
  const b = pattern.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < b.length; i++) {
    if (b[i].startsWith(':')) {
      try { params[b[i].slice(1)] = decodeURIComponent(a[i]); } catch { return null; }
    }
    else if (b[i] !== a[i]) return null;
  }
  return params;
}

async function readJson(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return {};
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 20 * 1024 * 1024) {
      const err = new Error('body too large');
      err.status = 413;
      err.code = 'body_too_large';
      throw err;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  try { return JSON.parse(text); }
  catch {
    const err = new Error('invalid json');
    err.status = 400;
    err.code = 'invalid_json';
    throw err;
  }
}

function wrapRes(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
    return res;
  };
  res.send = (body) => { res.end(body); return res; };
  return res;
}

export async function handler(req, res) {
  wrapRes(res);
  const url = new URL(req.url || '/', 'http://localhost');
  try {
    req.body = await readJson(req);
  } catch (e) {
    if (e?.status === 413) {
      res.status(413).json({ error: '图片或请求内容太大了，请换一张小一点的照片。', code: 'body_too_large' });
      return;
    }
    res.status(400).json({ error: '请求内容不是有效的 JSON。', code: 'invalid_json' });
    return;
  }
  for (const route of routes) {
    if (route.method !== req.method) continue;
    const params = match(url.pathname, route.path);
    if (!params) continue;
    req.params = params;
    try {
      await route.handler(req, res);
    } catch (e) {
      logError('route', e);
      if (!res.headersSent) res.status(500).json({ error: '服务出错了，请再试一次。' });
      else res.end();
    }
    return;
  }
  res.status(404).json({ error: 'not found' });
}
