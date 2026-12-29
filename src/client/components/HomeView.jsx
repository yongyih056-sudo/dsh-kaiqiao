import React, { useState } from 'react';
import { IconCamera, IconImage, IconArrowRight, IconRefresh, IconTrash } from './Icons.jsx';

function Shelf({ title, items, kind, onOpen, onDelete, empty }) {
  const [confirmId, setConfirmId] = useState(null);
  if (!items.length) {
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
                <span className="shelf-subject">{item.subject || (kind === 'library' ? '现成题' : '学习记录')}</span>
                <span className="shelf-name">{item.title}</span>
                <span className="shelf-meta">{meta}</span>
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

export default function HomeView({
  text, onText, image, onRemoveImage, onSubmit,
  onPickFileClick, onPasteFile, onCamera, visualize, onVisualize, isMobile, notice, onDismissNotice, onRetryPhoto,
  loading, sessions, sessionsLoaded, library, onOpenCourse, onDeleteCourse,
}) {
  const [attachOpen, setAttachOpen] = useState(false);
  const canStart = Boolean(text.trim() || image);
  const placeholder = '把题目写在这里。也可以只说一个不懂的概念，或者贴一张题目照片。';

  return (
    <main className="home">
      <div className="home-body">
        <section className="hero">
          <h1 className="hero-title">把看不懂的，<br /><em>变成看得懂、玩得动的。</em></h1>
          <p className="hero-sub">一道题、一张照片，或者一个卡住的概念。先动手看，再听讲解。</p>
        </section>

        <section className="desk card" aria-label="出题">
          <div className="desk-head">
            <h2 className="desk-title">今天想弄懂什么？</h2>
            <p className="desk-sub">题目、作业照片，或者一个卡住的概念，都可以。</p>
          </div>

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

          <div className="composer">
            <textarea
              id="kq-question"
              className="composer-input"
              value={text}
              onChange={(e) => onText(e.target.value)}
              placeholder={placeholder}
              aria-label="今天想弄懂什么"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (canStart) onSubmit(); } }}
              onPaste={(e) => { const it = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/')); if (it) { e.preventDefault(); onPasteFile(it.getAsFile()); } }}
              rows={4}
            />
            {image && (
              <div className="composer-image">
                <img src={image} alt="待解答的题目照片" />
                <span>题目照片已就绪</span>
                <button type="button" onClick={onRemoveImage}>移除</button>
              </div>
            )}
            <div className="composer-foot">
              <div className="composer-attach">
                <button
                  type="button"
                  className="btn ghost sm attach-btn"
                  onClick={() => setAttachOpen((v) => !v)}
                  aria-expanded={attachOpen}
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
                  <div className="attach-sheet" role="menu" aria-label="添加图片">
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
              <button type="button" className="btn accent lg composer-start" onClick={onSubmit} disabled={!canStart}>
                {loading ? '正在打开…' : '开始'}<IconArrowRight size={19} />
              </button>
            </div>
          </div>
        </section>

        <Shelf
          title="试试这些题"
          items={library || []}
          kind="library"
          onOpen={(item) => onOpenCourse({ ...item, _type: 'library' })}
        />
        <Shelf
          title="最近的问题"
          items={sessions || []}
          kind="session"
          onOpen={onOpenCourse}
          onDelete={onDeleteCourse}
          empty={sessionsLoaded ? '还没有记录。写下第一道题，它会出现在这里。' : '正在整理记录…'}
        />
      </div>
    </main>
  );
}
