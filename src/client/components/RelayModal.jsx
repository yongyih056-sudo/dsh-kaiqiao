import React, { useEffect, useRef, useState } from 'react';
import { createRelay, relayEvents } from '../api.js';
import { IconClose, IconRefresh } from './Icons.jsx';

/** Phone camera relay: show a QR, the phone shoots, the photo lands on the desktop and starts the lesson. */
export default function RelayModal({ onClose, onPhoto }) {
  const [state, setState] = useState({ loading: true });
  const [err, setErr] = useState('');
  const stopRef = useRef(null);

  const open = async () => {
    setState({ loading: true }); setErr('');
    try {
      const r = await createRelay();
      setState({ loading: false, token: r.token, url: r.url, qr: r.qr });
    } catch (e) {
      setState({ loading: false }); setErr(e.message || '生成二维码失败');
    }
  };

  useEffect(() => {
    open();
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { stopRef.current?.(); window.removeEventListener('keydown', onKey); };
  }, []);

  useEffect(() => {
    if (!state.token) return undefined;
    let got = false;
    stopRef.current = relayEvents(state.token, (dataUrl) => {
      if (got) return; got = true;
      stopRef.current?.();
      onPhoto?.(dataUrl);
    });
    return () => { stopRef.current?.(); };
  }, [state.token]);

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal relay-modal card" role="dialog" aria-modal="true" aria-label="用手机拍照" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="modal-kicker">手机当相机</div>
            <div className="modal-title">用手机拍下题目</div>
          </div>
          <button type="button" className="icon-btn modal-close" onClick={onClose} aria-label="关闭"><IconClose size={20} /></button>
        </div>
        {state.loading && <div className="relay-wait">正在准备二维码…</div>}
        {err && (
          <div className="relay-err">
            <p>{err}</p>
            <button type="button" className="btn primary" onClick={open}><IconRefresh size={17} />再试一次</button>
          </div>
        )}
        {state.qr && (
          <>
            <div className="relay-qr"><img src={state.qr} alt="用手机扫码" width="260" height="260" /></div>
            <div className="relay-status"><span className="relay-dot" />用手机扫码，拍完自动出现在这里并开始</div>
            <div className="relay-url">{state.url}</div>
          </>
        )}
      </div>
    </div>
  );
}
