// Follow-up tutor: answers with the live variables reported by the generated page and can
// act on it (setVar / setVars / focus / play), plus a deterministic calculator.
// Streams the reply as it is written so the child sees the first words almost immediately.

import * as math from 'mathjs';
import { chatJson, chatStream, extractJson, MODELS, isAbortError } from '../llm.mjs';
import { tutorMessages } from '../prompts.mjs';

const ALLOWED_OPS = new Set(['setVar', 'setVars', 'calc']);
// `calc` is model-controlled. Do not hand its expression to full mathjs: `range`,
// `ones`, `createUnit`, matrix constructors and property access are all powerful
// enough to exhaust memory or mutate mathjs globals. Validate the AST first and
// keep only scalar arithmetic plus a small set of safe numeric helpers.
const CALC_FUNCS = new Set(['sqrt', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'abs', 'min', 'max', 'round', 'floor', 'ceil', 'pow', 'log', 'exp', 'sign', 'hypot']);
const CALC_CONSTS = new Set(['pi', 'PI', 'E']);
const CALC_OPS = new Set(['+', '-', '*', '/', '%', '^', 'unaryMinus', 'unaryPlus']);
const CALC_BAD_NAMES = new Set(['__proto__', 'prototype', 'constructor', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__']);
const CALC_MAX_EXPRS = 8;
const CALC_MAX_TOTAL = 16;
const CALC_MAX_LEN = 240;
const CALC_MAX_LITERAL = 1e6;
const CALC_MAX_RESULT = 1e12;

function stateText(design, vars) {
  const defs = design.contract?.vars || [];
  const v = vars && typeof vars === 'object' ? vars : {};
  const ids = [...new Set([...defs.map((d) => d.id), ...Object.keys(v)])];
  const lines = ids.map((id) => {
    const def = defs.find((d) => d.id === id);
    const raw = v[id];
    const val = typeof raw === 'number' ? Math.round(raw * 1000) / 1000 : raw;
    return `${def?.label || id} (${id}) = ${val}${def?.unit ? ' ' + def.unit : ''}${def ? `  [初始值 ${def.value}]` : ''}`;
  });
  return lines.length ? lines.join('\n') : '（页面没有上报变量）';
}

function calcScope(scope) {
  // mathjs' evaluator accepts plain objects or Maps, not null-prototype objects.
  // Dangerous keys are filtered below before assignment.
  const out = {};
  let count = 0;
  for (const [name, raw] of Object.entries(scope || {})) {
    if (count >= 32) break;
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(name)) continue;
    if (CALC_FUNCS.has(name) || CALC_CONSTS.has(name) || CALC_BAD_NAMES.has(name)) continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    out[name] = value;
    count++;
  }
  return out;
}

function checkCalcAst(node, vars, depth = 0) {
  if (!node || depth > 40) return 'expression is too complex';
  switch (node.type) {
    case 'ConstantNode':
      if (typeof node.value !== 'number' || !Number.isFinite(node.value)) return 'only finite numbers are allowed';
      if (Math.abs(node.value) > CALC_MAX_LITERAL) return 'number literal is too large';
      return null;
    case 'SymbolNode':
      if (CALC_CONSTS.has(node.name)) return null;
      if (vars.has(node.name) && !CALC_BAD_NAMES.has(node.name)) return null;
      return `unsupported name "${node.name}"`;
    case 'ParenthesisNode':
      return checkCalcAst(node.content, vars, depth + 1);
    case 'OperatorNode': {
      if (!CALC_OPS.has(node.fn) && !CALC_OPS.has(node.op)) return `unsupported operator "${node.op || node.fn}"`;
      for (const arg of node.args || []) {
        const err = checkCalcAst(arg, vars, depth + 1);
        if (err) return err;
      }
      return null;
    }
    case 'FunctionNode': {
      const name = node.fn?.name || node.name;
      if (!CALC_FUNCS.has(name)) return `unsupported function "${name || '?'}"`;
      if (!Array.isArray(node.args) || node.args.length === 0) return 'empty function call';
      for (const arg of node.args) {
        const err = checkCalcAst(arg, vars, depth + 1);
        if (err) return err;
      }
      return null;
    }
    default:
      return `unsupported syntax "${node.type}"`;
  }
}

export function safeEval(exprs, scope) {
  const out = [];
  const vars = calcScope(scope);
  const varNames = new Set(Object.keys(vars));
  const list = Array.isArray(exprs) ? exprs.slice(0, CALC_MAX_EXPRS) : [];
  if (Array.isArray(exprs) && exprs.length > CALC_MAX_EXPRS) out.push({ error: 'too many expressions' });
  for (const raw of list) {
    const expr = String(raw ?? '');
    if (!expr.trim()) { out.push({ expr, error: 'empty expression' }); continue; }
    if (expr.length > CALC_MAX_LEN) { out.push({ expr: expr.slice(0, 80), error: 'expression is too long' }); continue; }
    let ast;
    try { ast = math.parse(expr); } catch { out.push({ expr, error: 'invalid expression' }); continue; }
    const bad = checkCalcAst(ast, varNames);
    if (bad) { out.push({ expr, error: bad }); continue; }
    try {
      const value = ast.compile().evaluate(vars);
      if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > CALC_MAX_RESULT) {
        out.push({ expr, error: 'result is not a finite number' });
        continue;
      }
      out.push({ expr, value: Math.round(value * 1e6) / 1e6 });
    } catch {
      out.push({ expr, error: 'calculation failed' });
    }
  }
  return out;
}

/** Pull the (possibly incomplete) "reply" string out of a streaming JSON object. */
export function extractPartialReply(raw) {
  const s = String(raw || '');
  const m = s.match(/"reply"\s*:\s*"/);
  if (!m) return '';
  let out = '';
  for (let i = m.index + m[0].length; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') break;
    if (ch !== '\\') { out += ch; continue; }
    const nx = s[i + 1];
    if (nx === undefined) break; // escape split across chunks; wait for more
    if (nx === 'n') { out += '\n'; i++; }
    else if (nx === 't') { out += '\t'; i++; }
    else if (nx === 'r') { out += '\r'; i++; }
    else if (nx === 'b') { out += '\b'; i++; }
    else if (nx === 'f') { out += '\f'; i++; }
    else if (nx === '"' || nx === '\\' || nx === '/') { out += nx; i++; }
    else if (nx === 'u') {
      const hex = s.slice(i + 2, i + 6);
      if (hex.length < 4) break;
      if (/^[0-9a-fA-F]{4}$/.test(hex)) { out += String.fromCharCode(parseInt(hex, 16)); i += 5; }
      else { out += nx; i++; }
    } else { out += nx; i++; }
  }
  return out;
}

/**
 * @param {object} args
 * @param {object} args.design
 * @param {Record<string, number>} args.varValues
 * @param {Array} args.history
 * @param {string} args.message
 * @param {string} [args.quizSummary]
 * @param {(text:string)=>void} [args.onDelta]  receives the accumulated partial reply
 * @param {AbortSignal} [args.signal]
 */
export async function tutorReply({ design, varValues, history, message, quizSummary, onDelta = () => {}, signal }) {
  const state = stateText(design, varValues);
  let messages = tutorMessages({ design, stateText: state, history, message, quizSummary });
  const candidates = [...new Set([MODELS.tutor, MODELS.architect].filter(Boolean))];

  let parsed = null;
  let raw = '';
  for (let round = 0; round < 3; round++) {
    let res = null;
    let lastErr = null;
    if (round === 0) {
      // First round streams so the panel can show words while the model is still writing.
      for (const model of candidates) {
        let acc = '';
        let emitted = '';
        try {
          res = await chatStream({
            model, messages, temperature: 0.5, maxTokens: 2500, timeoutMs: 120000, json: true, signal, extra: { reasoning_effort: 'none' },
            onDelta: (_piece, full) => {
              acc = full;
              const partial = extractPartialReply(full);
              if (partial && partial !== emitted) { emitted = partial; onDelta(partial); }
            },
          });
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
          if (isAbortError(e)) throw e;
          res = null;
        }
      }
      if (!res) throw lastErr || new Error('tutor unavailable');
    } else {
      for (const model of candidates) {
        try { res = await chatJson({ model, messages, temperature: 0.4, maxTokens: 2500, timeoutMs: 120000, signal, extra: { reasoning_effort: 'none' } }); lastErr = null; break; }
        catch (e) { lastErr = e; if (isAbortError(e)) throw e; }
      }
      if (!res) throw lastErr || new Error('tutor unavailable');
    }

    raw = res.content || '';
    if (round === 0) {
      try { parsed = extractJson(raw); } catch { parsed = null; }
      if (!parsed || typeof parsed !== 'object') {
        // Model ignored the JSON instruction: treat its text as the reply.
        parsed = { reply: raw };
        if (raw && !extractPartialReply(raw)) onDelta(raw);
      }
      if (typeof parsed.reply !== 'string' || !parsed.reply.trim()) {
        if (raw && !extractPartialReply(raw)) parsed.reply = raw;
      }
    } else {
      parsed = res.json && typeof res.json === 'object' ? res.json : { reply: raw };
    }
    const actions = Array.isArray(parsed.actions) ? parsed.actions.filter((a) => a && ALLOWED_OPS.has(a.op)).slice(0, 8) : [];
    const calc = actions.filter((a) => a.op === 'calc').slice(0, 4);
    if (calc.length === 0) { parsed.actions = actions; break; }
    const scope = { ...(varValues || {}) };
    const results = [];
    for (const action of calc) {
      if (results.length >= CALC_MAX_TOTAL) break;
      results.push(...safeEval(action.exprs, scope).slice(0, CALC_MAX_TOTAL - results.length));
    }
    messages = [
      ...messages,
      { role: 'assistant', content: raw },
      { role: 'user', content: `【系统计算器结果】${JSON.stringify(results)}\n请基于这些结果继续，输出最终 JSON（不要再包含 calc）。` },
    ];
  }

  const actions = (parsed.actions || []).filter((a) => ALLOWED_OPS.has(a.op) && a.op !== 'calc');
  return {
    reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply : String(raw || ''),
    actions,
    followups: Array.isArray(parsed.followups) ? parsed.followups.slice(0, 3) : [],
    rebuild: Boolean(parsed.rebuild),
  };
}
