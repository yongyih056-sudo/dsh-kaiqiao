// Input triage + homework check.
//   lesson   → a single question/concept → the full interactive-lesson pipeline
//   homework → several questions / a worksheet → check them one by one
//   none     → not learning material (blurry photo, a wall, chit-chat) → short reply, no generation

import { chatJson, MODELS } from '../llm.mjs';
import { triageMessages, homeworkMessages } from '../prompts.mjs';

const GREETING_RE = /^(你好|您好|嗨|哈喽|hello|hi|hey|在吗|在不在|谢谢|谢了|好的|好|嗯+|哦+|哈哈+|呵呵|测试|test|你是谁|你叫什么|早上好|下午好|晚上好)[\s!！。.~～?？,，、]*$/i;
const GARBAGE_RE = /^[\s\d\p{P}\p{S}]{1,12}$/u;

/**
 * Instant local triage for obvious cases (no network, <1ms).
 * Returns {kind:'none', note} or null when the model should decide.
 */
export function quickTriage({ input, imageDataUrl }) {
  if (imageDataUrl) return null;
  const t = String(input || '').trim();
  if (!t) return null;
  if (GREETING_RE.test(t)) {
    return { kind: 'none', note: '你好呀。把一道题、一张作业照片，或者一个不懂的概念交给我，我们就从它开始。' };
  }
  if (GARBAGE_RE.test(t) && !/\d/.test(t)) {
    return { kind: 'none', note: '这段内容我没看出要弄懂什么。可以直接把题目写下来，或者说说哪里卡住了。' };
  }
  return null;
}

export async function triageInput({ input, imageDataUrl, signal }) {
  const text = String(input || '').trim();
  const quick = quickTriage({ input: text, imageDataUrl });
  if (quick) return { ...quick, questions: [] };
  const out = await chatJson({
    model: MODELS.vision,
    messages: triageMessages({ input: text, imageDataUrl }),
    temperature: 0.1, maxTokens: 1500, timeoutMs: 45000, retries: 2, signal, extra: { reasoning_effort: 'none' },
  });
  const j = out.json || {};
  if (!['lesson', 'homework', 'none'].includes(j.kind)) {
    throw new Error('triage returned an unrecognised kind');
  }
  const kind = j.kind;
  return {
    kind,
    note: typeof j.note === 'string' ? j.note.slice(0, 80) : '',
    questions: Array.isArray(j.questions) ? j.questions.slice(0, 30).map((q, i) => ({ id: String(q?.id ?? i + 1), text: String(q?.text ?? '').slice(0, 200) })) : [],
  };
}

// Whole-homework wall clock: one slow question must not keep the panel spinning forever.
export const HOMEWORK_DEADLINE_MS = 120000;

export async function checkHomework({ input, imageDataUrl, questions, signal, deadline }) {
  const limit = Number.isFinite(deadline) ? deadline : Date.now() + HOMEWORK_DEADLINE_MS;
  const out = await chatJson({
    model: MODELS.architect,
    messages: homeworkMessages({ input, imageDataUrl, questions }),
    temperature: 0.2, maxTokens: 6000, timeoutMs: 90000, idleTimeoutMs: 40000, deadline: limit,
    retries: 2, signal, extra: { reasoning_effort: 'none' },
  });
  const j = out.json || {};
  const items = (Array.isArray(j.items) ? j.items : []).map((it, i) => ({
    n: Number.isFinite(Number(it?.n)) ? Number(it.n) : i + 1,
    question: String(it?.question ?? '').slice(0, 300),
    answer: String(it?.answer ?? '').slice(0, 200),
    steps: Array.isArray(it?.steps) ? it.steps.slice(0, 6).map((s) => String(s).slice(0, 160)) : [],
    note: it?.note ? String(it.note).slice(0, 160) : '',
    verdict: ['correct', 'wrong', 'unknown'].includes(it?.verdict) ? it.verdict : 'unknown',
  })).filter((it) => it.question);
  if (!items.length) throw new Error('homework check returned no items');
  return {
    title: String(j.title || '作业检查').slice(0, 40),
    subject: String(j.subject || '').slice(0, 40),
    summary: String(j.summary || '').slice(0, 300),
    items,
    weakPoints: Array.isArray(j.weakPoints) ? j.weakPoints.slice(0, 5).map((s) => String(s).slice(0, 120)) : [],
    nextSteps: Array.isArray(j.nextSteps) ? j.nextSteps.slice(0, 5).map((s) => String(s).slice(0, 120)) : [],
  };
}
