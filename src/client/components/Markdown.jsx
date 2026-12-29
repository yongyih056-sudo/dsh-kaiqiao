import { useMemo } from 'react';
import katex from 'katex';

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderTex(tex, display = false) {
  try {
    return katex.renderToString(tex, { throwOnError: false, displayMode: display, strict: 'ignore' });
  } catch {
    return escapeHtml(tex);
  }
}

function inline(raw) {
  // protect math segments before escaping
  const parts = [];
  let s = String(raw ?? '');
  // display math $$...$$
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, m) => { parts.push(renderTex(m, true)); return `\u0000${parts.length - 1}\u0000`; });
  // inline math $...$
  s = s.replace(/\$([^$\n]+?)\$/g, (_, m) => { parts.push(renderTex(m, false)); return `\u0000${parts.length - 1}\u0000`; });
  // LaTeX delimiters \( \) and \[ \]
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => { parts.push(renderTex(m, true)); return `\u0000${parts.length - 1}\u0000`; });
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => { parts.push(renderTex(m, false)); return `\u0000${parts.length - 1}\u0000`; });
  s = escapeHtml(s);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => parts[Number(i)]);
  return s;
}

function renderBlocks(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  const out = [];
  let para = [];
  let list = [];
  let displayMath = null;
  const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br/>')}</p>`); para = []; } };
  const flushList = () => { if (list.length) { out.push(`<ul>${list.map((li) => `<li>${inline(li)}</li>`).join('')}</ul>`); list = []; } };
  for (const line of lines) {
    const t = line.trim();
    if (displayMath !== null) {
      if (t === '$$') { out.push(`<div class="md-display">${renderTex(displayMath, true)}</div>`); displayMath = null; }
      else displayMath += '\n' + line;
      continue;
    }
    if (t === '$$') { flushPara(); flushList(); displayMath = ''; continue; }
    if (!t) { flushPara(); flushList(); continue; }
    if (/^#{1,6}\s+/.test(t)) { flushPara(); flushList(); out.push(`<h4>${inline(t.replace(/^#{1,6}\s+/, ''))}</h4>`); continue; }
    if (/^([-*•]|\d+[.)])\s+/.test(t)) { flushPara(); list.push(t.replace(/^([-*•]|\d+[.)])\s+/, '')); continue; }
    flushList();
    para.push(line);
  }
  if (displayMath !== null) out.push(`<div class="md-display">${renderTex(displayMath, true)}</div>`);
  flushPara(); flushList();
  return out.join('');
}

export default function Markdown({ text, className = '' }) {
  const html = useMemo(() => renderBlocks(text), [text]);
  return <div className={`md ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
