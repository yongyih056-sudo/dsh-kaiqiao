import React, { useState } from 'react';
import { IconCamera, IconImage, IconArrowRight, IconRefresh } from './Icons.jsx';

export default function HomeView({
  text, onText, image, onRemoveImage, onSubmit,
  onPickFileClick, onPasteFile, onCamera, visualize, onVisualize, isMobile, notice, onDismissNotice, onRetryPhoto,
  loading,
}) {
  const [attachOpen, setAttachOpen] = useState(false);
  const canStart = Boolean(text.trim() || image);
  const placeholder = '把题目写在这里。也可以只说一个不懂的概念，或者贴一张题目照片。';

  return (
    <main className="home">
      <div className="home-center">
        <section className="hero">
          <h1 className="hero-title">把看不懂的，<br /><em>变成看得懂、玩得动的。</em></h1>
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
      </div>
    </main>
  );
}
