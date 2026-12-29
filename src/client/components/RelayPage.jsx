import React, { useRef, useState } from 'react';
import { fileToDataUrl, sendRelayPhoto } from '../api.js';
import { IconCamera, BrandMark } from './Icons.jsx';

/** Phone page opened from the QR code: shoot → the photo lands on the desktop. One screen, no scrolling. */
export default function RelayPage({ token }) {
  const [state, setState] = useState({ phase: 'idle' }); // idle | sending | sent | error
  const albumRef = useRef(null);

  const handle = async (file) => {
    if (!file) return;
    setState({ phase: 'sending' });
    try {
      const dataUrl = await fileToDataUrl(file);
      await sendRelayPhoto(token, dataUrl);
      setState({ phase: 'sent', thumb: dataUrl });
    } catch (e) {
      setState({ phase: 'error', message: e.message || '发送失败，请回到电脑上重新生成二维码。' });
    }
  };
  const sent = state.phase === 'sent';
  const sending = state.phase === 'sending';

  return (
    <div className="relay-page">
      <div className="relay-top">
        <div className="relay-brand"><BrandMark size={36} /><span className="brand-name">开窍</span></div>
        {sent ? (
          <div className="relay-done-title"><span className="relay-check">✓</span>已发给电脑</div>
        ) : (
          <>
            <h1 className="relay-h1">拍下题目</h1>
            <p className="relay-sub">{sending ? '正在发送…' : '拍完自动出现在电脑上'}</p>
          </>
        )}
      </div>
      <div className="relay-mid">
        {sent && state.thumb && <img className="relay-thumb" src={state.thumb} alt="刚拍的照片" />}
        {state.phase === 'error' && <div className="relay-error">{state.message}</div>}
      </div>
      <div className="relay-bottom">
        <label className={`relay-shoot ${sending ? 'busy' : ''}`}>
          <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { handle(e.target.files?.[0]); e.target.value = ''; }} />
          <IconCamera size={36} />
          <span className="relay-shoot-text">{sending ? '发送中…' : sent ? '再拍一张' : '拍照'}</span>
        </label>
        <button type="button" className="btn ghost relay-lib" onClick={() => albumRef.current?.click()} disabled={sending}>从相册选</button>
        <input ref={albumRef} type="file" accept="image/*" hidden onChange={(e) => { handle(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
    </div>
  );
}
