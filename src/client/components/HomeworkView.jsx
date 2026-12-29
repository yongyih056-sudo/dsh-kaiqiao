import React, { useEffect, useRef } from 'react';
import Markdown from './Markdown.jsx';
import NoticeBar from './NoticeBar.jsx';
import { IconArrowLeft, IconArrowRight, IconCheck, IconClose, IconAlert, IconBulb } from './Icons.jsx';

const VERDICT = {
  correct: { label: '✓ 对', cls: 'good', Icon: IconCheck },
  wrong: { label: '✗ 错', cls: 'low', Icon: IconClose },
  unknown: { label: '没看清作答', cls: 'neutral', Icon: IconAlert },
};

export default function HomeworkView({ hw, onLesson, onHome, notice, onDismissNotice, onRetryNotice, noticeBusy }) {
  const items = hw.items || [];
  const right = items.filter((i) => i.verdict === 'correct').length;
  const wrong = items.filter((i) => i.verdict === 'wrong').length;
  const titleRef = useRef(null);
  // Entering a homework review is a route change: move focus to its heading. If the view was
  // re-mounted by a failed “看互动讲解”, let NoticeBar put focus on the retry action instead.
  useEffect(() => { if (!notice) titleRef.current?.focus({ preventScroll: true }); }, []);
  return (
    <main className="hw-page">
      <button type="button" className="crumb-back" onClick={onHome}><IconArrowLeft size={17} />题目</button>
      {notice && (
        <div className="view-notice">
          <NoticeBar
            notice={notice}
            onRetry={notice.retry ? onRetryNotice : undefined}
            retryDisabled={noticeBusy}
            onDismiss={() => { onDismissNotice?.(); titleRef.current?.focus({ preventScroll: true }); }}
          />
        </div>
      )}
      <div className="hw-head">
        <div>
          <div className="course-subject">{hw.subject || '作业检查'}</div>
          <h1 className="hw-title" ref={titleRef} tabIndex={-1}>{hw.title}</h1>
        </div>
        <div className="hw-stats">
          <span className="pill good">对 {right} 题</span>
          <span className="pill low">错 {wrong} 题</span>
          <span className="pill neutral">共 {items.length} 题</span>
        </div>
      </div>
      {hw.summary && <div className="hw-summary card"><Markdown text={hw.summary} /></div>}

      <div className="hw-items">
        {items.map((it) => {
          const v = VERDICT[it.verdict] || VERDICT.unknown;
          const VIcon = v.Icon;
          return (
            <article key={it.n} className={`hw-item card ${it.verdict === 'wrong' ? 'is-wrong' : it.verdict === 'correct' ? 'is-right' : ''}`}>
              <div className="hw-item-head">
                <span className="hw-n">第 {it.n} 题</span>
                <span className={`pill ${v.cls}`}><VIcon size={15} />{v.label.replace(/^[✓✗]\s*/, '')}</span>
              </div>
              <div className="hw-q">{it.question}</div>
              <div className="hw-answer-row"><span className="hw-answer-label">答案</span><span className="hw-a">{it.answer}</span></div>
              {it.steps?.length > 0 && (
                <ol className="hw-steps">{it.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
              )}
              {it.note && <div className="hw-note"><IconBulb size={16} /><span>{it.note}</span></div>}
              <button type="button" className="btn ghost sm hw-btn" onClick={() => onLesson(it.question)}>这道题没懂？看互动讲解<IconArrowRight size={16} /></button>
            </article>
          );
        })}
      </div>

      {(hw.weakPoints?.length > 0 || hw.nextSteps?.length > 0) && (
        <div className="hw-tail">
          {hw.weakPoints?.length > 0 && (
            <div className="hw-block card warn"><div className="hw-h">薄弱点</div><ul>{hw.weakPoints.map((s, i) => <li key={i}>{s}</li>)}</ul></div>
          )}
          {hw.nextSteps?.length > 0 && (
            <div className="hw-block card good"><div className="hw-h">下一步</div><ul>{hw.nextSteps.map((s, i) => <li key={i}>{s}</li>)}</ul></div>
          )}
        </div>
      )}
    </main>
  );
}
