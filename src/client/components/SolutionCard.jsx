import React from 'react';
import Markdown from './Markdown.jsx';
import { IconBulb, IconCheck } from './Icons.jsx';

/** The clear answer + worked steps every lesson must give. Visible before the interactive tool. */
export default function SolutionCard({ solution }) {
  if (!solution || !solution.answer) return null;
  const steps = Array.isArray(solution.steps) ? solution.steps : [];
  return (
    <section className="solution-card card" aria-label="讲解与答案">
      <div className="solution-head">
        <span className="solution-icon"><IconBulb size={19} /></span>
        <div>
          <div className="solution-kicker">讲解与答案</div>
          <div className="solution-answer"><span className="solution-answer-tag"><IconCheck size={15} />答案</span><div className="solution-answer-text"><Markdown text={solution.answer} /></div></div>
        </div>
      </div>
      {steps.length > 0 && (
        <ol className="solution-steps">
          {steps.map((s, i) => (
            <li key={i}>
              <div className="solution-step-head"><span className="solution-step-num">{i + 1}</span><span className="solution-step-title">{s.title || `第 ${i + 1} 步`}</span></div>
              {s.body && <div className="solution-step-body"><Markdown text={s.body} /></div>}
              {/* formula often carries LaTeX from the model; render through Markdown/KaTeX like body text */}
              {s.formula && <div className="solution-formula"><Markdown text={s.formula} /></div>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
