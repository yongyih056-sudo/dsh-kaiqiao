// No-model regressions for the "clock keeps ticking" class of hangs:
//   - a stream that stalls without closing fails fast on the idle timeout
//   - a whole lesson/demo request shares one wall-clock deadline
//   - the streaming response always ends (error event) at the deadline
//   - live model progress (chars / preview / speed / attempt) reaches the client
// Run with: node tests/generation-guard.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.KAIQIAO_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kaiqiao-guard-test-'));
process.env.KAIQIAO_LESSON_DEADLINE_MS = '4000';
process.env.KAIQIAO_DEMO_DEADLINE_MS = '4000';

const { handler } = await import('../app/server/app.mjs');
const { setDshLlm, chat, LLMError, extractJson } = await import('../app/server/llm.mjs');
const { planLesson, PLAN_DEADLINE_MS, resolveMcqAnswer, validateAndBuild } = await import('../app/server/pipeline/planner.mjs');
const { livePreview, makeLive, stripThinking } = await import('../app/server/live.mjs');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- mock DSH llm ----------
let calls = 0;
let behavior = () => ({ type: 'text', text: 'ok' });
let solverReply = null; // set to a JSON string to answer the independent solution pass
let solverEffortSeen = [];
const llm = {
  async resolveModelInfo() { return { reasoning: { efforts: [{ id: 'off' }, { id: 'low' }, { id: 'high' }] } }; },
  stream(options) {
    calls += 1;
    const sysMsg = options.messages?.find((m) => m.role === 'system')?.content;
    const system = typeof sysMsg === 'string' ? sysMsg : Array.isArray(sysMsg) ? sysMsg.map((b) => b?.text || '').join('') : '';
    const isSolver = system.includes('独立、完整地解出题目');
    if (isSolver) {
      solverEffortSeen.push(options.reasoningEffort || '');
      if (solverReply !== null) {
        return (async function* () {
          yield { type: 'text-delta', index: 0, text: solverReply };
          yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } };
          yield { type: 'finish', reason: { kind: 'stop' } };
        })();
      }
    }
    const plan = behavior();
    if (plan.type === 'stall') {
      // One delta, then the provider stops sending without ever closing the stream.
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: plan.first || '正在想' };
        await new Promise(() => {});
      })();
    }
    if (plan.type === 'slow-text') {
      return (async function* () {
        for (const piece of plan.pieces) {
          await sleep(plan.gap ?? 10);
          yield { type: 'text-delta', index: 0, text: piece };
        }
        yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } };
        yield { type: 'finish', reason: { kind: plan.finish || 'stop' } };
      })();
    }
    if (plan.type === 'max-tokens') {
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: plan.text || '{"partial":' };
        yield { type: 'finish', reason: { kind: 'max-tokens' } };
      })();
    }
    return (async function* () {
      yield { type: 'text-delta', index: 0, text: plan.text };
      yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })();
  },
};
setDshLlm(llm, { provider: 'mock', model: 'mock-model' }, null);

try {
  // 1. Idle timeout: a stalled stream fails long before the total timeout.
  {
    behavior = () => ({ type: 'stall' });
    const started = Date.now();
    let err = null;
    try {
      await chat({ model: 'm', messages: [{ role: 'user', content: 'hi' }], timeoutMs: 60000, idleTimeoutMs: 120 });
    } catch (e) { err = e; }
    const took = Date.now() - started;
    check('a stalled DSH stream fails on the idle timeout', err instanceof LLMError && err.status === 504 && took < 2000, `status=${err?.status} took=${took}ms`);
  }

  // 2. A stream that keeps sending chunks is not cut by the idle timer.
  {
    behavior = () => ({ type: 'slow-text', pieces: ['a', 'b', 'c', 'd'], gap: 60 });
    const out = await chat({ model: 'm', messages: [{ role: 'user', content: 'hi' }], timeoutMs: 5000, idleTimeoutMs: 200 });
    check('an active stream outlives the idle window', out.content === 'abcd', out.content);
  }

  // 3. The deadline bounds budget bumps: no retry starts after it.
  {
    calls = 0;
    behavior = () => ({ type: 'max-tokens', text: '{"partial":' });
    const started = Date.now();
    let err = null;
    try {
      await chat({ model: 'm', messages: [{ role: 'user', content: 'hi' }], maxTokens: 1000, timeoutMs: 5000, deadline: Date.now() + 50 });
    } catch (e) { err = e; }
    const took = Date.now() - started;
    check('chat never starts a budget-bump retry past the deadline', err instanceof LLMError && calls === 1 && took < 1000, `calls=${calls} status=${err?.status} took=${took}ms`);
  }

  // 4. A lesson whose budget is already spent returns llm_timeout without calling the model.
  {
    calls = 0;
    const out = await planLesson({ input: '一次函数', deadline: Date.now() + 500 });
    check('planLesson stops at its deadline instead of retrying', out.kind === 'error' && out.errorCode === 'llm_timeout' && calls === 0, JSON.stringify({ kind: out.kind, code: out.errorCode, calls }));
  }

  // 5. Live progress helpers.
  {
    const lessonRaw = '{"meta":{"title":"一次函数","summary":"看 k 怎样改变直线"}}';
    const p = livePreview(lessonRaw, 'lesson');
    check('lesson preview shows readable prose fields', p.includes('一次函数') && p.includes('看 k 怎样改变直线'), p);
    const demoRaw = '{"title":"t","html":"<canvas></canvas>\\n<script>let k=1;</script>"}';
    const d = livePreview(demoRaw, 'demo');
    check('demo preview shows the html source being written', d.includes('<canvas>') && d.includes('let k=1;'), d);
    check('thinking blocks are stripped from the preview', stripThinking('a<think>secret</think>b') === 'ab' && stripThinking('a<think>secret') === 'a');
    const seen = [];
    const live = makeLive({ kind: 'lesson', model: 'mock-model', throttleMs: 0, onLive: (s) => seen.push(s) });
    live.update('{"meta":{"title":"标题一');
    live.update('{"meta":{"title":"标题一","summary":"说明二"}}');
    const last = seen[seen.length - 1];
    check('makeLive reports chars, speed and attempt', seen.length === 2 && last.chars > 0 && last.speed > 0 && last.attempt === 1 && last.preview.includes('标题一'), JSON.stringify(last));
    live.update('{"meta":{"title":"新的一次"');
    check('a restarted stream bumps the request attempt', seen[seen.length - 1].attempt === 2, String(seen[seen.length - 1].attempt));
  }

  // ---------- route level ----------
  const server = http.createServer((req, res) => handler(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function post(url, body) {
    const res = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    const lines = text.trim().split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    return { status: res.status, lines };
  }
  const lesson = (title) => JSON.stringify({
    kind: 'lesson',
    lesson: {
      meta: { title, subject: '初中数学 · 一次函数', summary: '拖动 k 看直线', domain: 'math' },
      diagnosis: { bigIdea: 'k 决定倾斜程度', whyHard: '容易把 k 和 b 混在一起' },
      visual: {
        tool: 'number_line', title: 'k 的位置', caption: '拖动 k',
        config: { min: 0, max: 20, step: 1, points: [{ expr: 'k', label: 'k' }], arcs: [], segments: [] },
        controls: [{ id: 'k', label: 'k', min: 0, max: 20, step: 1, value: 13 }],
        readouts: [{ label: 'k', expr: 'k', accent: true }],
        notes: ['拖动 k 看看'],
      },
      solution: { answer: 'k = 13', steps: [{ title: '第 1 步', body: '把 k 放到 13。' }] },
      tutor: { opening: '先拖一拖 k。', followups: [] },
      assessment: [],
    },
  });

  // 6. The lesson route streams live progress and still ends with done.
  {
    process.env.KAIQIAO_LESSON_DEADLINE_MS = '30000';
    const whole = lesson('一次函数');
    behavior = () => ({ type: 'slow-text', pieces: [whole.slice(0, 40), whole.slice(40, 90), whole.slice(90)], gap: 5 });
    const r = await post('/api/kaiqiao/lesson', { input: '一次函数 y=kx 中 k 的作用' });
    const liveEvents = r.lines.filter((e) => e.live);
    const done = r.lines.find((e) => e.done);
    check('lesson route streams live progress events', liveEvents.length > 0 && liveEvents.some((e) => e.live.chars > 0 && e.live.model), `events=${liveEvents.length}`);
    check('lesson route still finishes with done after live events', r.status === 200 && done?.kind === 'lesson' && Boolean(done?.session?.id), JSON.stringify({ kind: done?.kind }));
  }

  // 7. A model that never answers: the route ends with llm_timeout quickly, not never.
  {
    process.env.KAIQIAO_LESSON_DEADLINE_MS = '30000';
    process.env.KAIQIAO_PLAN_IDLE_MS = '200';
    behavior = () => ({ type: 'stall' });
    const started = Date.now();
    const r = await post('/api/kaiqiao/lesson', { input: '证明勾股定理的三种方法并比较它们的适用范围，这是一道需要多想一会儿的题' });
    const took = Date.now() - started;
    const err = r.lines.find((e) => e.error);
    check('a stalled lesson request ends with llm_timeout on the idle timeout', r.status === 200 && err?.error?.code === 'llm_timeout' && took < 4000, `code=${err?.error?.code} took=${took}ms`);
  }

  // 8. A request whose deadline is already too short for one call ends with llm_timeout at once.
  {
    process.env.KAIQIAO_LESSON_DEADLINE_MS = '4000';
    delete process.env.KAIQIAO_PLAN_IDLE_MS;
    behavior = () => ({ type: 'stall' });
    calls = 0;
    const started = Date.now();
    const r = await post('/api/kaiqiao/lesson', { input: '证明勾股定理的三种方法并比较它们的适用范围' });
    const took = Date.now() - started;
    const err = r.lines.find((e) => e.error);
    check('a lesson request past its deadline ends with llm_timeout without calling the model', r.status === 200 && err?.error?.code === 'llm_timeout' && calls === 0 && took < 2000, `code=${err?.error?.code} calls=${calls} took=${took}ms`);
  }

  // 9. Same for the demo route: with no time left for a reply it fails fast and closes.
  {
    behavior = () => ({ type: 'stall' });
    const started = Date.now();
    const r = await post('/api/kaiqiao/demo', { input: '一次函数 y=kx 中 k 的作用' });
    const took = Date.now() - started;
    const err = r.lines.find((e) => e.error);
    check('a demo request past its deadline ends with llm_timeout', r.status === 200 && err?.error?.code === 'llm_timeout' && took < 2000, `code=${err?.error?.code} took=${took}ms`);
  }

  // 9. Demo route streams live progress for a working model.
  {
    process.env.KAIQIAO_DEMO_DEADLINE_MS = '60000';
    behavior = () => ({ type: 'slow-text', pieces: ['{"title":"一次函数","subject":"初中数学 · 一次函数","summary":"拖动 k","question":"q","html":"<canvas id=\\"c\\"></canvas><input type=\\"range\\" min=\\"-1\\" max=\\"1\\"><script>let k=1;</script>"}'], gap: 5 });
    const r = await post('/api/kaiqiao/demo', { input: '一次函数 y=kx 中 k 的作用' });
    const liveEvents = r.lines.filter((e) => e.live);
    const done = r.lines.find((e) => e.done);
    check('demo route streams live html progress', liveEvents.length > 0 && liveEvents.some((e) => e.live.preview.includes('<canvas')), `events=${liveEvents.length}`);
    check('demo route finishes with done', done?.kind === 'demo' && Boolean(done?.session?.id), JSON.stringify({ kind: done?.kind }));
  }

  check('default lesson deadline is a bounded value', Number.isFinite(PLAN_DEADLINE_MS) && PLAN_DEADLINE_MS > 0 && PLAN_DEADLINE_MS <= 300000, String(PLAN_DEADLINE_MS));

  // 13. A missing closing brace and fields mis-nested under solution are repaired.
  {
    const cut = '{"kind":"lesson","lesson":{"meta":{"title":"t"},"solution":{"answer":"2","steps":[{"title":"a","body":"b"}],"visual":{"tool":"text_steps"},"tutor":{"opening":"o"}}}';
    const j = extractJson(cut);
    check('extractJson closes a missing final brace', j?.lesson?.solution?.visual?.tool === 'text_steps', JSON.stringify(j).slice(0, 90));
    const parsed = JSON.parse(lesson('一次函数'));
    const L = parsed.lesson;
    L.solution.visual = L.visual; delete L.visual;
    L.solution.tutor = L.tutor; delete L.tutor;
    L.solution.assessment = L.assessment; delete L.assessment;
    const res = validateAndBuild(L, true);
    check('validateAndBuild hoists visual/tutor/assessment nested inside solution', res.ok && res.spec.experience.visual.tool === 'number_line', JSON.stringify(res.ok ? res.spec.experience.visual.tool : res.errors));
  }

  // 12. The independent solution pass (reasoning on) owns the lesson's final answer.
  {
    process.env.KAIQIAO_LESSON_DEADLINE_MS = '30000';
    solverReply = JSON.stringify({ answer: 'HF=2', steps: [{ title: '第 1 步：证角', body: '由外角得 ∠AFB=2∠ACB' }, { title: '第 2 步：算线段', body: '两式相减得 HF=2' }] });
    solverEffortSeen = [];
    behavior = () => ({ type: 'text', text: lesson('一次函数') });
    const r = await post('/api/kaiqiao/lesson', { input: '等腰三角形综合题' });
    const done = r.lines.find((e) => e.done);
    const s = done?.session;
    check('solver answer and steps replace the planner solution', s?.spec?.solution?.answer === 'HF=2' && s?.spec?.solution?.steps?.length === 2 && s.spec.solution.steps[0].title === '第 1 步：证角', JSON.stringify(s?.spec?.solution?.answer));
    check('solver runs with reasoning high and is recorded in verification', solverEffortSeen.includes('high') && s?.verification?.models?.solver === 'mock-model', JSON.stringify({ efforts: solverEffortSeen, models: s?.verification?.models }));
    solverReply = null;
  }

  // 10. Model JSON repair: raw quotes/newlines inside strings, trailing commas, think blocks.
  {
    const quoted = extractJson('{"body":"他说"好"就走了","meta":{"ok":true}}');
    check('extractJson repairs unescaped quotes inside a string', quoted.body === '他说"好"就走了' && quoted.meta.ok === true, JSON.stringify(quoted));
    const loose = extractJson('{\n"a":"第一行\n第二行",\n"b":[1,2,],\n"c":"x, }",\n}');
    check('extractJson repairs raw newlines and trailing commas', loose.a === '第一行\n第二行' && loose.b.length === 2 && loose.c === 'x, }', JSON.stringify(loose));
    const think = extractJson('<think>想一想</think>\n```json\n{"kind":"lesson"}\n```');
    check('extractJson strips think blocks and fences', think.kind === 'lesson', JSON.stringify(think));
  }

  // 11. MCQ answer given as a bare option letter maps to the option text.
  {
    check('mcq letter answer maps to a prefixed option', resolveMcqAnswer(['A. 3 厘米', 'B. 4 厘米'], 'B') === 'B. 4 厘米');
    check('mcq letter answer maps by position for plain options', resolveMcqAnswer(['3 厘米', '4 厘米'], 'B') === '4 厘米');
    check('mcq full-text answer is kept as is', resolveMcqAnswer(['A. 3', 'B. 4'], 'B. 4') === 'B. 4');
    check('mcq unknown answer is not invented', resolveMcqAnswer(['A. 3', 'B. 4'], 'Z') === 'Z');
  }

  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
} catch (e) {
  console.error('guard test crashed:', e);
  check('guard test completed without throwing', false, String(e?.message || e));
} finally {
  fs.rmSync(process.env.KAIQIAO_DATA_DIR, { recursive: true, force: true });
}

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) console.log('FAILED:\n' + failed.map((f) => `- ${f.name}`).join('\n'));
process.exitCode = failed.length ? 1 : 0;
