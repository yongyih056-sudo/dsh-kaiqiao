import React, { useEffect, useRef, useState } from 'react';
import VisualExperience from './VisualExperience.jsx';
import SolutionCard from './SolutionCard.jsx';
import TutorPanel from './TutorPanel.jsx';
import VerificationBadge from './VerificationBadge.jsx';
import NoticeBar from './NoticeBar.jsx';
import { IconArrowLeft, IconArrowRight, IconChat } from './Icons.jsx';

export default function LessonView({
  session, spec, graded, hasQuiz, onOpenQuiz,
  chat, asking, onSend, followups, apiRef, onVars, onHome,
  notice, onDismissNotice, onRetryNotice, noticeBusy,
}) {
  const [tutorOpen, setTutorOpen] = useState(false);
  const rootRef = useRef(null);
  const titleRef = useRef(null);
  const tutorBtnRef = useRef(null);
  const wasTutorOpenRef = useRef(false);
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && window.innerWidth <= 1020);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const measure = () => setCompact(el.clientWidth <= 1020);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { if (!compact) setTutorOpen(false); }, [compact]);
  // Entering a lesson (from home, a shelf card, or a finished generation) should land focus on
  // the lesson heading so keyboard/screen-reader users know the view changed.
  useEffect(() => { if (!notice) titleRef.current?.focus({ preventScroll: true }); }, [session.id]);
  useEffect(() => {
    if (wasTutorOpenRef.current && !tutorOpen) tutorBtnRef.current?.focus();
    wasTutorOpenRef.current = tutorOpen;
  }, [tutorOpen]);
  // text_steps 本身就是完整讲解（引入 → 步骤 → 例子 → 一句话），再叠一张讲解与答案卡就是同一段话讲两遍
  const isTextSteps = spec.experience?.kind === 'visual' && spec.experience.visual?.tool === 'text_steps';
  const tutorHidden = compact && !tutorOpen;
  const drawerOpen = compact && tutorOpen;

  return (
    <main className="lesson-page" ref={rootRef}>
      {/* While the narrow-screen tutor drawer is open, the lesson behind it is inert. */}
      <div className="lesson-main" inert={drawerOpen || undefined}>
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
        <header className="course-head">
          <button type="button" className="crumb-back" onClick={onHome}><IconArrowLeft size={17} />题目</button>
          <div className="course-subject">{spec.meta.subject}</div>
          <h1 className="course-title" ref={titleRef} tabIndex={-1}>{spec.meta.title}</h1>
          <div className="course-tools">
            <VerificationBadge verification={session.verification} />
            <div className="lesson-dock">
              <button
                ref={tutorBtnRef}
                type="button"
                className="btn ghost dock-tutor"
                onClick={() => setTutorOpen(true)}
                aria-expanded={tutorOpen}
                aria-controls="kq-tutor"
              ><IconChat size={18} />问老师</button>
              {hasQuiz && (
                <button type="button" className="btn primary dock-primary" onClick={onOpenQuiz}>
                  {graded ? '测验结果' : '小测一下'}<IconArrowRight size={18} />
                </button>
              )}
            </div>
          </div>
        </header>

        <div className="lesson-body">
          {spec.experience?.kind === 'visual' && (
            <section className="exp-shell card is-visual" aria-label="互动体验">
              <VisualExperience key={session.id} visual={spec.experience.visual} apiRef={apiRef} onVars={onVars} />
            </section>
          )}
          {!isTextSteps && <SolutionCard solution={spec.solution} />}
        </div>
      </div>

      <div
        className={`tutor-backdrop ${tutorOpen ? 'open' : ''}`}
        onClick={() => setTutorOpen(false)}
        aria-hidden="true"
      />
      <aside
        id="kq-tutor"
        className={`tutor-col ${tutorOpen ? 'open' : ''}`}
        aria-label="问老师"
        aria-hidden={tutorHidden || undefined}
        inert={tutorHidden}
      >
        <TutorPanel
          key={session.id}
          open={drawerOpen}
          messages={chat} asking={asking} onSend={onSend} followups={followups}
          opening={spec.tutor?.opening} onClose={() => setTutorOpen(false)}
        />
      </aside>
    </main>
  );
}
