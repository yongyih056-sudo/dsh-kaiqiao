import React, { useEffect, useRef, useState } from 'react';
import Markdown from './Markdown.jsx';
import { IconClose, IconCheck, IconArrowRight, IconArrowLeft, IconRefresh } from './Icons.jsx';

// Inline fallback keeps live-region text hidden even before the .sr-only utility lands in styles.css.
const SR_ONLY = {
  position: 'absolute', width: 1, height: 1, padding: 0, margin: -1,
  overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0,
};

/** Optional multiple-choice self-check. Never required, never blocks the lesson. */
export default function QuizOverlay({
  spec, answers, onAnswer, onClose, onSubmit, grading, gradeError, results, summary, graded, onRetake, onRetryGrade,
}) {
  const questions = (spec.assessment || []).filter((q) => q && q.type === 'mcq' && Array.isArray(q.options) && q.options.length >= 2);
  const firstUnanswered = () => { const i = questions.findIndex((q) => String(answers?.[q.id] ?? '').trim() === ''); return i < 0 ? 0 : i; };
  const [idx, setIdx] = useState(firstUnanswered);
  const overlayRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const prevIdxRef = useRef(idx);
  onCloseRef.current = onClose;

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);
  useEffect(() => { overlayRef.current?.scrollTo({ top: 0 }); }, [graded, idx]);
  useEffect(() => {
    const el = overlayRef.current;
    if (!el) return undefined;
    const prev = document.activeElement;
    const focusables = () => Array.from(el.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter((node) => node.getClientRects().length > 0);
    const initial = el.querySelector('button.quiz-opt[tabindex="0"]') || el.querySelector('button.quiz-opt') || el.querySelector('.quiz-summary-actions .btn') || el.querySelector('.quiz-topbar .btn') || focusables()[0];
    if (initial) initial.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (e.key !== 'Tab') return;
      if (!el.contains(document.activeElement)) return;
      const list = focusables();
      if (!list.length) { e.preventDefault(); return; }
      const firstEl = list[0];
      const lastEl = list[list.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) { e.preventDefault(); lastEl.focus(); }
      else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); firstEl.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) prev.focus();
    };
  }, []);
  useEffect(() => {
    const el = overlayRef.current;
    if (!el || el.contains(document.activeElement)) return;
    const target = grading
      ? el.querySelector('.quiz-card')
      : gradeError
        ? el.querySelector('.quiz-error .btn.primary') || el.querySelector('.quiz-error')
        : el.querySelector('button.quiz-opt, .quiz-summary-actions .btn, .quiz-topbar .btn') || el.querySelector('button');
    if (target) target.focus();
  }, [graded, grading, idx, gradeError]);
  useEffect(() => {
    if (prevIdxRef.current === idx) return;
    prevIdxRef.current = idx;
    if (grading || graded) return;
    overlayRef.current?.querySelector('button.quiz-opt[tabindex="0"]')?.focus();
  }, [idx, grading, graded]);

  const total = questions.length;
  const answeredCount = questions.filter((q) => String(answers?.[q.id] ?? '').trim() !== '').length;
  const safeIdx = Math.min(idx, Math.max(0, total - 1));
  const q = questions[safeIdx];
  const val = q ? (answers?.[q.id] ?? '') : '';
  const currentAnswered = String(val).trim() !== '';
  const isLast = safeIdx === total - 1;
  const safeSummary = summary || { score: 0, correctCount: 0, total, unanswered: 0 };
  const pct = Math.round((safeSummary.score || 0) * 100);
  const allCorrect = safeSummary.total > 0 && safeSummary.correctCount === safeSummary.total && !(safeSummary.unanswered > 0);
  const resultTitle = allCorrect ? '都答对了，不错！' : pct >= 85 ? '大部分都对了，再看看错的那道' : pct >= 60 ? '基本清楚，还有一点可以再看看' : '没关系，回到互动里再玩一玩';
  const liveText = graded
    ? `自测结果：${pct} 分，答对 ${safeSummary.correctCount} / ${safeSummary.total} 题${safeSummary.unanswered > 0 ? `，${safeSummary.unanswered} 题未作答` : ''}`
    : grading ? '正在批改' : `第 ${safeIdx + 1} 题，共 ${total} 题`;
  const errorBar = gradeError ? (
    <div className="inline-notice error quiz-error" role="alert" aria-live="assertive" aria-atomic="true" tabIndex={-1}>
      <div className="notice-icon" aria-hidden="true">!</div>
      <div className="notice-main">
        <div className="notice-title">批改没有完成</div>
        <div className="notice-msg">{gradeError.message || '批改没有完成，请再试一次。'}</div>
        {gradeError.hint && <div className="notice-hint">{gradeError.hint}</div>}
        <div className="notice-actions">
          <button type="button" className="btn primary sm" onClick={onRetryGrade || onSubmit} disabled={grading}><IconRefresh size={16} />再试一次</button>
          <button type="button" className="btn ghost sm" onClick={onClose}>先回讲解</button>
        </div>
      </div>
    </div>
  ) : null;

  if (!total) return null;

  const head = (
    <div className="quiz-topbar">
      <div className="quiz-topbar-inner">
        <div className="quiz-top-copy">
          <div className="quiz-kicker"><span className="quiz-kicker-dot" />{graded ? '自测结果' : '小测一下 · 可选'}</div>
          <div className="quiz-title" id="kq-quiz-title">{spec.meta.title}</div>
        </div>
        <button type="button" className="btn ghost sm" onClick={onClose}><IconClose size={16} />{graded ? '返回题目' : '先不做，回讲解'}</button>
      </div>
      <div className="sr-only" style={SR_ONLY} role="status" aria-live="polite" aria-atomic="true">{liveText}</div>
    </div>
  );

  if (grading) {
    return (
      <div className="quiz-overlay" ref={overlayRef} role="dialog" aria-modal="true" aria-labelledby="kq-quiz-title" aria-busy="true">
        {head}
        <div className="quiz-body">
          {errorBar}
          <div className="quiz-card card quiz-grading" tabIndex={-1}><div className="spinner" /><div className="quiz-grading-title">正在批改…</div></div>
        </div>
      </div>
    );
  }

  if (graded) {
    return (
      <div className="quiz-overlay" ref={overlayRef} role="dialog" aria-modal="true" aria-labelledby="kq-quiz-title">
        {head}
        <div className="quiz-body">
          <div className={`quiz-summary card ${pct >= 85 ? 'good' : pct >= 60 ? 'mid' : 'low'}`}>
            <div className="score-ring" style={{ '--pct': `${pct}%` }} role="img" aria-label={`${pct} 分`}>
              <div className="score-ring-inner"><span className="score-num">{pct}</span><span className="score-unit">分</span></div>
            </div>
            <div className="quiz-summary-text">
              <div className="quiz-summary-title">{resultTitle}</div>
              <div className="quiz-summary-sub">答对 {safeSummary.correctCount} / {safeSummary.total} 题{safeSummary.unanswered > 0 ? ` · ${safeSummary.unanswered} 题未作答` : ''}</div>
              <div className="quiz-summary-actions">
                <button type="button" className="btn ghost" onClick={onRetake}><IconRefresh size={17} />再测一次</button>
              </div>
            </div>
          </div>
          <div className="quiz-review-title">逐题回顾</div>
          {questions.map((qq, i) => {
            const r = results?.[qq.id];
            const ans = r?.response ?? answers?.[qq.id] ?? '';
            const answered = r ? r.answered !== false && String(ans).trim() !== '' : String(ans).trim() !== '';
            const correct = r?.correct === true;
            const state = !answered ? 'unanswered' : correct ? 'right' : 'wrong';
            return (
              <div key={qq.id} className={`quiz-q card ${state}`}>
                <div className="quiz-q-head">
                  <span className="quiz-q-num">{i + 1}</span>
                  <span className={`quiz-verdict ${state}`}>{state === 'right' ? <><IconCheck size={15} />答对了</> : state === 'wrong' ? <><IconClose size={15} />还不对</> : '未作答'}</span>
                </div>
                <div className="quiz-q-prompt"><Markdown text={qq.prompt} /></div>
                <div className="quiz-options review">
                  {qq.options.map((o, j) => {
                    const isRight = o === qq.answer;
                    const isPicked = String(ans) === String(o);
                    return (
                      <div key={j} className={`quiz-opt review ${isRight ? 'right' : ''} ${isPicked && !isRight ? 'wrong' : ''}`}>
                        <span className="opt-letter">{String.fromCharCode(65 + j)}</span>
                        <span className="opt-text">{o}</span>
                        {isRight && <span className="opt-mark ok"><IconCheck size={17} /></span>}
                        {isPicked && !isRight && <span className="opt-mark bad">✕</span>}
                        {isPicked && <span className="picked-tag">你的选择</span>}
                      </div>
                    );
                  })}
                </div>
                {r?.feedback && <div className={`quiz-feedback ${state === 'right' ? 'ok' : 'bad'}`}><div className="quiz-feedback-body"><Markdown text={r.feedback} /></div></div>}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="quiz-overlay" ref={overlayRef} role="dialog" aria-modal="true" aria-labelledby="kq-quiz-title">
      {head}
      <div className="quiz-body">
        {errorBar}
        <div className="quiz-progress">
          <div className="quiz-progress-text"><b>第 {safeIdx + 1} 题</b> / 共 {total} 题</div>
          <div className="quiz-progress-bar" aria-hidden="true">
            {questions.map((qq, i) => <span key={qq.id} className={`seg ${i === safeIdx ? 'now' : ''} ${String(answers?.[qq.id] ?? '').trim() !== '' ? 'done' : ''}`} />)}
          </div>
        </div>
        <div className="quiz-card card" tabIndex={-1}>
          <div className="quiz-q-prompt" id={`kq-quiz-prompt-${safeIdx}`}><Markdown text={q.prompt} /></div>
          <div className="quiz-options" role="radiogroup" aria-labelledby={`kq-quiz-prompt-${safeIdx}`}>
            {q.options.map((o, j) => {
              const selected = val === o;
              const tabbable = selected || (!q.options.some((opt) => val === opt) && j === 0);
              return (
                <button
                  key={j}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  tabIndex={tabbable ? 0 : -1}
                  className={`quiz-opt ${selected ? 'selected' : ''}`}
                  onClick={() => onAnswer(q.id, o)}
                  onKeyDown={(e) => {
                    if (!['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
                    e.preventDefault();
                    const dir = (e.key === 'ArrowDown' || e.key === 'ArrowRight') ? 1 : -1;
                    const next = e.key === 'Home' ? 0 : e.key === 'End' ? q.options.length - 1 : (j + dir + q.options.length) % q.options.length;
                    onAnswer(q.id, q.options[next]);
                    e.currentTarget.parentElement?.querySelectorAll('button.quiz-opt')?.[next]?.focus();
                  }}
                >
                  <span className="opt-letter">{String.fromCharCode(65 + j)}</span>
                  <span className="opt-text">{o}</span>
                  {selected && <span className="opt-mark ok"><IconCheck size={17} /></span>}
                </button>
              );
            })}
          </div>
        </div>
        <div className="quiz-nav">
          <button type="button" className="btn ghost" onClick={() => setIdx(Math.max(0, safeIdx - 1))} disabled={safeIdx === 0}><IconArrowLeft size={17} />上一题</button>
          <div className="quiz-nav-hint" role="status" aria-live="polite">{!currentAnswered ? '选一个答案就能继续' : isLast && answeredCount < total ? `还有 ${total - answeredCount} 题没选` : isLast ? '可以提交了' : ''}</div>
          {isLast ? (
            <button type="button" className="btn primary" onClick={onSubmit} disabled={!currentAnswered || answeredCount < total || grading}><IconCheck size={18} />提交</button>
          ) : (
            <button type="button" className="btn primary" onClick={() => setIdx(safeIdx + 1)} disabled={!currentAnswered}>下一题<IconArrowRight size={18} /></button>
          )}
        </div>
      </div>
    </div>
  );
}
