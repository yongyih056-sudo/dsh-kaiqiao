// Scope KaiQiao's source CSS under .kaiqiao-root and emit the JS string the client bundle imports.
// Run with: node scripts/scope-css.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src', 'client', 'styles.css');
const dst = path.join(root, 'src', 'client', 'styles.js');
const css = fs.readFileSync(src, 'utf8');
const tree = postcss.parse(css);

tree.walkRules((rule) => {
  if (rule.parent && rule.parent.type === 'atrule' && /keyframes$/i.test(rule.parent.name)) return;
  rule.selectors = rule.selectors.map((sel) => {
    const s = sel.trim();
    if (s === ':root' || s === 'html' || s === 'body' || s === '#root') return '.kaiqiao-root';
    if (s === '*') return '.kaiqiao-root *';
    if (/^html\s+/.test(s)) return s.replace(/^html\s+/, '.kaiqiao-root ');
    if (/^body\s+/.test(s)) return s.replace(/^body\s+/, '.kaiqiao-root ');
    if (/^#root\s+/.test(s)) return s.replace(/^#root\s+/, '.kaiqiao-root ');
    if (s.includes('.kaiqiao-root')) return s;
    if (s.startsWith('.kaiqiao-root')) return s;
    return `.kaiqiao-root ${s}`;
  });
});

let out = tree.toString();
out += '\n.kaiqiao-root { height: 100%; min-height: 0; overflow: hidden; container: kaiqiao-root / inline-size; }\n.kaiqiao-root .app { height: 100%; }\n';
fs.writeFileSync(dst, `export const STYLES = ${JSON.stringify(out)};\n`, 'utf8');
console.log('wrote', dst, out.length, 'chars');
