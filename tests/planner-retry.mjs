// No-network planner regression: malformed visual configs must become a retryable
// validation error (not an exception), and answerNearMiss misses must surface as
// checks_failed rather than a green "verified" status.
// Run with: node tests/planner-retry.mjs

import assert from 'node:assert/strict';

// These cases test the planner's own solution path; the independent solution pass is covered in
// tests/generation-guard.mjs.
process.env.KAIQIAO_SOLVER = '0';
import { setDshLlm } from '../app/server/llm.mjs';
import { planLesson } from '../app/server/pipeline/planner.mjs';

const base = (overrides = {}) => ({
  kind: 'lesson',
  lesson: {
    meta: { title: '数轴上的 x', subject: '初中数学 · 数轴', summary: '拖动 x 看它在数轴上的位置', domain: 'math' },
    diagnosis: { bigIdea: '数轴上的点对应一个数', whyHard: '容易把位置和距离混在一起' },
    visual: {
      tool: 'number_line',
      title: 'x 在数轴上的位置',
      caption: '拖动 x，观察它到 0 的距离',
      config: {
        min: 0, max: 20, step: 1,
        points: [{ expr: 'x', label: 'x' }],
        arcs: [],
        segments: [],
      },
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

let queue = [];
let calls = 0;
const llm = {
  async resolveModelInfo() {
    return { reasoning: { efforts: [{ id: 'off', name: 'off' }, { id: 'low', name: 'low' }] } };
  },
  stream() {
    calls++;
    const content = queue.shift() ?? JSON.stringify(base());
    return (async function* () {
      yield { type: 'text-delta', index: 0, text: content };
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 10 } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })();
  },
};
setDshLlm(llm, { provider: 'mock', model: 'mock-model' }, null);

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.error(`FAIL ${name} — ${e.message}`);
  }
}

// 1. A non-array visual field must be caught by the planner and retried, not thrown.
{
  const malformed = base();
  malformed.lesson.visual.config.points = 'oops';
  queue = [JSON.stringify(malformed), JSON.stringify(base())];
  calls = 0;
  const out = await planLesson({ input: '数轴', visualize: true });
  check('malformed visual config retries and succeeds', () => {
    assert.equal(out.kind, 'lesson');
    assert.equal(calls, 2, `expected 2 model calls, got ${calls}`);
    assert.equal(out.verification.status, 'verified');
  });
}

// 2. A heuristic answer miss must surface as checks_failed, not verified.
{
  const wrong = base({ solution: { answer: '12', steps: [{ title: '第 1 步', body: '...' }] } });
  queue = [JSON.stringify(wrong)];
  calls = 0;
  const out = await planLesson({ input: '数轴', visualize: true });
  check('answer heuristic miss becomes checks_failed', () => {
    assert.equal(out.kind, 'lesson');
    assert.equal(calls, 1);
    assert.equal(out.verification.status, 'checks_failed');
    assert.equal(out.verification.allChecksPass, false);
    assert.ok(out.verification.checks.some((c) => c.pass === false));
  });
}

// 3. A clean lesson still reports verified and allChecksPass.
{
  queue = [JSON.stringify(base())];
  calls = 0;
  const out = await planLesson({ input: '数轴', visualize: true });
  check('clean lesson remains verified', () => {
    assert.equal(out.kind, 'lesson');
    assert.equal(out.verification.status, 'verified');
    assert.equal(out.verification.allChecksPass, true);
    assert.ok(out.verification.checks.every((c) => c.pass === true));
  });
}

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
