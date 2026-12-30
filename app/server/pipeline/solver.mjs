// Independent solution pass. The fast planner writes the lesson structure, but with reasoning
// off it guesses on multi-step problems (the same geometry question came back with five
// different answers). This pass runs the model with reasoning enabled and the full output
// window, derives the answer on its own, and hands it to the planner as the reference
// solution. Token budget is not a constraint here — a correct answer is.

import { chatJson, MODELS, isAbortError } from '../llm.mjs';
import { solverMessages } from '../prompts.mjs';
import { makeLive } from '../live.mjs';
import { debugLog, errLine } from '../debug.mjs';

export const SOLVER_DEADLINE_MS = 180000;
const SOLVER_MAX_TOKENS = 32000;

const EFFORTS = new Set(['off', 'none', 'low', 'medium', 'high', 'max']);

/** Reasoning level for the solution pass (KAIQIAO_SOLVER_EFFORT overrides; default high). */
export function solverEffort() {
  const v = String(process.env.KAIQIAO_SOLVER_EFFORT || '').trim().toLowerCase();
  return EFFORTS.has(v) ? v : 'high';
}

/** KAIQIAO_SOLVER=0 turns the solution pass off (planner's own solution is used). */
export function solverEnabled() {
  return String(process.env.KAIQIAO_SOLVER || '').trim() !== '0';
}

/**
 * Solve the problem independently. Returns { answer, steps, model, effort, elapsedMs } or
 * null when the model could not produce a usable solution (the caller then keeps the
 * planner's own solution). Abort errors propagate.
 */
export async function solveProblem({ input, imageDataUrl, signal, onStage = () => {}, onLive = () => {}, deadline, effort }) {
  const t0 = Date.now();
  const limit = Number.isFinite(deadline) ? deadline : t0 + SOLVER_DEADLINE_MS;
  const model = imageDataUrl ? MODELS.vision : MODELS.architect;
  const effortId = effort || solverEffort();
  const live = makeLive({ kind: 'lesson', model, onLive });
  onStage('solve', '正在独立解题，核对答案…');
  try {
    const out = await chatJson({
      model,
      messages: solverMessages({ input, imageDataUrl }),
      temperature: 0.2,
      maxTokens: SOLVER_MAX_TOKENS,
      timeoutMs: Math.max(5000, Math.min(200000, limit - Date.now())),
      idleTimeoutMs: 90000,
      deadline: limit,
      retries: 1,
      signal,
      extra: { reasoning_effort: effortId },
      onDelta: (_piece, full) => live.update(full),
    });
    const j = out.json || {};
    const answer = typeof j.answer === 'string' ? j.answer.trim() : '';
    const steps = (Array.isArray(j.steps) ? j.steps : [])
      .filter((s) => s && (typeof s.title === 'string' || typeof s.body === 'string'))
      .slice(0, 8)
      .map((s) => ({
        title: String(s.title || '').trim(),
        body: String(s.body || '').trim(),
        formula: typeof s.formula === 'string' ? s.formula : '',
      }))
      .filter((s) => s.title || s.body);
    debugLog('solver', `ok effort=${effortId} answerChars=${answer.length} steps=${steps.length} finish=${out.finishReason || ''} elapsed=${Date.now() - t0}ms`);
    if (!answer) return null;
    return { answer, steps, model, effort: effortId, elapsedMs: Date.now() - t0 };
  } catch (e) {
    if (isAbortError(e)) throw e;
    debugLog('solver', `error effort=${effortId} ${errLine(e)} elapsed=${Date.now() - t0}ms`);
    return null;
  }
}
