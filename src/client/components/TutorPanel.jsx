import React, { useEffect, useRef, useState } from 'react';
import Markdown from './Markdown.jsx';
import { IconSend, IconClose } from './Icons.jsx';

export default function TutorPanel({ messages, asking, onSend, followups, opening, onClose, disabled, open }) {
  const [text, setText] = useState('');
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const panelRef = useRef(null);
  const stickRef = useRef(true);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const lastContent = messages.length ? (messages[messages.length - 1]?.content || '').length : 0;

  useEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, asking, lastContent]);

  useEffect(() => {
    if (!open) return undefined;
    const panel = panelRef.current;
    const prev = document.activeElement;
    const focusables = () => Array.from(
      panel?.querySelectorAll('button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])') || [],
    ).filter((node) => node.getClientRects().length > 0);
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (e.key !== 'Tab') return;
      const list = focusables();
      if (!list.length) { e.preventDefault(); return; }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      if (!panel?.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    inputRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) prev.focus();
    };
  }, [open]);

  const submit = (t) => {
    const msg = (t ?? text).trim();
    if (!msg || asking || disabled) return;
    stickRef.current = true;
    setText('');
    onSend(msg);
  };

  const showOpening = messages.length === 0 && opening;

  return (
    <aside
      ref={panelRef}
      className="tutor-panel"
      aria-label="问老师"
      role={open ? 'dialog' : undefined}
      aria-modal={open ? 'true' : undefined}
    >
      <div className="tutor-head">
        <div className="tutor-avatar">窍</div>
        <div className="tutor-head-copy">
          <div className="tutor-name">问老师</div>
          <div className="tutor-status" role="status"><span className={`status-dot ${asking ? 'busy' : ''}`} />{asking ? '正在想…' : '可以帮你调一调画面'}</div>
        </div>
        {onClose && <button type="button" className="icon-btn tutor-close" onClick={onClose} aria-label="收起问老师"><IconClose size={20} /></button>}
      </div>

      <div
        className="tutor-messages"
        ref={listRef}
        role="log"
        aria-label="对话记录"
        aria-busy={asking}
        onScroll={() => {
          const el = listRef.current;
          if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {showOpening && (
          <div className="msg msg-ai">
            <div className="msg-avatar">窍</div>
            <div className="msg-bubble"><Markdown text={opening} /></div>
          </div>
        )}
        {messages.map((m, i) => {
          const isLast = i === messages.length - 1;
          const streaming = m.role === 'assistant' && m.streaming;
          return (
            <div key={i} className={`msg ${m.role === 'user' ? 'msg-user' : 'msg-ai'} ${m.error ? 'msg-error' : ''}`}>
              {m.role === 'assistant' && <div className="msg-avatar">窍</div>}
              <div className="msg-bubble">
                {m.role === 'assistant' ? (
                  streaming && !m.content ? (
                    <div className="typing" role="status" aria-label="老师正在输入"><span /><span /><span /></div>
                  ) : (
                    <>
                      <Markdown text={m.content || ''} />
                      {streaming && isLast && <span className="stream-caret" aria-hidden="true" />}
                      {streaming && m.stage && !m.content && <div className="msg-stage">{m.stage}</div>}
                      {streaming && m.stage && m.content && <div className="msg-stage">{m.stage}</div>}
                    </>
                  )
                ) : <span>{m.content}</span>}
                {m.actions?.length > 0 && <div className="msg-action-note">{open ? '已同步到画面' : '已同步到左边的画面'}</div>}
              </div>
            </div>
          );
        })}
      </div>

      {followups?.length > 0 && (
        <div className="followups" aria-label="可以这样问">
          {followups.map((f, i) => (
            <button key={i} type="button" className="chip" disabled={asking} aria-disabled={asking} onClick={() => submit(f)}>{f}</button>
          ))}
        </div>
      )}

      <div className="tutor-input">
        <textarea
          ref={inputRef}
          value={text}
          rows={1}
          placeholder={disabled ? '先完成小测验，再回来提问' : '哪里没看懂？直接问…'}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
          aria-label="给老师发消息"
        />
        <button type="button" className="send-btn" onClick={() => submit()} disabled={asking || disabled || !text.trim()} aria-label="发送"><IconSend size={20} /></button>
      </div>
    </aside>
  );
}
