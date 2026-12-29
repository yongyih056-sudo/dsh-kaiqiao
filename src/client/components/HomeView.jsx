import React, { useEffect, useRef, useState } from 'react';
import { IconCamera, IconImage, IconArrowRight, IconRefresh, IconTrash, IconClock } from './Icons.jsx';

const TONES = ['blue', 'coral', 'amber', 'teal', 'plum'];
function toneOf(title) {
  let h = 0;
  for (const ch of String(title || '开窍')) h = (h * 31 + (ch.codePointAt(0) || 0)) >>> 0;
  return TONES[h % TONES.length];
}

function Shelf({ title, items, kind, onOpen, onDelete, empty, error, onRetry }) {
  const [confirmId, setConfirmId] = useState(null);
  if (!items.length) {
    if (error) {
      return (
        <section className="shelf" aria-label={title}>
          <div className="shelf-head">
            <h2 className="shelf-title">{title}</h2>
          </div>
          <div className="shelf-empty shelf-error" role="status">
            <span>{error}</span>
            <button type="button" className="btn sm" onClick={onRetry}>重试</button>
          </div>
        </section>
      );
    }
    if (!empty) return null;
    return (
      <section className="shelf" aria-label={title}>
        <div className="shelf-head">
          <h2 className="shelf-title">{title}</h2>
        </div>
        <p className="shelf-empty">{empty}</p>
      </section>
    );
  }
  return (
    <section className="shelf" aria-label={title}>
      <div className="shelf-head">
        <h2 className="shelf-title">{title}</h2>
        <span className="shelf-count">{items.length}</span>
      </div>
      <div className="shelf-grid">
        {items.map((item) => {
          const id = item.id;
          const confirming = confirmId === id;
          const meta = kind === 'library'
            ? '现成互动课'
            : item.kind === 'homework'
              ? '作业检查'
              : item.graded
                ? `已测 ${Math.round((item.score || 0) * 100)} 分`
                : '可继续';
          return (
            <article key={id} className={`shelf-card ${kind === 'library' ? 'is-library' : 'is-session'}`}>
              <button type="button" className="shelf-open" onClick={() => onOpen(item)}>
                <span className={`shelf-cover tone-${toneOf(item.title)}`} aria-hidden="true">
                  <span className="shelf-cover-glyph">{kind === 'library' ? '题' : '记'}</span>
                </span>
                <span className="shelf-copy">
                  <span className="shelf-subject">{item.subject || (kind === 'library' ? '现成题' : '学习记录')}</span>
                  <span className="shelf-name">{item.title}</span>
                  <span className="shelf-meta">{meta}</span>
                </span>
              </button>
              {kind === 'session' && (
                confirming ? (
                  <div className="shelf-confirm">
                    <button type="button" className="btn danger sm" onClick={() => { onDelete(id); setConfirmId(null); }}>确认删除</button>
                    <button type="button" className="btn ghost sm" onClick={() => setConfirmId(null)}>保留</button>
                  </div>
                ) : (
                  <button type="button" className="shelf-delete" onClick={() => setConfirmId(id)} aria-label={`删除 ${item.title}`} title="删除这条记录"><IconTrash size={15} /></button>
                )
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function Resume({ item, onOpen }) {
  if (!item) return null;
  return (
    <section className="resume" aria-label="接着上次">
      <button type="button" className="resume-open" onClick={() => onOpen(item)}>
        <span className="resume-mark" aria-hidden="true"><IconClock size={18} /></span>
        <span className="resume-copy">
          <span className="resume-subject">{item.subject || '接着上次'}</span>
          <span className="resume-name">{item.title}</span>
        </span>
      </button>
      <button type="button" className="btn accent" onClick={() => onOpen(item)}>继续</button>
    </section>
  );
}

export default function HomeView({
  text, onText, image, onRemoveImage, onSubmit,
  onPickFileClick, onPasteFile, onCamera, visualize, onVisualize, isMobile, notice, onDismissNotice, onRetryPhoto,
  loading, sessions, sessionsLoaded, sessionsError, onRetrySessions,
  library, libraryError, onRetryLibrary, onOpenCourse, onDeleteCourse,
}) {
  const [attachOpen, setAttachOpen] = useState(false);
  const attachRef = useRef(null);
  const attachBtnRef = useRef(null);
  useEffect(() => {
    if (!attachOpen) return undefined;
    const onDoc = (e) => { if (attachRef.current && !attachRef.current.contains(e.target)) setAttachOpen(false); };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setAttachOpen(false);
        attachBtnRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    const first = attachRef.current?.querySelector('.attach-sheet button');
    if (first) first.focus();
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [attachOpen]);
  const canStart = Boolean(text.trim() || image);
  const placeholder = '把题目写在这里。也可以只说一个不懂的概念，或者贴一张题目照片。';
  const resume = (sessions || []).find((s) => s.kind === 'lesson' && !s.graded) || null;

  return (
    <main className="home">
      <div className="home-body">
        <section className="hero">
          <h1 className="hero-title">把看不懂的，<br /><em>变成看得懂、玩得动的。</em></h1>
          <p className="hero-sub">一道题、一张照片，或者一个卡住的概念。先动手看，再听讲解。</p>
        </section>

        <section className="home-new" aria-label="出题">
          <h2 className="home-h">今天想弄懂什么？</h2>
          <div className="composer">
            {notice && (
              <div className={`inline-notice ${notice.tone || 'info'}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
                <div className="notice-icon" aria-hidden="true">{notice.tone === 'info' ? 'i' : '!'}</div>
                <div className="notice-main">
                  <div className="notice-title">{notice.title}</div>
                  <div className="notice-msg">{notice.message}</div>
                  {notice.hint && <div className="notice-hint">{notice.hint}</div>}
                  <div className="notice-actions">
                    {notice.retry && <button type="button" className="btn primary sm" onClick={onSubmit} disabled={!canStart}><IconRefresh size={16} />再试一次</button>}
                    {notice.retryPhoto && <button type="button" className="btn primary sm" onClick={onRetryPhoto}><IconCamera size={16} />重新选照片</button>}
                    <button type="button" className="btn ghost sm" onClick={onDismissNotice}>知道了</button>
                  </div>
                </div>
              </div>
            )}

            <textarea
              id="kq-question"
              className="composer-text"
              value={text}
              onChange={(e) => onText(e.target.value)}
              placeholder={placeholder}
              aria-label="今天想弄懂什么"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (canStart) onSubmit(); } }}
              onPaste={(e) => { const it = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/')); if (it) { e.preventDefault(); onPasteFile(it.getAsFile()); } }}
              rows={2}
            />
            {image && (
              <div className="composer-image">
                <img src={image} alt="待解答的题目照片" />
                <span>题目照片已就绪</span>
                <button type="button" onClick={onRemoveImage}>移除</button>
              </div>
            )}
            <div className="composer-foot">
              <div className="composer-attach" ref={attachRef}>
                <button
                  ref={attachBtnRef}
                  type="button"
                  className="btn ghost sm attach-btn"
                  onClick={() => setAttachOpen((v) => !v)}
                  aria-expanded={attachOpen}
                  aria-controls="kq-attach-sheet"
                >
                  <IconImage size={17} />图片
                </button>
                <button
                  type="button"
                  className={`viz-toggle ${visualize ? 'on' : ''}`}
                  role="switch"
                  aria-checked={visualize}
                  onClick={() => onVisualize(!visualize)}
                  title="打开时用互动图形讲解；关闭后只给清晰的文字和公式"
                >
                  <span className="viz-toggle-knob" aria-hidden="true" />
                  <span>形象化</span>
                </button>
                {attachOpen && (
                  <div id="kq-attach-sheet" className="attach-sheet" role="menu" aria-label="添加图片">
                    {isMobile ? (
                      <>
                        <button type="button" role="menuitem" onClick={() => { setAttachOpen(false); onCamera(); }}><IconCamera size={19} />拍照</button>
                        <button type="button" role="menuitem" onClick={() => { setAttachOpen(false); onPickFileClick(); }}><IconImage size={19} />从相册选</button>
                      </>
                    ) : (
                      <>
                        <button type="button" role="menuitem" onClick={() => { setAttachOpen(false); onPickFileClick(); }}><IconImage size={19} />选择图片文件</button>
                        <button type="button" role="menuitem" onClick={() => { setAttachOpen(false); onPickFileClick(); }}><IconImage size={19} />从手机/相册选</button>
                      </>
                    )}
                  </div>
                )}
              </div>
              <button type="button" className="btn accent composer-go" onClick={onSubmit} disabled={!canStart}>
                {loading ? '正在打开…' : '开始'}<IconArrowRight size={19} />
              </button>
            </div>
          </div>
          <p className="home-hint">题目、作业照片，或者一个卡住的概念，都可以。</p>
        </section>

        <Resume item={resume} onOpen={onOpenCourse} />

        <Shelf
          title="试试这些题"
          items={library || []}
          kind="library"
          onOpen={(item) => onOpenCourse({ ...item, _type: 'library' })}
          error={libraryError}
          onRetry={onRetryLibrary}
        />
        <Shelf
          title="最近的问题"
          items={sessions || []}
          kind="session"
          onOpen={onOpenCourse}
          onDelete={onDeleteCourse}
          error={sessionsError}
          onRetry={onRetrySessions}
          empty={sessionsLoaded ? '还没有记录。写下第一道题，它会出现在这里。' : '正在整理记录…'}
        />
        <p className="home-footnote">开窍做具体题目的形象化辅导；整门课程的系统教学请用 dsh-Grind。</p>
      </div>
    </main>
  );
}
