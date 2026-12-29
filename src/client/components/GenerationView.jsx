import React, { useEffect, useState } from 'react';
import { IconClose, IconCheck, IconCamera, IconBulb, IconShield } from './Icons.jsx';

const STEPS = [
  { key: 'read', label: '读懂题目', desc: '看清题目和已知条件', Icon: IconCamera },
  { key: 'plan', label: '组织讲法', desc: '配置形象化工具，或整理文字讲解', Icon: IconBulb },
  { key: 'check', label: '快速自检', desc: '检查结构、公式和读数', Icon: IconShield },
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
  const cur = stepOf(job.stage);
  const elapsed = now - (job.startedAt || now);
  const slow = elapsed > 100000;
  return (
    <main className="gen-page">
      <div className="gen-card card">
        <div className="gen-top">
          <div className="gen-orb"><span /><span /><span /></div>
          <div>
            <div className="gen-kicker">AI 老师正在备课</div>
            <h1 className="gen-title">{slow ? '模型思考得有点久，再等一下' : '正在为这道题准备一节课'}</h1>
          </div>
        </div>
        <div className="gen-question">
          {job.image && <img src={job.image} alt="题目照片" />}
          <div className="gen-q-text">{job.input ? `“${job.input.length > 120 ? job.input.slice(0, 120) + '…' : job.input}”` : '（根据题目照片）'}</div>
        </div>
        <div className="gen-progress" role="progressbar" aria-label="生成进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={[8, 52, 92][cur] || 8}><span style={{ width: `${[8, 52, 92][cur] || 8}%` }} /></div>
        <ol className="gen-steps">
          {STEPS.map((s, i) => {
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
