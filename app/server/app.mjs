// 开窍 KaiQiao — API-only handler, mounted by the DSH plugin.

import { llmConfigured, LLM_LOCAL, MODELS, chat } from './llm.mjs';
import { planLesson, generateLesson } from './pipeline/planner.mjs';
import { tutorReply } from './pipeline/tutor.mjs';
import { quickTriage, checkHomework } from './pipeline/triage.mjs';
import { gradeAnswers, summarize } from './pipeline/assess.mjs';
import { createSession, getSession, saveSession, listSessions, deleteSession, cleanupInvalidSessions, isValidSession } from './store.mjs';
import { publicError, publicErrorForCode, logError, isAbort } from './errors.mjs';
import { listLibrary, matchLibrary, normalizeQuestion } from './library.mjs';

const routes = [];
function get(path, handler) { routes.push({ method: 'GET', path, handler }); }
function post(path, handler) { routes.push({ method: 'POST', path, handler }); }
function del(path, handler) { routes.push({ method: 'DELETE', path, handler }); }

const MAX_INPUT = 20000;
const MAX_MESSAGE = 8000;
const MAX_IMAGE = 12 * 1024 * 1024;
const IMAGE_RE = /^data:image\/(png|jpe?g|webp|gif);base64,/i;
function badImage(value) {
  return value !== undefined && (typeof value !== 'string' || !IMAGE_RE.test(value) || value.length > MAX_IMAGE);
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

/** A bundled lesson should have one home in the course tray: reuse the best existing session. */
function findExistingTemplateSession(lib) {
  const candidates = listSessions(500).filter((x) => x.kind === 'lesson' && (x.templateId === lib.id || x.title === lib.title));
  let best = null; let bestScore = -1;
  for (const c of candidates) {
    const s = getSession(c.id);
    if (!isValidSession(s)) continue;
    const score = (s.assessment?.graded ? 100 : 0) + (s.messages?.length || 0) * 2;
    if (score > bestScore || (score === bestScore && best && s.updatedAt > best.updatedAt)) { best = s; bestScore = score; }
  }
  return best;
}

/** Remove empty duplicate copies created by clicking a bundled lesson more than once. */
function cleanupDuplicateLibrarySessions() {
  let removed = 0;
  for (const lib of listLibrary()) {
    const all = listSessions(500).filter((x) => x.kind === 'lesson' && (x.templateId === lib.id || x.title === lib.title));
    if (all.length < 2) continue;
    const full = all.map((x) => getSession(x.id)).filter(isValidSession);
    full.sort((a, b) => {
      const sa = (a.assessment?.graded ? 100 : 0) + (a.messages?.length || 0) * 2;
      const sb = (b.assessment?.graded ? 100 : 0) + (b.messages?.length || 0) * 2;
      return sb - sa || (a.updatedAt < b.updatedAt ? 1 : -1);
    });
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
function ndjson(res) {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  return (obj) => { try { if (!res.writableEnded) res.write(JSON.stringify(obj) + '\n'); } catch { /* client gone */ } };
}

// ---------- health / library ----------
get('/api/kaiqiao/health', (req, res) => {
  res.json({ ok: true, llmConfigured: llmConfigured(), llmLocal: LLM_LOCAL, models: MODELS, instantLessons: listLibrary().length, time: new Date().toISOString() });
});
get('/api/kaiqiao/library', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({ items: listLibrary() });
});

// ---------- create lesson (instant library/cache → streaming NDJSON progress) ----------
post('/api/kaiqiao/lesson', async (req, res) => {
  const { input, imageDataUrl, hint, alt, previousSpec, learnerId, visualize: vizIn } = req.body || {};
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
  const send = ndjson(res);

  // 1) Instant path: bundled verified lesson (no network, no waiting).
  if (text && !imageDataUrl && !hint && !alt && !previousSpec && visualize !== false) {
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
        kind: 'lesson', title: lib.title, input: text, learnerId: learnerId || 'default', templateId: lib.id,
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
  try {
    // 3) Obvious small talk never reaches a model.
    const quick = quickTriage({ input: text, imageDataUrl });
    if (quick) {
      send({ done: true, kind: 'none', message: quick.note });
      return res.end();
    }

    send({ stage: 'read', detail: imageDataUrl ? '正在看清照片里的题目…' : '正在读懂你的问题…' });
    const planned = await planLesson({ input: text, imageDataUrl, visualize, hint, signal: ctl.signal, onStage: (stage, detail) => send({ stage, detail }) });
    if (planned.kind === 'none') {
      send({ done: true, kind: 'none', message: planned.note || '这张图/这段话里没有看到可以学习的题目。换一张清晰的，或者直接打字告诉我。' });
      return res.end();
    }
    if (planned.kind === 'homework') {
      send({ stage: 'check', detail: '正在一道一道检查…' });
      const homework = await checkHomework({ input: text, imageDataUrl, questions: planned.questions, signal: ctl.signal });
      const session = createSession({
        kind: 'homework', title: homework.title || '作业检查', subject: homework.subject || '', input: text,
        hasImage: Boolean(imageDataUrl), learnerId: learnerId || 'default', homework, messages: [],
      });
      send({ done: true, kind: 'homework', sessionId: session.id, session });
      return res.end();
    }
    if (planned.kind !== 'lesson' || !planned.spec) {
      send({ error: publicErrorForCode(planned.errorCode || 'generation_failed') });
      return res.end();
    }
    const session = createSession({
      kind: 'lesson', title: planned.spec.meta?.title || '互动课', input: text, visualize,
      hasImage: Boolean(imageDataUrl), learnerId: learnerId || 'default', spec: planned.spec, verification: planned.verification, messages: [],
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
  session.messages.push({ role: 'user', content: message, at: Date.now() });
  session.messages.push({ role: 'assistant', content: out.reply, actions: out.actions, followups: out.followups, at: Date.now() });
  saveSession(session);

  let rebuilt = false;
  let rebuildFailed = false;
  if (out.rebuild) {
    try {
      if (stream) send({ type: 'stage', stage: 'rebuild', detail: '想换一种讲法，正在重新搭一个互动…' });
      const alt = await generateLesson({
        input: session.input || session.spec?.meta?.question || session.title, hint: '学生想换一种讲法：请保持同样的知识点与评估目标，换一种不同的可视化方式。',
        alt: true, previousDesign: session.spec, signal, onStage: (stage, detail) => { if (stream) send({ type: 'stage', stage, detail }); },
      });
      if (alt.spec && ['verified', 'verified_repaired', 'checks_only', 'unverified'].includes(alt.verification?.status)) {
        session.spec = alt.spec;
        session.verification = alt.verification;
        session.title = alt.spec.meta.title;
        session.assessment = { answers: {}, results: {}, graded: false };
        session.messages.push({ role: 'assistant', content: '（已为你换了一种新的讲法，界面已更新。）', at: Date.now(), kind: 'system' });
        saveSession(session);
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
  const session = getSession(req.params.id);
  if (!session?.spec) return res.status(404).json({ error: '这节课找不到了，请回到首页重新打开。', code: 'not_found' });
  const { message, varValues, stream } = req.body || {};
  if (!message || !String(message).trim()) return res.status(400).json({ error: '想问我什么？写下来或点一个推荐问题。', code: 'empty_message' });
  const text = String(message).trim();
  if (text.length > MAX_MESSAGE) return res.status(400).json({ error: `问题太长了，请精简到 ${MAX_MESSAGE} 字以内。`, code: 'message_too_long' });
  if (!stream) {
    try {
      const out = await runTutor({ session, message: text, varValues, stream: false, signal: undefined });
      return res.json(out);
    } catch (e) {
      logError('ask', e);
      const pe = publicError(e);
      return res.status(pe.code === 'cancelled' ? 499 : 502).json({ error: pe.message, code: pe.code });
    }
  }
  const send = ndjson(res);
  const ctl = abortOnClose(res);
  try {
    const out = await runTutor({ session, message: text, varValues, stream: true, send, signal: ctl.signal });
    send({ type: 'done', reply: out.reply, actions: out.actions, followups: out.followups, rebuilt: out.rebuilt, rebuildFailed: out.rebuildFailed, session: out.session });
  } catch (e) {
    if (isAbort(e) || ctl.signal.aborted) { try { res.end(); } catch { /* closed */ } return; }
    logError('ask', e);
    send({ type: 'error', error: publicError(e) });
  }
  try { res.end(); } catch { /* closed */ }
});

// ---------- optional self-check quiz: deterministic multiple-choice grading only ----------
post('/api/kaiqiao/session/:id/grade', (req, res) => {
  const session = getSession(req.params.id);
  if (!session?.spec) return res.status(404).json({ error: '这节课找不到了。', code: 'not_found' });
  const incomingAnswers = req.body?.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
  const answers = { ...(session.assessment?.answers || {}), ...incomingAnswers };
  try {
    const results = gradeAnswers({ spec: session.spec, answers });
    const summary = summarize(session.spec, results);
    session.assessment = { answers, reasonings: {}, results, graded: true, summary, gradedAt: Date.now() };
    saveSession(session);
    res.json({ results, summary });
  } catch (e) {
    logError('grade', e);
    res.status(500).json({ error: '批改没有完成，请再试一次。', code: 'grade_failed' });
  }
});

// ---------- retake the optional self-check ----------
post('/api/kaiqiao/session/:id/quiz/reset', (req, res) => {
  const session = getSession(req.params.id);
  if (!session?.spec) return res.status(404).json({ error: '这节课找不到了。', code: 'not_found' });
  session.assessment = { answers: {}, reasonings: {}, results: {}, graded: false };
  saveSession(session);
  res.json({ session });
});

// ---------- sessions ----------
get('/api/kaiqiao/sessions', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ sessions: listSessions() });
});
get('/api/kaiqiao/sessions/:id', (req, res) => {
  const s = getSession(req.params.id);
  if (!isValidSession(s)) return res.status(404).json({ error: '这条记录不完整，已经帮你隐藏了。', code: 'not_found' });
  res.setHeader('Cache-Control', 'no-store');
  // Older records counted the warm-up guess in the quiz score; recompute with the current rules.
  if (s.spec && s.assessment?.graded && s.assessment.summary && s.assessment.summary.unanswered === undefined) {
    s.assessment.summary = summarize(s.spec, s.assessment.results || {});
  }
  res.json({ session: s });
});
del('/api/kaiqiao/sessions/:id', (req, res) => {
  if (!getSession(req.params.id)) return res.status(404).json({ error: '这条记录已经不在了。', code: 'not_found' });
  deleteSession(req.params.id);
  rebuildLessonCache();
  res.json({ ok: true });
});

// ---------- tiny echo endpoint to check model reachability ----------
get('/api/kaiqiao/selftest', async (req, res) => {
  try {
    const t0 = Date.now();
    const out = await chat({ model: MODELS.tutor, messages: [{ role: 'user', content: 'Reply with exactly: ok' }], maxTokens: 300, timeoutMs: 30000, retries: 1, extra: { reasoning_effort: 'none' } });
    res.json({ ok: true, ms: Date.now() - t0, reply: out.content.slice(0, 80), model: out.model });
  } catch (e) {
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
