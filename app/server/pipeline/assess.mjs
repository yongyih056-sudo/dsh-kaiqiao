// Optional self-check quiz: multiple-choice only, deterministic, zero model calls.
// A lesson does not require a quiz; when one exists the learner may take it or skip it.

const norm = (s) => String(s ?? '').toLowerCase().replace(/[\s，。,.!！?？、；;:："'“”‘’()（）]/g, '');

export function quizQuestions(spec) {
  return (spec?.assessment || []).filter((q) => q && q.type === 'mcq' && Array.isArray(q.options) && q.options.length >= 2);
}

function gradeChoice(q, response) {
  const r = String(response ?? '');
  if (norm(r) === norm(q.answer)) return true;
  const idx = q.options?.findIndex((o) => norm(o) === norm(r));
  if (idx >= 0) return norm(q.options[idx]) === norm(q.answer);
  return false;
}

function unansweredResult(q) {
  return { id: q.id, type: 'mcq', response: '', answered: false, correct: false, score: 0, feedback: `这题没有作答。正确答案是「${q.answer}」。${q.explain || ''}`.trim() };
}

export function gradeAnswers({ spec, answers }) {
  const results = {};
  for (const q of quizQuestions(spec)) {
    const raw = answers?.[q.id];
    if (raw === undefined || raw === null || String(raw).trim() === '') { results[q.id] = unansweredResult(q); continue; }
    const correct = gradeChoice(q, raw);
    results[q.id] = {
      id: q.id, type: 'mcq', response: String(raw), answered: true,
      correct, score: correct ? 1 : 0,
      feedback: correct ? (q.explain || '答对了。') : `再想想：${q.hint || q.explain || '回到互动里观察一下。'}`,
      misconception: correct ? null : (q.misconception || null),
    };
  }
  return results;
}

export function summarize(spec, results) {
  const questions = quizQuestions(spec);
  const items = questions.map((q) => results?.[q.id]).filter(Boolean);
  const correctCount = items.filter((r) => r.correct === true).length;
  const unanswered = questions.filter((q) => { const r = results?.[q.id]; return !r || r.answered === false || String(r.response ?? '').trim() === ''; }).length;
  const answered = questions.length - unanswered;
  const misconceptionHits = [...new Set(items.filter((r) => r.misconception && r.correct === false).map((r) => r.misconception))];
  const byId = Object.fromEntries((spec.diagnosis?.misconceptions || []).map((m) => [m.id, m.text]));
  return {
    score: questions.length ? Math.round((correctCount / questions.length) * 100) / 100 : 0,
    answered, total: questions.length, unanswered, correctCount,
    misconceptionHits: misconceptionHits.map((id) => ({ id, text: byId[id] || id })),
  };
}
