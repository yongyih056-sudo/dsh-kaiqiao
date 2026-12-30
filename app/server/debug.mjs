// Small, content-free diagnostics for generation. Every line carries sizes, kinds, codes and
// timings — never the user's question, photo or model answer — so a stuck generation can be
// diagnosed after the fact from ~/.dsh/kaiqiao/generation-debug.log. Set KAIQIAO_DEBUG=0 to disable.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function debugLog(scope, message) {
  if (String(process.env.KAIQIAO_DEBUG || '').trim() === '0') return;
  try {
    const dir = process.env.KAIQIAO_DATA_DIR || path.join(os.homedir(), '.dsh', 'kaiqiao');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'generation-debug.log'), `${new Date().toISOString()} [${scope}] ${message}\n`);
  } catch { /* diagnostics must never break generation */ }
}

/** One-line summary of an error for the log: name, status, code and a short message. */
export function errLine(e) {
  const msg = String(e?.message || e).replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***').replace(/\s+/g, ' ').slice(0, 200);
  return `${e?.name || 'Error'}${e?.status ? ` status=${e.status}` : ''}${e?.code ? ` code=${e.code}` : ''} msg=${msg}`;
}
