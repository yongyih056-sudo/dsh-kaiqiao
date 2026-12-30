import React, { useEffect, useRef, useState } from 'react';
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
  if (stage === 'understand' || stage === 'design' || stage === 'build' || stage === 'solve') return 1;
  if (stage === 'verify' || stage === 'repair' || stage === 'check') return 2;
  return 0;
}

function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function GenerationView({ job, onCancel }) {
  const [now, setNow] = useState(Date.now());
  const progressRef = useRef({ key: '', at: Date.now() });
  const preRef = useRef(null);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const live = job.live || null;
  const chars = live?.chars || 0;
  const liveKey = live ? `${live.attempt || 1}:${chars}` : '';
  // Remember when the model last produced something, so a stalled stream is visible.
  useEffect(() => {
    if (liveKey && liveKey !== progressRef.current.key) progressRef.current = { key: liveKey, at: Date.now() };
  }, [liveKey]);
  useEffect(() => {
    const node = preRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [live?.preview]);

  const isDemo = job.kind === 'demo';
  const steps = isDemo ? DEMO_STEPS : LESSON_STEPS;
  const cur = stepOf(job.stage);
  const elapsed = now - (job.startedAt || now);
  const slow = elapsed > 45000;
  const waiting = elapsed > 15000 && chars === 0;
  const stalled = chars > 0 && now - progressRef.current.at > 20000;
  const title = isDemo ? '正在生成互动演示' : '正在为这道题准备一节课';
  const kicker = isDemo ? 'AI 老师正在做演示' : 'AI 老师正在备课';
  const attempt = live?.attempt || 1;
  return (
    <main className="gen-page">
      <div className="gen-card card" aria-busy="true">
        <div className="sr-only" style={SR_ONLY} role="status" aria-live="polite" aria-atomic="true">
          {slow ? '模型思考得有点久，再等一下' : title}。当前步骤：{steps[cur].label}，{job.detail || steps[cur].desc}。
          {chars > 0 ? `模型已输出 ${chars} 个字符。` : ''}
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
        <div className={`gen-live${chars > 0 ? ' has-output' : ''}`}>
          <div className="gen-live-head">
            <span className="gen-live-model">{live?.model || 'AI 老师'}</span>
            <span className="gen-live-stats">
              {attempt > 1 ? `第 ${attempt} 次请求` : '实时输出'}
              {live?.speed ? ` · ${live.speed} 字/秒` : ''}
            </span>
          </div>
          <pre className="gen-live-body" ref={preRef} aria-label="模型实时回答">{live?.preview || '正在等待模型开始输出…'}</pre>
          <div className="gen-live-foot">
            {chars > 0 ? `已接收 ${chars.toLocaleString()} 个字符` : waiting ? '还在等模型的第一个字，可以随时取消' : '模型开始输出后会实时显示在这里'}
            {stalled ? ' · 模型暂时没有新输出，可能还在思考，超时会自动停止' : ''}
          </div>
        </div>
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
          <div className="gen-time"><span className="gen-clock">已用时 {fmtElapsed(elapsed)}</span><span className="gen-tip">{slow ? '模型正在组织内容，可以随时取消；到时限会自动停止' : '通常几十秒，题目越具体越快'}</span></div>
          <button type="button" className="btn ghost" onClick={onCancel} autoFocus><IconClose size={17} />取消</button>
        </div>
      </div>
    </main>
  );
}
