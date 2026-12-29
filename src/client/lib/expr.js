// Tiny safe expression evaluator for declarative visual tools.
// Allows numbers, variable names, + - * / % ^ ( ) and a few Math helpers. No property access, no statements.

const ALLOWED = /^[0-9A-Za-z_+\-*/%^().,\s]+$/;
const FORBIDDEN = /\b(window|document|globalThis|Function|eval|fetch|import|constructor|prototype|this|process|require|return|new|delete|typeof|void|class|let|const|var|async|await|yield|throw|try|catch|finally|while|for|if|else|switch|case|break|continue|do|in|of|instanceof)\b/;
const cache = new Map();

// Keep in sync with EXPR_FUNCS in server/pipeline/planner.mjs (tests/contract.mjs checks it).
export const FUNCS = {
  sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan,
  asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  abs: Math.abs, min: Math.min, max: Math.max, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  pow: Math.pow, log: Math.log, exp: Math.exp, sign: Math.sign, hypot: Math.hypot,
  PI: Math.PI, pi: Math.PI, E: Math.E,
};
const FUNC_NAMES = Object.keys(FUNCS);

function compile(expr) {
  if (cache.has(expr)) return cache.get(expr);
  const src = expr.trim();
  if (!src || !ALLOWED.test(src) || FORBIDDEN.test(src)) { cache.set(expr, null); return null; }
  const keys = [...new Set((src.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []).filter((k) => !FUNC_NAMES.includes(k)))];
  if (keys.length > 24) { cache.set(expr, null); return null; }
  try {
    const prepared = src.replace(/(^|[(*,+\-/])\s*-\s*([A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?)\s*\^\s*([A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?)/g, '$1-(($2)**($3))').replace(/\^/g, '**');
    const fn = new Function(...keys, ...FUNC_NAMES, `"use strict"; return (${prepared});`);
    const entry = { fn, keys };
    cache.set(expr, entry);
    return entry;
  } catch { cache.set(expr, null); return null; }
}

export function evalExpr(expr, vars = {}) {
  if (typeof expr === 'number') return Number.isFinite(expr) ? expr : NaN;
  if (typeof expr !== 'string') return NaN;
  const c = compile(expr);
  if (!c) return NaN;
  try {
    const v = c.fn(...c.keys.map((k) => (vars[k] === undefined ? NaN : Number(vars[k]))), ...FUNC_NAMES.map((n) => FUNCS[n]));
    return typeof v === 'number' && Number.isFinite(v) ? v : NaN;
  } catch { return NaN; }
}

export function fmtNum(v, digits = 2) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const p = Math.pow(10, digits);
  const r = Math.round(v * p) / p;
  return String(Object.is(r, -0) ? 0 : r);
}
