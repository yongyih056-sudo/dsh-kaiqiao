import React, { useState } from 'react';
import { IconClock, IconTrash, IconClose } from './Icons.jsx';

function fmtWhen(iso) {
  try {
    const d = new Date(iso); const now = new Date();
    const hh = String(d.getHours()).padStart(2, '0'), mm = String(d.getMinutes()).padStart(2, '0');
    if (d.toDateString() === now.toDateString()) return `今天 ${hh}:${mm}`;
    const y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return `昨天 ${hh}:${mm}`;
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  } catch { return ''; }
}
function scoreTone(score) { return score >= 0.85 ? 'good' : score >= 0.6 ? 'mid' : 'low'; }

export default function Sidebar({ open, onClose, courses, coursesLoading, activeId, onOpenCourse, onDeleteCourse }) {
  const [confirmId, setConfirmId] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const remove = async (id) => {
    setBusyId(id);
    try { await onDeleteCourse(id); } finally { setBusyId(null); setConfirmId(null); }
  };

  return (
    <>
      <div className={`sidebar-backdrop ${open ? 'show' : ''}`} onClick={onClose} />
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="学习记录">
        <div className="sidebar-head">
          <h2 className="sidebar-title">记录</h2>
          <button type="button" className="icon-btn sidebar-close" onClick={onClose} aria-label="收起记录" title="收起记录"><IconClose size={18} /></button>
        </div>
        <div className="sidebar-list">
          {coursesLoading ? (
            <div className="sidebar-empty">正在整理记录…</div>
          ) : courses.length === 0 ? (
            <div className="sidebar-empty">还没有记录。写下第一道题，它会出现在这里。</div>
          ) : courses.map((c) => {
            const isSession = c._type === 'session';
            const confirming = confirmId === c.id;
            return (
              <div key={c.id} className={`side-item ${isSession ? 'is-session' : 'is-library'} ${c.id === activeId ? 'is-active' : ''} ${confirming ? 'confirming' : ''}`}>
                <button type="button" className="side-open" onClick={() => onOpenCourse(c)}>
                  <span className="side-top">
                    <span className="side-subject">{c.subject || '学习课程'}</span>
                    {isSession ? (
                      c.kind === 'homework' ? <span className="pill info">作业</span>
                        : c.graded ? <span className={`pill ${scoreTone(c.score)}`}>{Math.round((c.score || 0) * 100)} 分</span>
                          : <span className="pill neutral">可继续</span>
                    ) : <span className="pill ready">现成</span>}
                  </span>
                  <span className="side-title">{c.title}</span>
                  <span className="side-meta"><IconClock size={13} />{isSession ? fmtWhen(c.updatedAt) : '约 3 分钟'}</span>
                </button>
                {isSession && !confirming && (
                  <button type="button" className="icon-btn side-delete" onClick={() => setConfirmId(c.id)} aria-label={`删除 ${c.title}`} title="删除这条记录"><IconTrash size={16} /></button>
                )}
                {confirming && (
                  <div className="side-confirm">
                    <button type="button" className="btn danger sm" onClick={() => remove(c.id)} disabled={busyId === c.id}>{busyId === c.id ? '删除中…' : '确认删除'}</button>
                    <button type="button" className="btn ghost sm" onClick={() => setConfirmId(null)}>保留</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </aside>
    </>
  );
}
