import React, { useEffect, useRef } from 'react';
import { IconRefresh, IconCamera } from './Icons.jsx';

/**
 * Persistent in-view notice. Shared by HomeView, LessonView and HomeworkView so a failed
 * generation never degrades to a 2.8s toast that disappears before the user can act on it.
 * Reuses the existing .inline-notice / .notice-* styles.
 */
export default function NoticeBar({
  notice, onRetry, onRetryPhoto, onDismiss, retryDisabled, retryLabel, className = '',
}) {
  const retryRef = useRef(null);
  const photoRef = useRef(null);
  const noticeKey = notice ? `${notice.tone || 'info'}|${notice.title || ''}|${notice.message || ''}` : '';
  // A failure or rejected photo usually means the control that triggered it has just unmounted.
  // Park focus on the recovery action so keyboard users do not fall back to <body>.
  // Info notices (e.g. “已取消”) leave focus alone so the user can go back to editing.
  useEffect(() => {
    if (!noticeKey || noticeKey.startsWith('info|')) return;
    (retryRef.current || photoRef.current)?.focus();
  }, [noticeKey]);
  if (!notice) return null;
  const tone = notice.tone || 'info';
  const isError = tone === 'error';
  const showActions = Boolean(onRetry || onRetryPhoto || onDismiss);
  return (
    <div
      className={`inline-notice ${tone} ${className}`.trim()}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      aria-atomic="true"
    >
      <div className="notice-icon" aria-hidden="true">{tone === 'info' ? 'i' : '!'}</div>
      <div className="notice-main">
        {notice.title && <div className="notice-title">{notice.title}</div>}
        {notice.message && <div className="notice-msg">{notice.message}</div>}
        {notice.hint && <div className="notice-hint">{notice.hint}</div>}
        {showActions && (
          <div className="notice-actions">
            {onRetry && (
              <button ref={retryRef} type="button" className="btn primary sm" onClick={onRetry} disabled={Boolean(retryDisabled)}>
                <IconRefresh size={16} />{retryLabel || notice.retryLabel || '再试一次'}
              </button>
            )}
            {onRetryPhoto && (
              <button ref={photoRef} type="button" className="btn primary sm" onClick={onRetryPhoto} disabled={Boolean(retryDisabled)}>
                <IconCamera size={16} />重新选照片
              </button>
            )}
            {onDismiss && <button type="button" className="btn ghost sm" onClick={onDismiss}>知道了</button>}
          </div>
        )}
      </div>
    </div>
  );
}
