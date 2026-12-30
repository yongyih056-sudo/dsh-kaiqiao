import React, { useEffect, useState } from 'react';
import { IconClose, IconCheck, IconCamera, IconBulb, IconShield } from './Icons.jsx';

// Inline fallback keeps the live status hidden even before the .sr-only utility lands in styles.css.
const SR_ONLY = {
  position: 'absolute', width: 1, height: 1, padding: 0, margin: -1,
  overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0,
};

const LESSON_STEPS = [
  { key: 'read', label: '读懂题目', desc: '看清题目和已知条件', Icon: IconCamera },
  { key: 'plan', label: '组织讲法', desc: '配置形象化工具，或整理文字讲解', Icon: IconBulb },
  { key: 'check', label: '快速自检', desc: '检查结构、公式和读数', Icon: IconShield },
];
const DEMO_STEPS = [
  { key: 'read', label: '读懂题目', desc: '看清题目和已知条件', Icon: IconCamera },
  { key: 'build', label: '设计互动', desc: '把关键关系做成可操作的演示', Icon: IconBulb },
  { key: 'check', label: '安全检查', desc: '检查页面结构、脚本与离线运行', Icon: IconShield },
];

function stepOf(stage) {
  if (stage === 'understand' || stage === 'design' || stage === 'build') return 1;
  if (stage === 'verify' || stage === 'repair' || stage === 'check') return 2;
  return 0;
}

function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function GenerationView({ job, onCancel }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const isDemo = job.kind === 'demo';
  const steps = isDemo ? DEMO_STEPS : LESSON_STEPS;
  const cur = stepOf(job.stage);
  const elapsed = now - (job.startedAt || now);
  const slow = elapsed > 100000;
  const title = isDemo ? '正在生成互动演示' : '正在为这道题准备一节课';
  const kicker = isDemo ? 'AI 老师正在做演示' : 'AI 老师正在备课';
  return (
    <main className="gen-page">
      <div className="gen-card card" aria-busy="true">
        <div className="sr-only" style={SR_ONLY} role="status" aria-live="polite" aria-atomic="true">
          {slow ? '模型思考得有点久，再等一下' : title}。当前步骤：{steps[cur].label}，{job.detail || steps[cur].desc}。
        </div>
        <div className="gen-top">
          <div className="gen-orb"><span /><span /><span /></div>
          <div>
            <div className="gen-kicker">{kicker}</div>
            <h1 className="gen-title">{slow ? '模型思考得有点久，再等一下' : title}</h1>
          </div>
        </div>
        <div className="gen-question">
          {job.image && <img src={job.image} alt="题目照片" />}
          <div className="gen-q-text">{job.input ? `“${job.input.length > 120 ? job.input.slice(0, 120) + '…' : job.input}”` : '（根据题目照片）'}</div>
        </div>
        <div className="gen-progress" role="progressbar" aria-label="生成进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={[8, 52, 92][cur] || 8} aria-valuetext={steps[cur].label}><span style={{ width: `${[8, 52, 92][cur] || 8}%` }} /></div>
        <ol className="gen-steps">
          {steps.map((s, i) => {
            const state = i < cur ? 'done' : i === cur ? 'now' : 'todo';
            const Icon = s.Icon;
            return (
              <li key={s.key} className={`gen-step ${state}`}>
                <div className="gen-step-dot">{state === 'done' ? <IconCheck size={17} /> : state === 'now' ? <span className="mini-spin" /> : <Icon size={17} />}</div>
                <div className="gen-step-copy">
                  <div className="gen-step-label">{s.label}</div>
                  <div className="gen-step-desc">{state === 'now' ? (job.detail || s.desc) : s.desc}</div>
                </div>
              </li>
            );
          })}
        </ol>
        <div className="gen-foot">
          <div className="gen-time"><span className="gen-clock">已用时 {fmtElapsed(elapsed)}</span><span className="gen-tip">{slow ? '模型正在组织内容，通常几十秒；可以随时取消' : '通常几十秒，题目越具体越快'}</span></div>
          <button type="button" className="btn ghost" onClick={onCancel} autoFocus><IconClose size={17} />取消</button>
        </div>
      </div>
    </main>
  );
}
