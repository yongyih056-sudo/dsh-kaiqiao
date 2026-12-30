// No-model lifecycle and safety regressions for dsh-kaiqiao.
// Run with: node tests/lifecycle.mjs
//
// Covers: live default-model selection, title-safe dedupe, tarball contents,
// input boundaries, selftest method/switch/rate limit, DSH timeout/abort handling,
// non-stream ask cancellation, and DELETE vs in-flight request races.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaiqiao-lifecycle-'));
process.env.KAIQIAO_DATA_DIR = dataDir;
process.env.KAIQIAO_DELETE_WAIT_MS = '50';
// These cases script one model call per step; the parallel solution pass has its own test.
process.env.KAIQIAO_SOLVER = '0';
delete process.env.KAIQIAO_SELFTEST;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- fixtures must exist before app.mjs runs its startup cleanup ----------
const store = await import('../app/server/store.mjs');
const libraryFile = JSON.parse(fs.readFileSync(path.join(root, 'app/server/instant/lessons.json'), 'utf8'));
const byId = Object.fromEntries(libraryFile.lessons.map((l) => [l.id, l]));
const lib0 = byId.meeting;
const lib1 = byId.trapezoid;
const lib2 = byId.quadratic;
const lib3 = byId.photosynthesis;
const lib4 = byId.chart;
for (const [name, lib] of [['meeting', lib0], ['trapezoid', lib1], ['quadratic', lib2], ['photosynthesis', lib3], ['chart', lib4]]) {
  if (!lib) throw new Error(`library fixture missing: ${name}`);
}
const cloneSpec = (lib) => JSON.parse(JSON.stringify(lib.spec));

const instantKeep = store.createSession({
  kind: 'lesson', title: lib0.title, input: lib0.question, templateId: lib0.id, instant: true,
  spec: cloneSpec(lib0), verification: lib0.verification,
  messages: [{ role: 'user', content: '我之前问过', at: Date.now() }],
});
const instantDup = store.createSession({
  kind: 'lesson', title: lib0.title, input: lib0.question, templateId: lib0.id, instant: true,
  spec: cloneSpec(lib0), verification: lib0.verification, messages: [],
});
// User-generated lessons that merely share a bundled lesson's title: never dedupe/delete/reuse.
const userSameTitleA = store.createSession({
  kind: 'lesson', title: lib0.title, input: '用户自己生成的第一节课', spec: cloneSpec(lib0), messages: [],
});
const userSameTitleB = store.createSession({
  kind: 'lesson', title: lib0.title, input: '用户自己生成的第二节课', spec: cloneSpec(lib0), messages: [],
});
const userTrap = store.createSession({
  kind: 'lesson', title: lib1.title, input: '用户自己生成的同名课', spec: cloneSpec(lib1), messages: [],
});
// Legacy instant copy without templateId, but explicitly instant===true.
const legacyInstant = store.createSession({
  kind: 'lesson', title: lib4.title, input: lib4.question, instant: true, spec: cloneSpec(lib4), messages: [],
});

const { handler } = await import('../app/server/app.mjs');
const llm = await import('../app/server/llm.mjs');
const { setDshLlm, chat, chatStream, MODELS, isLlmLocal, getDshSelection } = llm;
const { apply } = await import('../index.js');

// ---------- mock DSH model / attachments ----------
const state = {
  selection: { provider: 'remote-a', model: 'model-a', reasoningEffort: 'high' },
  calls: [],
  queue: [],
  effortIds: ['off', 'low', 'high', 'max'],
  providers: [
    { provider: 'remote-a', defaultBaseURL: 'https://api.example.com/v1' },
    { provider: 'local-b', defaultBaseURL: 'http://127.0.0.1:11434/v1' },
  ],
  startWaiters: [],
};
function waitForStart() {
  return new Promise((resolve) => { state.startWaiters.push(resolve); });
}
function notifyStart(call) {
  for (const resolve of state.startWaiters.splice(0)) resolve(call);
}
function textChunk(text, finish = 'stop') {
  return (async function* () {
    yield { type: 'text-delta', index: 0, text };
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } };
    yield { type: 'finish', reason: { kind: finish } };
  })();
}
function waitForAbort(signal) {
  return new Promise((resolve) => {
    if (signal.aborted) resolve(); else signal.addEventListener('abort', resolve, { once: true });
  });
}
const mockLlm = {
  providerInfo(provider) { return { id: provider, name: provider === 'local-b' ? 'Local Ollama' : 'Remote A' }; },
  listConfigurableProviders() { return state.providers; },
  async resolveModelInfo() {
    return { reasoning: { efforts: state.effortIds.map((id) => ({ id, name: id })) } };
  },
  stream(options) {
    const call = {
      provider: options.provider, model: options.model, reasoningEffort: options.reasoningEffort,
      maxTokens: options.maxTokens, messages: options.messages, signal: options.signal,
    };
    state.calls.push(call);
    notifyStart(call);
    const item = state.queue.shift();
    if (!item) return textChunk('ok');
    if (item.type === 'text') return textChunk(item.text, item.finish);
    if (item.type === 'hang' || item.type === 'wait-abort') {
      return (async function* () {
        await waitForAbort(options.signal);
        const e = new Error('aborted');
        e.name = 'AbortError';
        throw e;
      })();
    }
    if (item.type === 'stubborn') {
      return (async function* () {
        await sleep(item.delayMs ?? 200);
        yield { type: 'text-delta', index: 0, text: item.text };
        yield { type: 'finish', reason: { kind: 'stop' } };
      })();
    }
    throw new Error(`unknown mock item: ${JSON.stringify(item)}`);
  },
};

const attachmentState = { saves: [] };
const attachments = {
  async saveImage(input) {
    attachmentState.saves.push(input);
    return {
      attachmentId: `att-${attachmentState.saves.length}`,
      mediaType: input.mediaType,
      bytes: input.data.length,
      width: 10,
      height: 10,
    };
  },
};

let capturedTool = null;
let capturedDemoTool = null;
const ctx = {
  llm: mockLlm,
  attachments,
  agentDefaultModel: { currentSelection: () => state.selection },
  get(name) {
    if (name === 'tools') {
      return {
        include: (registry) => {
          capturedTool = registry.get('kaiqiao_lesson');
          capturedDemoTool = registry.get('kaiqiao_demo');
          return () => {};
        },
      };
    }
    if (name === 'systemPrompt') return { section: () => () => {} };
    if (name === 'webServer') return { register: () => () => {} };
    return undefined;
  },
  effect(fn) { return fn(); },
  inject() { /* every service used here is already present */ },
};
await apply(ctx);

const server = http.createServer((req, res) => handler(req, res));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

async function call(method, url, body, { signal } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* NDJSON or empty */ }
  return { status: res.status, json, text };
}
function eventsOf(text) {
  return text.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
}
function doneOf(text) {
  return eventsOf(text).find((e) => e.done) || null;
}
async function expectReject(promiseOrThunk, predicate, label) {
  let error = null;
  try {
    const pending = typeof promiseOrThunk === 'function' ? promiseOrThunk() : promiseOrThunk;
    await pending;
  } catch (e) { error = e; }
  assert.ok(error, `${label}: expected rejection`);
  if (predicate) assert.ok(predicate(error), `${label}: unexpected error ${error?.name}: ${error?.message}`);
  return error;
}

// Valid lesson payload for the mock planner.
const lessonPayload = (overrides = {}) => ({
  kind: 'lesson',
  lesson: {
    meta: { title: '数轴上的 x', subject: '初中数学 · 数轴', summary: '拖动 x 看它在数轴上的位置', domain: 'math' },
    diagnosis: { bigIdea: '数轴上的点对应一个数', whyHard: '容易把位置和距离混在一起' },
    visual: {
      tool: 'number_line',
      title: 'x 在数轴上的位置',
      caption: '拖动 x，观察它到 0 的距离',
      config: { min: 0, max: 20, step: 1, points: [{ expr: 'x', label: 'x' }], arcs: [], segments: [] },
      controls: [{ id: 'x', label: 'x', min: 0, max: 20, step: 1, value: 13 }],
      readouts: [{ label: 'x', expr: 'x', accent: true }],
      notes: ['拖动 x，看看它离 0 有多远。'],
    },
    solution: { answer: 'x = 13', steps: [{ title: '第 1 步', body: '把 x 放在数轴上的 13。' }] },
    tutor: { opening: '先拖一拖 x。', followups: [] },
    assessment: [],
    ...overrides,
  },
});

function quizSpec(n = 2) {
  return {
    meta: { title: '小测课', subject: '数学', summary: '小测', domain: 'math' },
    diagnosis: { bigIdea: 'b', whyHard: 'w', misconceptions: [] },
    experience: { kind: 'visual', visual: { tool: 'text_steps', config: {} } },
    contract: { vars: [] },
    assessment: Array.from({ length: n }, (_, i) => ({
      id: `q${i + 1}`, type: 'mcq', prompt: `第 ${i + 1} 题`, options: ['A', 'B'], answer: 'A', explain: 'e',
    })),
    solution: { answer: 'A', steps: [] },
  };
}

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.error(`FAIL ${name} — ${e.message}`);
  }
}

let packDir = null;
try {
  // ---------- 1. Startup dedupe safety ----------
  await test('startup dedupe keeps the best instant copy and removes only the empty duplicate', async () => {
    assert.ok(store.getSession(instantKeep.id), 'instant copy with messages must survive');
    assert.equal(store.getSession(instantDup.id), null, 'empty instant duplicate must be removed');
  });

  await test('startup dedupe never deletes user-generated lessons that share a bundled title', async () => {
    for (const s of [userSameTitleA, userSameTitleB, userTrap, legacyInstant]) {
      assert.ok(store.getSession(s.id), `user/legacy session ${s.id} must survive startup cleanup`);
    }
  });

  await test('bundled lesson reuses its instant session, not a same-title user lesson', async () => {
    const r = await call('POST', '/api/kaiqiao/lesson', { input: lib0.question });
    const done = doneOf(r.text);
    assert.equal(r.status, 200);
    assert.ok(done, 'expected a done event');
    assert.equal(done.instant, true);
    assert.equal(done.session.id, instantKeep.id, 'must reuse the existing instant copy');
    assert.ok(store.getSession(userSameTitleA.id), 'user lesson must still exist');
  });

  await test('a same-title user lesson is not reused; a new instant copy is created instead', async () => {
    const r = await call('POST', '/api/kaiqiao/lesson', { input: lib1.question });
    const done = doneOf(r.text);
    assert.equal(r.status, 200);
    assert.ok(done, 'expected a done event');
    assert.equal(done.instant, true);
    assert.notEqual(done.session.id, userTrap.id, 'must not reuse a user-generated lesson by title');
    assert.equal(done.session.templateId, lib1.id);
    assert.ok(store.getSession(userTrap.id), 'user lesson must remain untouched');
  });

  await test('a legacy instant copy (instant===true, no templateId) is still recognized', async () => {
    assert.ok(store.getSession(legacyInstant.id), 'legacy instant copy must survive');
    const r = await call('POST', '/api/kaiqiao/lesson', { input: lib4.question });
    const done = doneOf(r.text);
    assert.equal(done?.session?.id, legacyInstant.id, 'legacy instant copy should be reused');
  });

  // ---------- 2. Live default model selection ----------
  await test('MODELS and health follow the live selection (remote)', async () => {
    state.selection = { provider: 'remote-a', model: 'model-a', reasoningEffort: 'high' };
    assert.equal(MODELS.architect, 'model-a');
    assert.equal(MODELS.tutor, 'model-a');
    assert.equal(MODELS.vision, 'model-a');
    assert.equal(getDshSelection()?.provider, 'remote-a');
    const h = await call('GET', '/api/kaiqiao/health');
    assert.equal(h.status, 200);
    assert.deepEqual(h.json.models, { architect: 'model-a', tutor: 'model-a', vision: 'model-a' });
    assert.equal(h.json.llmLocal, false);
  });

  await test('switching the default model updates MODELS, health and llmLocal without reload', async () => {
    state.selection = { provider: 'local-b', model: 'model-b', reasoningEffort: 'low' };
    assert.equal(MODELS.architect, 'model-b');
    assert.equal(MODELS.tutor, 'model-b');
    assert.equal(MODELS.vision, 'model-b');
    const h = await call('GET', '/api/kaiqiao/health');
    assert.deepEqual(h.json.models, { architect: 'model-b', tutor: 'model-b', vision: 'model-b' });
    assert.equal(h.json.llmLocal, true, 'local provider endpoint must report llmLocal=true');
    state.selection = { provider: 'remote-a', model: 'model-a', reasoningEffort: 'high' };
    const h2 = await call('GET', '/api/kaiqiao/health');
    assert.equal(h2.json.llmLocal, false, 'switching back to remote must report llmLocal=false');
  });

  await test('each chat call uses the selection current at call time', async () => {
    state.selection = { provider: 'local-b', model: 'model-b' };
    state.queue.push({ type: 'text', text: 'ok' });
    await chat({ model: MODELS.architect, messages: [{ role: 'user', content: 'hi' }], maxTokens: 10 });
    assert.equal(state.calls.at(-1).provider, 'local-b');
    assert.equal(state.calls.at(-1).model, 'model-b');
    state.selection = { provider: 'remote-a', model: 'model-a' };
    state.queue.push({ type: 'text', text: 'ok' });
    await chat({ model: MODELS.architect, messages: [{ role: 'user', content: 'hi again' }], maxTokens: 10 });
    assert.equal(state.calls.at(-1).provider, 'remote-a');
    assert.equal(state.calls.at(-1).model, 'model-a');
  });

  await test('setDshLlm accepts a service object (currentSelection) as well as getters', async () => {
    setDshLlm(mockLlm, { currentSelection: () => state.selection }, attachments);
    state.selection = { provider: 'remote-a', model: 'model-object' };
    assert.equal(MODELS.vision, 'model-object');
    state.selection = { provider: 'remote-a', model: 'model-a' };
    setDshLlm(mockLlm, () => state.selection, () => attachments);
    assert.equal(MODELS.vision, 'model-a');
  });

  await test('legacy setDshLlm(llm, selection, attachments) signature still works', async () => {
    setDshLlm(mockLlm, { provider: 'remote-a', model: 'legacy-model' }, attachments);
    assert.equal(MODELS.tutor, 'legacy-model');
    state.queue.push({ type: 'text', text: 'ok' });
    await chat({ model: MODELS.tutor, messages: [{ role: 'user', content: 'hi' }], maxTokens: 10 });
    assert.equal(state.calls.at(-1).model, 'legacy-model');
    setDshLlm(mockLlm, () => state.selection, () => attachments);
  });

  // ---------- 3. Input boundaries ----------
  await test('hint over 500 chars is rejected before any model call', async () => {
    const before = state.calls.length;
    const r = await call('POST', '/api/kaiqiao/lesson', { input: '一个不在题库里的问题，请帮我看看', hint: 'a'.repeat(501) });
    assert.equal(r.status, 400);
    assert.equal(r.json?.code, 'hint_too_long');
    assert.equal(state.calls.length, before, 'no model call for rejected hint');
  });

  await test('non-string hint is rejected', async () => {
    const r = await call('POST', '/api/kaiqiao/lesson', { input: '一个不在题库里的问题，请帮我看看', hint: 123 });
    assert.equal(r.status, 400);
    assert.equal(r.json?.code, 'bad_hint');
  });

  await test('hint of exactly 500 chars is accepted and reaches the planner prompt', async () => {
    const hint = '注'.repeat(500);
    state.queue.push({ type: 'text', text: JSON.stringify(lessonPayload()) });
    const r = await call('POST', '/api/kaiqiao/lesson', { input: '把 3/4 和 2/5 通分后相加，说明每一步', hint });
    const done = doneOf(r.text);
    assert.equal(r.status, 200);
    assert.ok(done && done.kind === 'lesson', `expected lesson done, got ${r.text.slice(0, 200)}`);
    assert.ok(JSON.stringify(state.calls.at(-1).messages).includes(hint), 'hint must be in the planner prompt');
  });

  await test('learnerId must be a short string', async () => {
    const long = await call('POST', '/api/kaiqiao/lesson', { input: 'x', learnerId: 'a'.repeat(65) });
    assert.equal(long.status, 400);
    assert.equal(long.json?.code, 'bad_learner_id');
    const wrongType = await call('POST', '/api/kaiqiao/lesson', { input: 'x', learnerId: 123 });
    assert.equal(wrongType.status, 400);
    assert.equal(wrongType.json?.code, 'bad_learner_id');
  });

  await test('valid learnerId is persisted on the instant lesson', async () => {
    const r = await call('POST', '/api/kaiqiao/lesson', { input: lib2.question, learnerId: 'student-1' });
    const done = doneOf(r.text);
    assert.equal(r.status, 200);
    assert.equal(done?.session?.learnerId, 'student-1');
  });

  await test('unused legacy alt/previousSpec fields are ignored (instant lesson still works)', async () => {
    const r = await call('POST', '/api/kaiqiao/lesson', { input: lib3.question, alt: true, previousSpec: { anything: true } });
    const done = doneOf(r.text);
    assert.equal(r.status, 200);
    assert.equal(done?.instant, true);
    assert.equal(done?.session?.templateId, lib3.id);
  });

  // ---------- 4. Tutor varValues + quiz answers ----------
  const askSession = store.createSession({
    kind: 'lesson', title: '相遇问题', input: lib0.question, spec: cloneSpec(lib0), messages: [],
  });

  await test('varValues only accepts contract variable ids with finite numbers', async () => {
    const before = state.calls.length;
    for (const varValues of [{ nope: 1 }, { v: '40' }, { v: null }, [1], 'x']) {
      const r = await call('POST', `/api/kaiqiao/session/${askSession.id}/ask`, { message: '问一下', varValues, stream: false });
      assert.equal(r.status, 400, `expected 400 for ${JSON.stringify(varValues)}`);
      assert.equal(r.json?.code, 'bad_var_values');
    }
    assert.equal(state.calls.length, before, 'no model call for invalid varValues');
  });

  await test('valid varValues reach the tutor prompt and the reply is saved', async () => {
    state.queue.push({ type: 'text', text: JSON.stringify({ reply: '可以这样理解。', actions: [], followups: [] }) });
    const r = await call('POST', `/api/kaiqiao/session/${askSession.id}/ask`, { message: '为什么？', varValues: { v: 50 }, stream: false });
    assert.equal(r.status, 200);
    assert.equal(r.json?.reply, '可以这样理解。');
    assert.ok(JSON.stringify(state.calls.at(-1).messages).includes('(v) = 50'), 'var value must reach the tutor prompt');
    assert.equal(store.getSession(askSession.id).messages.length, 2);
  });

  const quizSession = store.createSession({ kind: 'lesson', title: '小测', input: '小测', spec: quizSpec(2), messages: [] });
  await test('answers must be an object keyed only by quiz question ids', async () => {
    for (const answers of [{ hack: 'A' }, { q1: 'A', hack: 'x' }, ['A'], 'A', { q1: { evil: true } }, { q1: 'A'.repeat(2001) }]) {
      const r = await call('POST', `/api/kaiqiao/session/${quizSession.id}/grade`, { answers });
      assert.equal(r.status, 400, `expected 400 for ${JSON.stringify(answers).slice(0, 80)}`);
      assert.equal(r.json?.code, 'bad_answers');
    }
    assert.notEqual(store.getSession(quizSession.id).assessment?.graded, true, 'invalid answers must not grade');
  });

  await test('valid answers grade normally', async () => {
    const r = await call('POST', `/api/kaiqiao/session/${quizSession.id}/grade`, { answers: { q1: 'A' } });
    assert.equal(r.status, 200);
    assert.equal(r.json?.results?.q1?.correct, true);
    assert.equal(store.getSession(quizSession.id).assessment?.graded, true);
  });

  await test('total answers size is bounded', async () => {
    const bigSession = store.createSession({ kind: 'lesson', title: '大测', input: '大测', spec: quizSpec(20), messages: [] });
    const answers = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`q${i + 1}`, 'A'.repeat(2000)]));
    const r = await call('POST', `/api/kaiqiao/session/${bigSession.id}/grade`, { answers });
    assert.equal(r.status, 400);
    assert.equal(r.json?.code, 'answers_too_large');
    assert.notEqual(store.getSession(bigSession.id).assessment?.graded, true);
  });

  // ---------- 5. Reasoning effort, image cache, tool card ----------
  await test('reasoning effort fallback picks the lowest available, even when ids are unordered', async () => {
    state.effortIds = ['high', 'low'];
    state.selection = { provider: 'remote-a', model: 'model-a', reasoningEffort: 'high' };
    state.queue.push({ type: 'text', text: 'ok' });
    await chat({ model: MODELS.architect, messages: [{ role: 'user', content: 'hi' }], maxTokens: 10, extra: { reasoning_effort: 'none' } });
    assert.equal(state.calls.at(-1).reasoningEffort, 'low');
    state.effortIds = ['off', 'low', 'high', 'max'];
  });

  await test('dshImageCache deduplicates within a session and is cleared by setDshLlm', async () => {
    setDshLlm(mockLlm, () => state.selection, () => attachments);
    const png = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]).toString('base64')}`;
    const messages = [{ role: 'user', content: [{ type: 'text', text: '看图' }, { type: 'image_url', image_url: { url: png } }] }];
    const before = attachmentState.saves.length;
    state.queue.push({ type: 'text', text: 'ok' }, { type: 'text', text: 'ok' }, { type: 'text', text: 'ok' });
    await chat({ messages, maxTokens: 10 });
    assert.equal(attachmentState.saves.length, before + 1);
    await chat({ messages, maxTokens: 10 });
    assert.equal(attachmentState.saves.length, before + 1, 'same image must reuse the cached attachment ref');
    setDshLlm(mockLlm, () => state.selection, () => attachments);
    await chat({ messages, maxTokens: 10 });
    assert.equal(attachmentState.saves.length, before + 2, 'setDshLlm must clear the image cache');
  });

  await test('presentCall rawInput never includes imageDataUrl', async () => {
    assert.ok(capturedTool, 'kaiqiao_lesson tool must be registered');
    assert.ok(capturedDemoTool, 'kaiqiao_demo tool must be registered');
    const shown = capturedTool.presentCall({ input: '一道题', imageDataUrl: 'data:image/png;base64,AAAA', visualize: true });
    assert.equal('imageDataUrl' in shown.rawInput, false);
    assert.equal(shown.rawInput.input, '一道题');
    assert.equal(JSON.stringify(shown).includes('data:image'), false);
    assert.deepEqual(Object.keys(shown.rawInput).sort(), ['input', 'visualize']);
  });

  await test('tool execute rejects an already-aborted signal without calling the model or creating a session', async () => {
    const beforeCalls = state.calls.length;
    const beforeSessions = store.listSessions(500).length;
    const ctl = new AbortController();
    ctl.abort();
    await expectReject(
      () => capturedTool.execute({ input: '这是一个不应生成会话的取消测试问题' }, { signal: ctl.signal }),
      (e) => e?.name === 'AbortError',
      'tool execute aborted',
    );
    assert.equal(state.calls.length, beforeCalls);
    assert.equal(store.listSessions(500).length, beforeSessions);
  });

  // ---------- 6. DSH timeout / abort ----------
  await test('DSH chat honours plugin-side timeoutMs (504, not a hang)', async () => {
    state.queue.push({ type: 'hang' });
    const started = Date.now();
    await expectReject(
      () => chat({ model: MODELS.architect, messages: [{ role: 'user', content: 'hi' }], maxTokens: 10, timeoutMs: 40, retries: 1 }),
      (e) => e?.status === 504 && /timed out/i.test(e.message),
      'chat timeout',
    );
    assert.ok(Date.now() - started < 2000, 'timeout must fire promptly');
  });

  await test('DSH chatStream honours timeoutMs', async () => {
    state.queue.push({ type: 'hang' });
    await expectReject(
      () => chatStream({ model: MODELS.tutor, messages: [{ role: 'user', content: 'hi' }], maxTokens: 10, timeoutMs: 40, onDelta: () => {} }),
      (e) => e?.status === 504 && /timed out/i.test(e.message),
      'chatStream timeout',
    );
  });

  await test('outer AbortSignal cancels a DSH chat with AbortError', async () => {
    state.queue.push({ type: 'hang' });
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 30);
    await expectReject(
      () => chat({ model: MODELS.architect, messages: [{ role: 'user', content: 'hi' }], maxTokens: 10, signal: ctl.signal, timeoutMs: 5000 }),
      (e) => e?.name === 'AbortError',
      'chat outer abort',
    );
  });

  // ---------- 7. HTTP cancellation / DELETE races ----------
  await test('cancelling /lesson mid-generation does not create a session', async () => {
    const input = '一个会被取消的新问题，不应该留下半成品';
    state.queue.push({ type: 'hang' });
    const ctl = new AbortController();
    const started = waitForStart();
    const pending = fetch(base + '/api/kaiqiao/lesson', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input }), signal: ctl.signal,
    });
    await started;
    ctl.abort();
    await expectReject(() => pending, null, 'lesson fetch abort');
    await sleep(150);
    const leftovers = store.listSessions(500).filter((s) => s.input === input);
    assert.equal(leftovers.length, 0, 'aborted lesson must not be saved');
  });

  await test('non-stream /ask passes a signal and saves nothing when the client aborts', async () => {
    const before = store.getSession(askSession.id).messages.length;
    state.queue.push({ type: 'hang' });
    const ctl = new AbortController();
    const started = waitForStart();
    const pending = fetch(base + `/api/kaiqiao/session/${askSession.id}/ask`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '这条追问会被取消', varValues: { v: 50 }, stream: false }), signal: ctl.signal,
    });
    await started;
    ctl.abort();
    await expectReject(() => pending, null, 'ask fetch abort');
    await sleep(150);
    const after = store.getSession(askSession.id);
    assert.equal(after.messages.length, before, 'aborted ask must not append messages');
    assert.equal(after.messages.some((m) => m.content === '这条追问会被取消'), false);
  });

  await test('DELETE aborts an in-flight streamed ask and the session stays deleted', async () => {
    const delSession = store.createSession({ kind: 'lesson', title: '删除竞态', input: '删除竞态', spec: cloneSpec(lib0), messages: [] });
    state.queue.push({ type: 'wait-abort' });
    const started = waitForStart();
    const askPromise = fetch(base + `/api/kaiqiao/session/${delSession.id}/ask`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '删除时还在问', varValues: { v: 50 }, stream: true }),
    });
    await started;
    const del = await call('DELETE', `/api/kaiqiao/sessions/${delSession.id}`);
    assert.equal(del.status, 200);
    assert.equal(del.json?.ok, true);
    const askRes = await askPromise.catch(() => null);
    const askText = askRes ? await askRes.text() : '';
    assert.equal(askText.includes('"done"'), false, 'aborted stream must not report done');
    await sleep(100);
    assert.equal(store.getSession(delSession.id), null, 'session must stay deleted');
    assert.equal(fs.existsSync(path.join(dataDir, 'sessions', `${delSession.id}.json`)), false, 'session file must stay deleted');
  });

  await test('DELETE tombstones the session while waiting and blocks resurrection by a late in-flight reply', async () => {
    const stubborn = store.createSession({ kind: 'lesson', title: '顽固请求', input: '顽固请求', spec: cloneSpec(lib0), messages: [] });
    state.queue.push({ type: 'stubborn', text: JSON.stringify({ reply: '迟到的回答', actions: [], followups: [] }), delayMs: 200 });
    const started = waitForStart();
    const askPromise = fetch(base + `/api/kaiqiao/session/${stubborn.id}/ask`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '删掉之后才回答', varValues: { v: 50 }, stream: true }),
    });
    await started;
    const delPromise = call('DELETE', `/api/kaiqiao/sessions/${stubborn.id}`);
    await sleep(10); // tombstone is set; DELETE is now waiting for the in-flight request
    const during = await call('POST', `/api/kaiqiao/session/${stubborn.id}/ask`, { message: '删除中再问', varValues: { v: 50 }, stream: false });
    assert.equal(during.status, 404, 'a session being deleted must not accept new asks');
    const del = await delPromise;
    assert.equal(del.status, 200);
    await askPromise.catch(() => null);
    await sleep(350); // let the stubborn mock stream finish after DELETE returned
    assert.equal(store.getSession(stubborn.id), null, 'late reply must not resurrect the deleted session');
    assert.equal(fs.existsSync(path.join(dataDir, 'sessions', `${stubborn.id}.json`)), false, 'late save must not recreate the file');
  });

  await test('store.saveSession refuses a tombstoned session (no resurrection at the storage layer)', async () => {
    const doomed = store.createSession({ kind: 'lesson', title: '墓碑测试', input: '墓碑测试', spec: cloneSpec(lib0), messages: [] });
    const file = path.join(dataDir, 'sessions', `${doomed.id}.json`);
    assert.ok(fs.existsSync(file));
    assert.equal(store.deleteSession(doomed.id), true);
    assert.throws(() => store.saveSession({ ...doomed, title: '试图复活' }), /deleted/i);
    assert.equal(store.getSession(doomed.id), null);
    assert.equal(fs.existsSync(file), false, 'rejected save must not recreate the file');
    assert.equal(store.listSessions(500).some((s) => s.id === doomed.id), false);
  });

  // ---------- 8. selftest: POST + switch + rate limit ----------
  await test('selftest is POST-only, disabled by default, then rate-limited when enabled', async () => {
    state.selection = { provider: 'remote-a', model: 'model-a' };
    const disabled = await call('POST', '/api/kaiqiao/selftest');
    assert.equal(disabled.status, 403);
    assert.equal(disabled.json?.code, 'selftest_disabled');
    const get = await call('GET', '/api/kaiqiao/selftest');
    assert.equal(get.status, 404, 'GET selftest route must be gone');
    process.env.KAIQIAO_SELFTEST = '1';
    try {
      state.queue.push({ type: 'text', text: 'ok' });
      const ok = await call('POST', '/api/kaiqiao/selftest');
      assert.equal(ok.status, 200, `expected 200, got ${ok.status} ${ok.text}`);
      assert.equal(ok.json?.ok, true);
      assert.equal(ok.json?.reply, 'ok');
      assert.equal(ok.json?.model, 'model-a');
      const limited = await call('POST', '/api/kaiqiao/selftest');
      assert.equal(limited.status, 429);
      assert.equal(limited.json?.code, 'rate_limited');
    } finally {
      delete process.env.KAIQIAO_SELFTEST;
    }
    const offAgain = await call('POST', '/api/kaiqiao/selftest');
    assert.equal(offAgain.status, 403);
  });

  // ---------- 9. Package manifest + real npm pack fixture ----------
  await test('package.json declares 1.4.2, engines.dsh and runtime-only files', async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '1.4.2');
    assert.equal(pkg.engines?.dsh, '^0.4.0-rc.1');
    assert.equal(pkg.files.includes('app'), false, 'must not pack the whole app directory');
    assert.equal(pkg.files.includes('tests'), false);
    assert.equal(pkg.files.includes('scripts'), false);
    assert.ok(pkg.files.includes('app/server/**'));
    assert.ok(fs.existsSync(path.join(root, '.npmignore')), '.npmignore must exist');
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
    assert.equal(lock.version, '1.4.2');
    assert.equal(lock.packages?.['']?.version, '1.4.2');
  });

  await test('npm pack fixture with app/.env and app/data never ships secrets, data or legacy files', async () => {
    packDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaiqiao-pack-'));
    const entries = ['package.json', 'index.js', 'client.js', 'cordis.patch.yml', 'locale', 'icon.svg', 'docs', 'app/server', 'README.md', '.npmignore', 'LICENSE', 'THIRD-PARTY-NOTICES.md'];
    for (const entry of entries) fs.cpSync(path.join(root, entry), path.join(packDir, entry), { recursive: true });
    // Files that exist locally but must never be packed.
    fs.mkdirSync(path.join(packDir, 'app', 'data', 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(packDir, 'app', '.env'), 'LLM_API_KEY=sk-must-not-ship\n');
    fs.writeFileSync(path.join(packDir, 'app', 'data', 'sessions', 'secret.json'), '{"secret":true}');
    fs.writeFileSync(path.join(packDir, 'app', '.env.example'), 'PORT=8787\n');
    fs.writeFileSync(path.join(packDir, 'app', 'package.json'), '{"name":"legacy"}\n');
    fs.writeFileSync(path.join(packDir, 'app', 'README.md'), 'legacy readme\n');
    fs.mkdirSync(path.join(packDir, 'app', 'docs'), { recursive: true });
    fs.writeFileSync(path.join(packDir, 'app', 'docs', 'DESIGN.md'), 'legacy design\n');
    fs.mkdirSync(path.join(packDir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(packDir, 'tests', 'should-not-ship.mjs'), '// nope\n');

    const packArgs = ['pack', '--dry-run', '--json', '--ignore-scripts'];
    const run = process.platform === 'win32'
      ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `npm ${packArgs.join(' ')}`], {
        cwd: packDir, encoding: 'utf8', timeout: 60000, windowsHide: true,
      })
      : spawnSync('npm', packArgs, { cwd: packDir, encoding: 'utf8', timeout: 60000 });
    assert.equal(run.status, 0, `npm pack failed: ${run.error?.message || run.stderr || run.stdout}`);
    const raw = String(run.stdout || '').trim();
    const start = raw.indexOf('[');
    const end = raw.lastIndexOf(']');
    assert.ok(start >= 0 && end > start, `unexpected npm pack output: ${raw.slice(0, 200)}`);
    const parsed = JSON.parse(raw.slice(start, end + 1));
    const pack = Array.isArray(parsed) ? parsed[0] : parsed;
    const paths = pack.files.map((f) => f.path);
    assert.equal(pack.version, '1.4.2');
    assert.equal(paths.some((p) => p === '.env' || p.endsWith('/.env')), false, 'no .env may be packed');
    assert.equal(paths.some((p) => p.includes('/data/') || p.startsWith('data/')), false, 'no data dir may be packed');
    assert.equal(paths.some((p) => p.startsWith('app/docs/') || p === 'app/README.md' || p === 'app/package.json' || p === 'app/.env.example'), false, 'no legacy app docs/config may be packed');
    assert.equal(paths.some((p) => p.startsWith('tests/') || p.startsWith('scripts/') || p.startsWith('src/')), false, 'dev-only dirs must not be packed');
    for (const needed of ['package.json', 'index.js', 'client.js', 'app/server/app.mjs', 'app/server/llm.mjs', 'app/server/relay.mjs', 'app/server/relay-page.mjs', 'app/server/pipeline/demo.mjs', 'app/server/demo-prompt.mjs', 'app/server/demo-vendor/index.mjs', 'app/server/demo-vendor/sliders.mjs', 'app/server/demo-vendor/LICENSE', 'THIRD-PARTY-NOTICES.md', 'LICENSE', 'app/server/instant/lessons.json', 'docs/DETAIL.md', 'cordis.patch.yml', 'icon.svg', 'locale/zh.json']) {
      assert.ok(paths.includes(needed), `runtime file missing from tarball: ${needed}`);
    }
  });
} finally {
  await new Promise((resolve) => server.close(resolve));
  if (packDir) fs.rmSync(packDir, { recursive: true, force: true });
  fs.rmSync(dataDir, { recursive: true, force: true });
}

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
