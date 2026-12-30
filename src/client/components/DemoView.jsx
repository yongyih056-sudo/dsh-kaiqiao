import React, { useEffect, useMemo, useRef, useState } from 'react';
import { buildDemoSrcDoc, buildStandaloneDemo } from '../lib/demo.js';
import NoticeBar from './NoticeBar.jsx';
import { IconArrowLeft, IconClose, IconDownload, IconExpand, IconRefresh, IconSpark } from './Icons.jsx';

function fileName(title) {
  const base = String(title || '互动演示').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return `${base || '互动演示'}.html`;
}

/**
 * Playback view for an AI-generated interactive demo. The HTML runs in a sandboxed,
 * network-free iframe; the page itself only wraps it and offers fullscreen, download,
 * regenerate and a small "revise" request box.
 */
export default function DemoView({ session, spec, onHome, onRevise, onRegenerate, notice, onDismissNotice, onRetryNotice, noticeBusy }) {
  const exp = spec?.experience || {};
  const html = typeof exp.html === 'string' ? exp.html : '';
  const title = spec?.meta?.title || session?.title || '互动演示';
  const [expanded, setExpanded] = useState(false);
  const [reviseOpen, setReviseOpen] = useState(false);
  const [request, setRequest] = useState('');
  const [runtimeError, setRuntimeError] = useState('');
  const iframeRef = useRef(null);
  const srcDoc = useMemo(() => buildDemoSrcDoc(html), [html]);

  useEffect(() => {
    setRuntimeError('');
    const onMessage = (e) => {
      if (e.source !== iframeRef.current?.contentWindow) return;
      if (e.data?.type !== 'kq-demo-error') return;
      setRuntimeError(String(e.data.message || '演示脚本运行时出错').slice(0, 200));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [html]);

  useEffect(() => {
    if (!expanded) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setExpanded(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const download = () => {
    if (!html) return;
    const blob = new Blob([buildStandaloneDemo(html, title)], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName(title);
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const submitRevise = (e) => {
    e.preventDefault();
    const r = request.trim();
    if (!r) return;
    onRevise?.(r);
  };

  return (
    <main className="lesson-page demo-page">
      <div className="lesson-main">
        {notice && (
          <div className="view-notice">
            <NoticeBar
              notice={notice}
              onRetry={notice.retry ? onRetryNotice : undefined}
              retryDisabled={noticeBusy}
              onDismiss={onDismissNotice}
            />
          </div>
        )}
        <header className="course-head">
          <button type="button" className="crumb-back" onClick={onHome}><IconArrowLeft size={17} />题目</button>
          <h1 className="course-title">{title}</h1>
          <div className="course-tools">
            <span className="demo-badge"><IconSpark size={15} />互动演示</span>
            <div className="demo-actions">
              <button type="button" className="btn ghost sm" onClick={() => setExpanded(true)} disabled={!html}><IconExpand size={15} />全屏</button>
              <button type="button" className="btn ghost sm" onClick={download} disabled={!html}><IconDownload size={15} />下载 HTML</button>
              <button type="button" className="btn ghost sm" onClick={() => onRegenerate?.()}><IconRefresh size={15} />重新生成</button>
              <button type="button" className="btn primary sm" onClick={() => setReviseOpen((v) => !v)} aria-expanded={reviseOpen}><IconSpark size={15} />改一改</button>
            </div>
          </div>
        </header>

        <div className="lesson-body">
          {reviseOpen && (
            <form className="demo-revise" onSubmit={submitRevise}>
              <label htmlFor="kq-demo-revise">想改哪里？</label>
              <div className="demo-revise-row">
                <input
                  id="kq-demo-revise"
                  value={request}
                  onChange={(e) => setRequest(e.target.value)}
                  placeholder="例如：把滑块换成可拖动的点；增加“看一步”按钮…"
                  maxLength={2000}
                  autoFocus
                />
                <button type="submit" className="btn primary sm" disabled={!request.trim()}>生成新版</button>
              </div>
            </form>
          )}

          <section className="demo-card" aria-label="互动演示">
            {html ? (
              <div className={`demo-frame-wrap ${expanded ? 'is-expanded' : ''}`}>
                <iframe
                  ref={iframeRef}
                  className="demo-frame"
                  title={`${title} 互动演示`}
                  srcDoc={srcDoc}
                  sandbox="allow-scripts"
                  referrerPolicy="no-referrer"
                  allow="camera 'none'; microphone 'none'; geolocation 'none'"
                />
                {expanded && (
                  <button type="button" className="demo-exit" onClick={() => setExpanded(false)} aria-label="退出全屏">
                    <IconClose size={18} />退出全屏
                  </button>
                )}
              </div>
            ) : <div className="vf-empty">演示内容为空，请重新生成。</div>}
            {runtimeError && (
              <div className="demo-runtime" role="alert">
                <span>演示脚本运行时出错：{runtimeError}</span>
                <button type="button" className="btn ghost sm" onClick={() => onRegenerate?.()}>重新生成</button>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
