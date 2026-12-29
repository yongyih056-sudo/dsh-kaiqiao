import React, { useCallback, useEffect, useRef, useState } from 'react';
import { cancelRelay, createRelay, pollRelay } from '../api.js';
import { IconClose, IconRefresh } from './Icons.jsx';

/**
 * Desktop side of the phone camera relay: show a one-time QR, wait for the phone to
 * upload a photo, then hand the data URL to the composer. The phone page is served
 * by the plugin's short-lived relay server; this dialog only talks to the authenticated
 * /api/kaiqiao/relay endpoints.
 */
export default function RelayModal({ onClose, onPhoto }) {
  const [phase, setPhase] = useState('loading');
  const [relay, setRelay] = useState(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const tokenRef = useRef(null);
  const mountedRef = useRef(true);
  const onCloseRef = useRef(onClose);
  const onPhotoRef = useRef(onPhoto);
  onCloseRef.current = onClose;
  onPhotoRef.current = onPhoto;

  const openRelay = useCallback(async () => {
    setPhase('loading');
    setError('');
    setCopied(false);
    setRelay(null);
    const previous = tokenRef.current;
    tokenRef.current = null;
    if (previous) cancelRelay(previous);
    try {
      const r = await createRelay();
      if (!mountedRef.current) { cancelRelay(r.token); return; }
      tokenRef.current = r.token;
      setRelay({ token: r.token, url: r.url, qr: r.qr });
      setPhase('ready');
    } catch (e) {
      if (!mountedRef.current) return;
      setError(e?.message || '生成二维码失败，请再试一次。');
      setPhase('error');
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    openRelay();
    return () => {
      mountedRef.current = false;
      const token = tokenRef.current;
      tokenRef.current = null;
      if (token) cancelRelay(token);
    };
  }, [openRelay]);

  // Focus trap + Escape + restore focus. The phone dialog is the only focusable surface.
  useEffect(() => {
    const dialog = dialogRef.current;
    const previous = document.activeElement;
    closeRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (e.key !== 'Tab' || !dialog) return;
      const focusables = Array.from(
        dialog.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      ).filter((node) => node.getClientRects().length > 0);
      if (!focusables.length) { e.preventDefault(); return; }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (!dialog.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) previous.focus();
    };
  }, []);

  // Poll for the uploaded photo while the QR is on screen.
  useEffect(() => {
    if (phase !== 'ready' || !relay?.token) return undefined;
    let alive = true;
    let timer = 0;
    let busy = false;
    let failures = 0;
    const tick = async () => {
      if (!alive || busy) return;
      busy = true;
      try {
        const r = await pollRelay(relay.token);
        if (!alive) return;
        failures = 0;
        if (r.imageDataUrl) {
          alive = false;
          tokenRef.current = null;
          onPhotoRef.current?.(r.imageDataUrl);
          return;
        }
        if (r.state === 'claimed') {
          setError('这张照片已经取走了，请重新生成二维码。');
          setPhase('expired');
          return;
        }
      } catch (e) {
        if (!alive) return;
        if (e?.status === 404) {
          setError('二维码已过期，请重新生成。');
          setPhase('expired');
          return;
        }
        if (e?.status === 401 || e?.status === 403) {
          setError(e?.message || '登录状态失效了，请刷新页面后再试一次。');
          setPhase('error');
          return;
        }
        failures += 1;
        if (failures >= 6) {
          setError(e?.message || '读取照片时网络不稳定，请再试一次。');
          setPhase('error');
          return;
        }
      } finally {
        busy = false;
        if (alive) timer = window.setTimeout(tick, 650);
      }
    };
    timer = window.setTimeout(tick, 500);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [phase, relay?.token]);

  const copyLink = async () => {
    if (!relay?.url) return;
    setError('');
    try {
      await navigator.clipboard.writeText(relay.url);
      setCopied(true);
      window.setTimeout(() => { if (mountedRef.current) setCopied(false); }, 2200);
    } catch {
      setError('复制失败，请手动选择上面的链接。');
    }
  };

  return (
    <div className="relay-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div
        ref={dialogRef}
        className="relay-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kq-relay-title"
      >
        <div className="relay-head">
          <div className="relay-title" id="kq-relay-title">用手机拍下题目</div>
          <button ref={closeRef} type="button" className="icon-btn relay-close" onClick={onClose} aria-label="关闭手机拍照">
            <IconClose size={20} />
          </button>
        </div>

        {phase === 'loading' && (
          <div className="relay-loading" role="status">
            <span className="relay-spinner" aria-hidden="true" />
            <span>正在准备二维码…</span>
          </div>
        )}

        {phase === 'error' && (
          <div className="relay-state" role="alert">
            <p className="relay-error-text">{error}</p>
            <button type="button" className="btn primary" onClick={openRelay}>
              <IconRefresh size={16} />再试一次
            </button>
          </div>
        )}

        {phase === 'expired' && (
          <div className="relay-state" role="alert">
            <p className="relay-error-text">{error || '二维码已过期，请重新生成。'}</p>
            <button type="button" className="btn primary" onClick={openRelay}>
              <IconRefresh size={16} />重新生成
            </button>
          </div>
        )}

        {phase === 'ready' && relay && (
          <>
            <div className="relay-qr-wrap">
              <img className="relay-qr" src={relay.qr} alt="用手机扫码打开拍照页" width="240" height="240" />
            </div>
            <p className="relay-wait">
              <span className="relay-wait-dot" aria-hidden="true" />
              同一 Wi-Fi 下扫码，拍完自动传回
            </p>
            <div className="relay-url-row">
              <code className="relay-url" title={relay.url}>{relay.url}</code>
              <button type="button" className="btn ghost sm" onClick={copyLink}>{copied ? '已复制' : '复制链接'}</button>
            </div>
            {error && <p className="relay-error-text relay-inline-error" role="alert">{error}</p>}
          </>
        )}
      </div>
    </div>
  );
}
