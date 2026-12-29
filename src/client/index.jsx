import React from 'react';
import App from './App.jsx';
import { STYLES } from './styles.js';

function KaiQiaoIcon() {
  return (
    <svg
      viewBox="0 0 24 24" width="16" height="16" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
      <path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5A2.5 2.5 0 0 1 4 20.5z" />
      <path d="M8 7h8M8 11h6" />
    </svg>
  );
}

function KaiQiaoPage() {
  return (
    <div className="kaiqiao-root">
      <style>{STYLES}</style>
      <App />
    </div>
  );
}

export const name = 'dsh-kaiqiao-client';
export const inject = ['slots'];

export function apply(ctx) {
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: 'kaiqiao',
    order: 10,
    label: '开窍',
  }, KaiQiaoIcon));
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: 'kaiqiao',
  }, KaiQiaoPage));
}
