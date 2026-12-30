// Problem -> interactive HTML demo. This is an independent implementation of the
// "generate a hands-on presentation from a problem" idea (inspired by WeduBoard's
// AI-creation flow): one JSON reply, strict offline-HTML validation, sandboxed playback.

import vm from 'node:vm';
import { chatJson, MODELS, isAbortError } from '../llm.mjs';
import { demoMessages } from '../prompts.mjs';

export const MAX_DEMO_HTML = 320000;
const MAX_TITLE = 80;
const MAX_SUBJECT = 80;
const MAX_SUMMARY = 200;
const MAX_QUESTION = 4000;

/**
 * Static safety/quality checks. The server never executes the demo; scripts are only
 * parsed for syntax. Playback happens in a sandboxed, network-free iframe on the client.
 */
export function checkDemoHtml(html) {
  const errors = [];
  if (typeof html !== 'string' || !html.trim()) { errors.push('html must be a non-empty string'); return errors; }
  if (html.length > MAX_DEMO_HTML) errors.push(`html is too long (max ${MAX_DEMO_HTML} characters)`);
  if (/<!doctype|<html\b|<head\b|<body\b|<\/html>|<\/body>/i.test(html)) errors.push('html must be a fragment (no doctype/html/head/body)');
  if (!/<(?:canvas|svg|input|button|select)\b/i.test(html)) errors.push('html needs at least one interactive control (canvas/svg/input/button/select)');
  if (/<(?:base|meta|link|iframe|object|embed|form|a|frame)\b/i.test(html)) errors.push('external/navigation tags are not allowed');
  if (/\b(?:src|href|action)\s*=\s*["']?(?!(?:data:|#))/i.test(html)) errors.push('external src/href/action is not allowed');
  if (/\burl\s*\(\s*["']?(?!(?:data:|#))/i.test(html)) errors.push('external url() is not allowed');
  if (/@import\b/i.test(html)) errors.push('@import is not allowed');
  if (/\b(?:fetch|XMLHttpRequest|WebSocket|sendBeacon|importScripts|eval)\b/i.test(html)) errors.push('network or eval APIs are not allowed');
  if (/\bFunction\s*\(/.test(html)) errors.push('Function constructor is not allowed');
  if (/\bimport\s*\(/i.test(html)) errors.push('dynamic import is not allowed');
  if (/\b(?:localStorage|sessionStorage|document\.cookie)\b/i.test(html)) errors.push('storage/cookie access is not allowed');
  if (/\b(?:window\.open|location\s*[.=]|history\s*[.=])\b/i.test(html)) errors.push('navigation APIs are not allowed');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  const opens = (html.match(/<script\b/gi) || []).length;
  if (scripts.length !== opens) errors.push('script tags must be properly closed');
  for (const m of scripts) {
    const attrs = m[1] || '';
    if (/\bsrc\s*=/i.test(attrs)) { errors.push('script src is not allowed'); continue; }
    if (/\btype\s*=\s*["']?module/i.test(attrs)) { errors.push('module scripts are not allowed'); continue; }
    try { new vm.Script(m[2] || '', { filename: 'demo.js' }); }
    catch (e) { errors.push(`script syntax error: ${String(e.message || e).slice(0, 140)}`); }
  }
  return errors;
}

function errorCodeOf(e) {
  const status = Number(e?.status || 0);
  const netErr = /fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET|EAI_AGAIN|network/i.test(`${e?.message || ''} ${e?.cause?.code || ''}`);
  if (netErr) return 'llm_unreachable';
  if (status === 413) return 'image_rejected';
  if (status === 401 || status === 402 || status === 403) return 'llm_unavailable';
  if (status === 429) return 'llm_busy';
  if (status === 408 || status === 504) return 'llm_timeout';
  return 'generation_failed';
}

export async function generateDemo({ input, imageDataUrl, request = '', previousHtml = '', signal, onStage = () => {} }) {
  const t0 = Date.now();
  const model = imageDataUrl ? MODELS.vision : MODELS.architect;
  let messages = demoMessages({ input, imageDataUrl, request, previousHtml });
  let lastErrors = [];

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    onStage(attempt === 0 ? 'build' : 'repair', attempt === 0 ? '正在编写互动演示…' : '正在修复互动演示…');
    let out;
    try {
      out = await chatJson({
        model, messages, temperature: 0.35, maxTokens: 9000, timeoutMs: 240000, retries: 2, signal,
        extra: { reasoning_effort: attempt === 0 ? 'none' : 'low' },
      });
    } catch (e) {
      if (isAbortError(e)) throw e;
      return { kind: 'error', errorCode: errorCodeOf(e), timings: { total: Date.now() - t0 } };
    }
    onStage('verify', '正在检查页面结构、脚本与离线安全…');
    const j = out.json || {};
    const title = typeof j.title === 'string' ? j.title.trim() : '';
    const subject = typeof j.subject === 'string' ? j.subject.trim() : '';
    const summary = typeof j.summary === 'string' ? j.summary.trim() : '';
    const question = typeof j.question === 'string' ? j.question.trim() : '';
    const html = typeof j.html === 'string' ? j.html : '';
    const errors = [];
    if (!title) errors.push('title is required');
    else if (title.length > MAX_TITLE) errors.push(`title is too long (max ${MAX_TITLE})`);
    if (!subject) errors.push('subject is required (e.g. 初中数学 · 二次函数)');
    else if (subject.length > MAX_SUBJECT) errors.push(`subject is too long (max ${MAX_SUBJECT})`);
    if (summary.length > MAX_SUMMARY) errors.push(`summary is too long (max ${MAX_SUMMARY})`);
    if (question.length > MAX_QUESTION) errors.push(`question is too long (max ${MAX_QUESTION})`);
    errors.push(...checkDemoHtml(html));
    if (!errors.length) {
      return {
        kind: 'demo',
        demo: { title, subject, summary: summary || title, question: question || String(input || '').trim(), html },
        verification: {
          status: 'checks_only',
          checks: [{ desc: 'HTML 结构、脚本语法与离线安全检查通过', pass: true }],
          allChecksPass: true, repairRounds: attempt,
          models: { demo: model }, timings: { total: Date.now() - t0 }, log: [],
        },
        timings: { total: Date.now() - t0 },
      };
    }
    lastErrors = errors;
    messages = [
      ...messages,
      { role: 'assistant', content: JSON.stringify(j).slice(0, 12000) },
      { role: 'user', content: `上面的 JSON 有以下问题，请修正后重新输出完整 JSON（只输出 JSON）：\n${errors.slice(0, 8).join('\n')}` },
    ];
  }
  return { kind: 'error', errorCode: 'generation_failed', detail: lastErrors.slice(0, 3), timings: { total: Date.now() - t0 } };
}
