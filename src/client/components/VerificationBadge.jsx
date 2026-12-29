import React, { useEffect, useRef, useState } from 'react';
import { IconShield, IconCheck, IconAlert, IconLock } from './Icons.jsx';

export default function VerificationBadge({ verification }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const btnRef = useRef(null);
  const popRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); btnRef.current?.focus(); } };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    popRef.current?.focus();
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);
  if (!verification) return null;
  const checks = Array.isArray(verification.checks) ? verification.checks : [];
  const passed = checks.filter((c) => c && c.pass === true).length;
  // A green badge must mean every signal agrees: the server status, the aggregate flag and each
  // individual check. Never show “已校验” when any check failed or allChecksPass is false.
  const allChecksPass = verification.allChecksPass !== false && checks.length > 0 && checks.every((c) => c && c.pass === true);
  const ok = verification.status === 'verified' && allChecksPass;
  const totalSec = verification.timings?.total ? Math.round(verification.timings.total / 1000) : null;
  const statusLabel = ok ? '已校验' : '校验未通过';

  return (
    <span className="vbadge-wrap" ref={wrapRef}>
      <button ref={btnRef} type="button" className={`vbadge ${ok ? 'ok' : 'bad'}`} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="dialog" aria-controls="kq-verification-pop" aria-label={`${statusLabel}，查看自动校验详情`} title="看看这节课是怎么被检查的">
        <IconShield size={16} />{statusLabel}
      </button>
      {open && (
        <div id="kq-verification-pop" ref={popRef} className="vpop card" role="dialog" aria-label="这节课是怎么被检查的" tabIndex={-1}>
          <div className="vpop-head">
            <div className={`vpop-mark ${ok ? 'ok' : 'bad'}`}>{ok ? <IconCheck size={20} /> : <IconAlert size={20} />}</div>
            <div>
              <div className="vpop-title">{ok ? '自动校验已通过' : '自动校验没有全部通过'}</div>
              <div className="vpop-lead">{ok ? '自动校验覆盖结构、表达式和读数，不保证所有符号答案都正确；请结合讲解自行核对。' : '这节课有检查项没有通过。自动校验只覆盖结构、表达式和读数，不保证所有符号答案都正确；请结合讲解自行核对。'}</div>
            </div>
          </div>
          <div className="vpop-block">
            <div className="vpop-h"><span className="vpop-num">1</span>自动检查</div>
            <div className="vpop-big">{passed} / {checks.length} 项通过</div>
            <ul className="vpop-checks">
              {checks.map((c, i) => (
                <li key={i} className={c && c.pass === true ? 'ok' : 'bad'}><span className="tick">{c && c.pass === true ? '✓' : '✗'}</span>{c?.desc || '未命名的检查项'}{c && c.pass !== true && c.detail ? `（${c.detail}）` : ''}</li>
              ))}
              {checks.length === 0 && <li className="bad">这次没有拿到自检结果</li>}
            </ul>
          </div>
          {totalSec && <div className="vpop-foot">生成用时 {totalSec} 秒 · <IconLock size={14} />由内置渲染器绘制，不加载外部页面</div>}
          {!totalSec && <div className="vpop-foot"><IconLock size={14} />由内置渲染器绘制，不加载外部页面</div>}
        </div>
      )}
    </span>
  );
}
