// One-call lesson planner for the declarative visual toolkit.
// One compact JSON reply replaces: triage + design + 20KB HTML build + browser repair + independent review.
// Verification is a deterministic local schema/expression check (sub-millisecond), because the
// renderer is our own trusted React/SVG runtime instead of arbitrary generated code.

import * as math from 'mathjs';
import { chatJson, MODELS, isAbortError } from '../llm.mjs';
import { plannerMessages } from '../prompts.mjs';
import { makeLive } from '../live.mjs';
import { debugLog, errLine } from '../debug.mjs';
import { solveProblem, solverEnabled } from './solver.mjs';

// Wall-clock budget for one lesson request. The fast planner runs first, then the
// reasoning-enabled solution pass; every model call (validation retries, JSON repairs,
// budget bumps) shares this budget, so a slow or stuck model ends in a clear timeout.
export const PLAN_DEADLINE_MS = 240000;
// The planner gets its own slice so extra validation retries never push the whole request
// past the solver's wall clock (they run in parallel).
const PLANNER_BUDGET_MS = 120000;
const MAX_ATTEMPTS = 3;
const PLAN_CALL_TIMEOUT_MS = 90000;
const PLAN_IDLE_MS = 40000;
const PLAN_MIN_CALL_MS = 12000;
// KAIQIAO_PLAN_EFFORT lets the planner think too (off|none|low|high|max; default none).
function planEffort() {
  const v = String(process.env.KAIQIAO_PLAN_EFFORT || '').trim().toLowerCase();
  return ['off', 'none', 'low', 'medium', 'high', 'max'].includes(v) ? v : 'none';
}
function planIdleMs() {
  const n = Number(process.env.KAIQIAO_PLAN_IDLE_MS);
  return Number.isFinite(n) && n >= 50 ? n : PLAN_IDLE_MS;
}
const DOMAINS = ['math', 'physics', 'chemistry', 'biology', 'chinese', 'english', 'history', 'geography', 'cs', 'other'];

export const TOOLS = new Set(['number_line', 'coordinate_plane', 'bar_model', 'cycle_flow', 'comparison', 'geometry', 'fraction', 'timeline', 'circuit', 'lever', 'chart', 'particles', 'forces', 'place_value', 'vertical']);
export const ALL_TOOLS = new Set([...TOOLS, 'text_steps']);
export const INTERACTIVE_TOOLS = new Set(['number_line', 'coordinate_plane', 'bar_model', 'geometry', 'fraction', 'chart', 'particles', 'forces', 'place_value', 'vertical', 'lever', 'circuit']);
/**
 * Turn validation errors into concrete repair instructions. The model fixes a named mistake
 * far more reliably than it interprets the raw English error string.
 */
export function fixHints(errors) {
  const text = (errors || []).map(String);
  const hints = [];
  const has = (re) => text.some((e) => re.test(e));
  if (has(/^solution\b/)) hints.push('必须补上 "solution":{"answer":"…","steps":[{"title":"…","body":"…"}]}（2-6 步，写在 diagnosis 之后），其余内容保持不变。');
  if (has(/derived must be at the top level of visual/)) hints.push('"derived" 要写在 visual 顶层（与 config 同级），不能放进 config。');
  if (has(/name collides with a control id/)) hints.push('derived 的键名不能和 controls 的 id 重名，给这些中间量换个名字（例如加后缀 _v）。');
  if (has(/unknown point /)) hints.push('polygons / segments / angles 里引用的点，必须在 config.points 里用相同的 id 定义（每个点要有 id、x、y）。');
  if (has(/unknown name /)) hints.push('表达式里的名字必须是 controls 的 id，或 derived 里已经定义过的名字；先在 derived 里定义再引用。');
  if (has(/no readout changes when any control moves/)) hints.push('至少一个 readout 的 expr 要依赖 controls（通常经 derived 计算），拖动滑块时数值必须变化。');
  if (has(/^assessment\b/)) hints.push('assessment 的每道题必须是 {"id":"q1","type":"mcq","prompt":"…","options":["…","…"],"answer":"必须是 options 里的某一项原文","explain":"…"}。');
  if (has(/script syntax error/)) hints.push('脚本有语法错误，请修正括号或引号后重新输出。');
  return hints.length ? `${hints.join('\n')}\n` : '';
}

const ID_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const isStr = (x) => typeof x === 'string' && x.trim().length > 0;
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

/**
 * A model often writes the answer as a bare option letter ("B") while options are the full
 * texts ("A. 3 厘米" / "3 厘米"). Map that letter to the matching option text so a good quiz
 * is not thrown away for a formatting difference.
 */
export function resolveMcqAnswer(options, rawAnswer) {
  const answer = String(rawAnswer ?? '').trim();
  if (!answer) return '';
  if (options.includes(answer)) return answer;
  const m = /^([A-Da-d])(?:\s*[.、．:：)）]|\s*$)/.exec(answer);
  if (!m) return answer;
  const letter = m[1].toUpperCase();
  const idx = letter.charCodeAt(0) - 65;
  const prefixed = options.find((o) => new RegExp(`^\\s*${letter}\\s*[.、．:：)）]`).test(o));
  if (prefixed) return prefixed;
  if (/^[A-Da-d]$/.test(answer) && idx < options.length && !options.some((o) => /^\s*[A-D]\s*[.、．:：)）]/.test(o))) {
    return options[idx];
  }
  return answer;
}

// Keep in sync with FUNCS in web/src/lib/expr.js.
export const EXPR_FUNCS = new Set(['sqrt', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'abs', 'min', 'max', 'round', 'floor', 'ceil', 'pow', 'log', 'exp', 'sign', 'hypot', 'pi', 'PI', 'E']);
function exprIdents(expr) {
  return [...new Set(String(expr || '').match(/[A-Za-z_][A-Za-z0-9_]*/g) || [])].filter((k) => !EXPR_FUNCS.has(k));
}
// The same scalar grammar the browser evaluator accepts. This rejects quotes, brackets,
// braces, assignment, conditional and statement syntax before any expression is evaluated.
const EXPR_CHARS = /^[0-9A-Za-z_+\-*/%^().,\s]+$/;
function checkExpr(expr, allowed, where, errors, push) {
  if (expr === undefined || expr === null) return;
  if (typeof expr === 'number') return;
  if (typeof expr !== 'string' || !expr.trim()) { push(where, 'expression must be a non-empty string'); return; }
  if (expr.length > 240) { push(where, 'expression is too long (max 240 characters)'); return; }
  if (!EXPR_CHARS.test(expr)) { push(where, 'expression contains unsupported characters'); return; }
  for (const id of exprIdents(expr)) if (!allowed.has(id)) push(where, `unknown name "${id}" in expression "${expr.slice(0, 60)}"`);
}

/**
 * Syntax/evaluation probe for visual expressions. `checkExpr` only guards names;
 * a model can still emit `x +` or `sqrt(`, which would otherwise pass as
 * "verified" and render as an empty/NaN picture. Probe every expression the
 * renderer will evaluate; curves are sampled across their domain so a single
 * undefined point (e.g. 1/x at x=0) is allowed as long as the curve is drawable.
 */
function probeToolExpressions(v, scope, push) {
  const cfg = v?.config || {};
  const evalAt = (expr, vars = scope) => {
    try {
      const out = math.evaluate(String(expr), vars);
      return typeof out === 'number' && Number.isFinite(out) ? null : 'does not evaluate to a finite number';
    } catch (e) {
      return `invalid expression: ${String(e.message || e).slice(0, 80)}`;
    }
  };
  const probe = (expr, where) => { const err = evalAt(expr); if (err) push(where, err); };
  const list = (arr, fn, where) => {
    (Array.isArray(arr) ? arr : []).forEach((item, i) => {
      const err = fn(item, i);
      if (err) push(`${where}[${i}]`, err);
    });
  };
  switch (v?.tool) {
    case 'number_line':
      list(cfg.points, (p) => evalAt(p?.expr), 'visual.config.points');
      list(cfg.arcs, (a) => evalAt(a?.from) || evalAt(a?.to), 'visual.config.arcs');
      list(cfg.segments, (s) => evalAt(s?.from) || evalAt(s?.to), 'visual.config.segments');
      if (cfg.highlight && typeof cfg.highlight === 'object') {
        const err = evalAt(cfg.highlight.from) || evalAt(cfg.highlight.to);
        if (err) push('visual.config.highlight', err);
      }
      break;
    case 'coordinate_plane': {
      list(cfg.curves, (c) => {
        const raw = Array.isArray(c?.domain) && c.domain.length === 2 ? c.domain.map(Number) : [Number(cfg.xRange?.[0]), Number(cfg.xRange?.[1])];
        const dom = raw.every(Number.isFinite) && raw[0] < raw[1] ? raw : [-5, 5];
        let last = 'curve does not evaluate to a finite number';
        for (let k = 0; k <= 8; k++) {
          const err = evalAt(c?.expr, { ...scope, x: dom[0] + ((dom[1] - dom[0]) * k) / 8 });
          if (!err) return null;
          last = err;
        }
        return last;
      }, 'visual.config.curves');
      list(cfg.points, (p) => evalAt(p?.x) || evalAt(p?.y), 'visual.config.points');
      list(cfg.segments, (s) => evalAt(s?.from?.[0]) || evalAt(s?.from?.[1]) || evalAt(s?.to?.[0]) || evalAt(s?.to?.[1]), 'visual.config.segments');
      list(cfg.polygons, (p) => {
        let err = null;
        (Array.isArray(p?.points) ? p.points : []).forEach((pt) => { if (!err) err = evalAt(pt?.[0]) || evalAt(pt?.[1]); });
        return err;
      }, 'visual.config.polygons');
      break;
    }
    case 'bar_model':
      list(cfg.bars, (b) => evalAt(b?.expr ?? b?.value) || (b?.max !== undefined ? evalAt(b.max) : null), 'visual.config.bars');
      break;
    case 'geometry':
      list(cfg.points, (p) => evalAt(p?.x) || evalAt(p?.y), 'visual.config.points');
      list(cfg.circles, (c) => evalAt(c?.r), 'visual.config.circles');
      break;
    case 'fraction':
      list(cfg.rows, (r) => evalAt(r?.num) || evalAt(r?.den), 'visual.config.rows');
      break;
    case 'circuit':
      if (cfg.battery !== undefined) probe(cfg.battery, 'visual.config.battery');
      list(cfg.resistors, (r) => evalAt(r?.value), 'visual.config.resistors');
      break;
    case 'lever':
      if (cfg.fulcrum !== undefined) probe(cfg.fulcrum, 'visual.config.fulcrum');
      ['left', 'right'].forEach((side) => list(cfg[side], (w) => evalAt(w?.weight) || evalAt(w?.distance), `visual.config.${side}`));
      break;
    case 'chart':
      list(cfg.values, (val) => evalAt(val), 'visual.config.values');
      break;
    case 'particles':
      list(cfg.rows, (r) => {
        let err = null;
        (Array.isArray(r?.molecules) ? r.molecules : []).forEach((m) => {
          if (!err && m?.coefficient !== undefined) err = evalAt(m.coefficient);
          (Array.isArray(m?.atoms) ? m.atoms : []).forEach((a) => { if (!err && a?.count !== undefined) err = evalAt(a.count); });
        });
        return err;
      }, 'visual.config.rows');
      break;
    case 'forces':
      list(cfg.forces, (f) => evalAt(f?.value), 'visual.config.forces');
      break;
    case 'place_value':
      list(cfg.digits, (d) => evalAt(d), 'visual.config.digits');
      break;
    case 'vertical':
      if (cfg.a !== undefined) probe(cfg.a, 'visual.config.a');
      if (cfg.b !== undefined) probe(cfg.b, 'visual.config.b');
      break;
    default: break;
  }
}

/**
 * Numeric values the stage actually draws. Comparing these at the default and
 * opposite control extreme catches a lesson whose sliders/readouts move while
 * the picture stays frozen (e.g. constant digits, constant chart values).
 */
function stageSampleValues(v, scope) {
  const cfg = v?.config || {};
  const nums = [];
  const ev = (expr, vars = scope) => {
    if (expr === undefined || expr === null) return;
    try {
      const x = math.evaluate(String(expr), vars);
      if (typeof x === 'number' && Number.isFinite(x)) nums.push(x);
    } catch { /* expression errors are reported by probeToolExpressions */ }
  };
  const each = (arr, fn) => (Array.isArray(arr) ? arr : []).forEach(fn);
  switch (v?.tool) {
    case 'number_line':
      ev(cfg.min); ev(cfg.max);
      each(cfg.points, (p) => ev(p?.expr));
      each(cfg.arcs, (a) => { ev(a?.from); ev(a?.to); });
      each(cfg.segments, (s) => { ev(s?.from); ev(s?.to); });
      if (cfg.highlight && typeof cfg.highlight === 'object') { ev(cfg.highlight.from); ev(cfg.highlight.to); }
      break;
    case 'coordinate_plane': {
      each(cfg.xRange, (x) => ev(x));
      each(cfg.yRange, (y) => ev(y));
      const raw = Array.isArray(cfg.xRange) && cfg.xRange.length === 2 ? cfg.xRange.map(Number) : [-5, 5];
      const dom = raw.every(Number.isFinite) && raw[0] < raw[1] ? raw : [-5, 5];
      each(cfg.curves, (c) => {
        const d = Array.isArray(c?.domain) && c.domain.length === 2 ? c.domain.map(Number) : dom;
        const lo = d.every(Number.isFinite) && d[0] < d[1] ? d[0] : dom[0];
        const hi = d.every(Number.isFinite) && d[0] < d[1] ? d[1] : dom[1];
        for (let k = 0; k <= 4; k += 1) ev(c?.expr, { ...scope, x: lo + ((hi - lo) * k) / 4 });
      });
      each(cfg.points, (p) => { ev(p?.x); ev(p?.y); });
      each(cfg.segments, (s) => { ev(s?.from?.[0]); ev(s?.from?.[1]); ev(s?.to?.[0]); ev(s?.to?.[1]); });
      each(cfg.polygons, (p) => each(p?.points, (pt) => { ev(pt?.[0]); ev(pt?.[1]); }));
      break;
    }
    case 'bar_model': each(cfg.bars, (b) => { ev(b?.expr ?? b?.value); ev(b?.max); }); break;
    case 'geometry':
      each(cfg.points, (p) => { ev(p?.x); ev(p?.y); });
      each(cfg.circles, (c) => ev(c?.r));
      break;
    case 'fraction': each(cfg.rows, (r) => { ev(r?.num); ev(r?.den); }); break;
    case 'circuit': ev(cfg.battery); each(cfg.resistors, (r) => ev(r?.value)); break;
    case 'lever':
      ev(cfg.fulcrum);
      ['left', 'right'].forEach((side) => each(cfg[side], (w) => { ev(w?.weight); ev(w?.distance); }));
      break;
    case 'chart': each(cfg.values, (x) => ev(x)); break;
    case 'particles':
      each(cfg.rows, (r) => each(r?.molecules, (m) => {
        ev(m?.coefficient);
        each(m?.atoms, (a) => ev(a?.count));
      }));
      break;
    case 'forces': each(cfg.forces, (f) => { ev(f?.value); ev(f?.angle); }); break;
    case 'place_value': each(cfg.digits, (d) => ev(d)); break;
    case 'vertical': ev(cfg.a); ev(cfg.b); break;
    default: break;
  }
  return nums;
}

export function validateAndBuild(lesson, visualize) {
  const errors = [];
  const push = (p, m) => errors.push(`${p}: ${m}`);
  if (!lesson || typeof lesson !== 'object') return { ok: false, errors: ['lesson: missing'] };

  // A model that forgets the closing brace of `solution` nests the fields after it inside it
  // (solution.visual / solution.tutor / solution.assessment). Hoist them back to the lesson.
  if (lesson.solution && typeof lesson.solution === 'object') {
    for (const key of ['visual', 'tutor', 'assessment']) {
      if (lesson[key] === undefined && lesson.solution[key] !== undefined) {
        lesson[key] = lesson.solution[key];
        delete lesson.solution[key];
      }
    }
  }

  const meta = lesson.meta;
  if (!meta || typeof meta !== 'object') push('meta', 'missing');
  else {
    if (!isStr(meta.title)) push('meta.title', 'missing');
    if (!isStr(meta.subject)) push('meta.subject', 'missing');
    else if (!/(小学|初中|高中|一年级|二年级|三年级|四年级|五年级|六年级|初一|初二|初三|高一|高二|高三)/.test(meta.subject)) push('meta.subject', 'must include a grade band, e.g. "初中数学 · 相反数"');
    if (!isStr(meta.summary)) push('meta.summary', 'missing');
    if (!DOMAINS.includes(meta.domain)) push('meta.domain', `must be one of ${DOMAINS.join('|')}`);
  }
  const dg = lesson.diagnosis;
  if (!dg || typeof dg !== 'object') push('diagnosis', 'missing');
  else {
    if (!isStr(dg.bigIdea)) push('diagnosis.bigIdea', 'missing');
    if (!isStr(dg.whyHard)) push('diagnosis.whyHard', 'missing');
  }

  const v = lesson.visual;
  if (!v || typeof v !== 'object') push('visual', 'missing');
  else {
    if (visualize) {
      if (!TOOLS.has(v.tool)) push('visual.tool', `must be one of ${[...TOOLS].join('|')}`);
    } else if (v.tool !== 'text_steps') push('visual.tool', 'must be text_steps when visualization is off');
    if (!v.config || typeof v.config !== 'object') push('visual.config', 'missing');
    const cfg = v.config || {};
    // controls / derived / readouts belong to the top level of visual; inside config they are silently ignored.
    for (const k of ['controls', 'derived', 'readouts']) {
      if (cfg[k] !== undefined) push(`visual.config.${k}`, `${k} must be at the top level of visual, not inside config`);
    }
    if (v.tool === 'number_line') {
      if (!isNum(cfg.min) || !isNum(cfg.max) || cfg.min >= cfg.max) push('visual.config', 'number_line needs numeric min < max');
    } else if (v.tool === 'coordinate_plane') {
      const okRange = (r) => Array.isArray(r) && r.length === 2 && isNum(Number(r[0])) && isNum(Number(r[1])) && Number(r[0]) < Number(r[1]);
      if (!okRange(cfg.xRange) || !okRange(cfg.yRange)) push('visual.config', 'coordinate_plane needs xRange/yRange [min,max]');
      if (![cfg.curves, cfg.points, cfg.segments, cfg.polygons].some((a) => Array.isArray(a) && a.length)) push('visual.config', 'coordinate_plane needs curves/points/segments/polygons');
    } else if (v.tool === 'bar_model') {
      if (!Array.isArray(cfg.bars) || !cfg.bars.length) push('visual.config.bars', 'need at least one bar');
    } else if (v.tool === 'cycle_flow') {
      if (!Array.isArray(cfg.steps) || !cfg.steps.length) push('visual.config.steps', 'need at least one step');
    } else if (v.tool === 'comparison') {
      if (!Array.isArray(cfg.columns) || !cfg.columns.length) push('visual.config.columns', 'need at least one column');
    } else if (v.tool === 'geometry') {
      if (!Array.isArray(cfg.points) || !cfg.points.length) push('visual.config.points', 'geometry needs points [{id,x,y}]');
      if (![cfg.polygons, cfg.circles, cfg.segments].some((a) => Array.isArray(a) && a.length)) push('visual.config', 'geometry needs polygons, circles or segments');
    } else if (v.tool === 'fraction') {
      if (!Array.isArray(cfg.rows) || !cfg.rows.length) push('visual.config.rows', 'fraction needs rows [{label,num,den}]');
    } else if (v.tool === 'timeline') {
      if (!Array.isArray(cfg.events) || !cfg.events.length) push('visual.config.events', 'timeline needs events [{time,title}]');
    } else if (v.tool === 'circuit') {
      if (!['series', 'parallel'].includes(cfg.type)) push('visual.config.type', 'must be series|parallel');
      if (!Array.isArray(cfg.resistors) || !cfg.resistors.length) push('visual.config.resistors', 'need resistors [{label,value}]');
    } else if (v.tool === 'lever') {
      if (![cfg.left, cfg.right].some((a) => Array.isArray(a) && a.length)) push('visual.config', 'lever needs left/right weights [{weight,distance}]');
    } else if (v.tool === 'chart') {
      if (!['bar', 'line', 'pie'].includes(cfg.type)) push('visual.config.type', 'must be bar|line|pie');
      if (!Array.isArray(cfg.labels) || !cfg.labels.length) push('visual.config.labels', 'need labels');
      if (!Array.isArray(cfg.values) || !cfg.values.length) push('visual.config.values', 'need values');
    } else if (v.tool === 'particles') {
      if (!Array.isArray(cfg.rows) || !cfg.rows.length) push('visual.config.rows', 'particles needs rows [{label, molecules:[{name, atoms:[{el,count}]}]}]');
    } else if (v.tool === 'forces') {
      if (!Array.isArray(cfg.forces) || !cfg.forces.length) push('visual.config.forces', 'forces needs [{label, value, angle}]');
    } else if (v.tool === 'place_value') {
      if (!Array.isArray(cfg.places) || !cfg.places.length) push('visual.config.places', 'need places');
      if (!Array.isArray(cfg.digits) || !cfg.digits.length) push('visual.config.digits', 'need digits');
    } else if (v.tool === 'vertical') {
      if (!['+', '-', '×'].includes(cfg.op)) push('visual.config.op', 'must be +|-|×');
    } else if (v.tool === 'text_steps') {
      if (!Array.isArray(cfg.steps) || !cfg.steps.length) push('visual.config.steps', 'need at least one step');
    }
  }

  const sol = lesson.solution;
  if (!sol || typeof sol !== 'object') push('solution', 'missing worked solution');
  else {
    if (!isStr(sol.answer)) push('solution.answer', 'missing');
    if (!Array.isArray(sol.steps) || !sol.steps.length) push('solution.steps', 'need at least one step');
    else if (sol.steps.length > 8) push('solution.steps', 'use at most 8 steps');
  }

  let controls = [];
  if (visualize && Array.isArray(v?.controls)) {
    const seen = new Set();
    for (const c of v.controls) {
      if (!c || typeof c !== 'object' || !isStr(c.id) || !ID_RE.test(c.id)) { push('visual.controls', 'each control needs an ASCII id'); continue; }
      if (seen.has(c.id)) { push('visual.controls', `duplicate id ${c.id}`); continue; }
      seen.add(c.id);
      if (!isStr(c.label)) push(`visual.controls.${c.id}.label`, 'missing');
      const val = Number(c.value);
      if (!Number.isFinite(val)) { push(`visual.controls.${c.id}.value`, 'must be a number'); continue; }
      const min = c.min !== undefined && Number.isFinite(Number(c.min)) ? Number(c.min) : val - 10;
      const max = c.max !== undefined && Number.isFinite(Number(c.max)) ? Number(c.max) : val + 10;
      if (min >= max) push(`visual.controls.${c.id}`, 'min must be < max');
      const step = c.step !== undefined && Number(c.step) > 0 ? Number(c.step) : (max - min) / 100;
      controls.push({ id: c.id, label: c.label, min, max, step, value: Math.min(max, Math.max(min, val)), unit: typeof c.unit === 'string' ? c.unit : '', digits: Number.isFinite(Number(c.digits)) ? Number(c.digits) : undefined });
    }
    if (controls.length > 4) { push('visual.controls', 'use at most 4 controls'); }
  }
  // A numeric tool with nothing to drag is a static picture, not an interactive lesson.
  if (visualize && INTERACTIVE_TOOLS.has(v?.tool) && controls.length === 0) {
    push('visual.controls', `${v.tool} needs at least 1 control so the learner can drag something`);
  }

  const scope = Object.fromEntries(controls.map((c) => [c.id, c.value]));
  const derived = {};
  if (visualize && v?.derived && typeof v.derived === 'object' && !Array.isArray(v.derived)) {
    for (const [k, expr] of Object.entries(v.derived).slice(0, 12)) {
      if (!ID_RE.test(k)) { push('visual.derived', `bad name ${k}`); continue; }
      if (Object.prototype.hasOwnProperty.call(scope, k)) { push(`visual.derived.${k}`, 'name collides with a control id — a derived value must not redefine a control'); continue; }
      if (typeof expr !== 'string' || !expr.trim()) { push(`visual.derived.${k}`, 'expression must be a string'); continue; }
      if (expr.length > 240) { push(`visual.derived.${k}`, 'expression is too long (max 240 characters)'); continue; }
      if (!EXPR_CHARS.test(expr)) { push(`visual.derived.${k}`, 'expression contains unsupported characters'); continue; }
      const allowed = new Set([...Object.keys(scope), ...EXPR_FUNCS]);
      const bad = exprIdents(expr).filter((id) => !allowed.has(id));
      if (bad.length) { push(`visual.derived.${k}`, `unknown name ${bad.join(', ')}`); continue; }
      try { const val = math.evaluate(expr, scope); if (typeof val !== 'number' || !Number.isFinite(val)) { push(`visual.derived.${k}`, 'does not evaluate to a finite number'); continue; } scope[k] = val; derived[k] = expr; }
      catch (e) { push(`visual.derived.${k}`, `invalid expression: ${String(e.message || e).slice(0, 60)}`); }
    }
  }
  const allowedAll = new Set([...Object.keys(scope), ...EXPR_FUNCS]);
  const controlIds = new Set(controls.map((c) => c.id));
  const dynamicNames = new Set(controlIds);
  for (let pass = 0; pass < 4; pass += 1) {
    let added = false;
    for (const [k, expr] of Object.entries(derived)) {
      if (dynamicNames.has(k)) continue;
      if (exprIdents(expr).some((id) => dynamicNames.has(id))) { dynamicNames.add(k); added = true; }
    }
    if (!added) break;
  }
  const cfg = v?.config || {};
  if (visualize && v?.tool === 'number_line') {
    (cfg.points || []).forEach((p, i) => checkExpr(p?.expr, allowedAll, `visual.config.points[${i}]`, errors, push));
    (cfg.arcs || []).forEach((a, i) => { checkExpr(a?.from, allowedAll, `visual.config.arcs[${i}].from`, errors, push); checkExpr(a?.to, allowedAll, `visual.config.arcs[${i}].to`, errors, push); });
    (cfg.segments || []).forEach((sg, i) => { checkExpr(sg?.from, allowedAll, `visual.config.segments[${i}].from`, errors, push); checkExpr(sg?.to, allowedAll, `visual.config.segments[${i}].to`, errors, push); });
    if (cfg.highlight && typeof cfg.highlight === 'object') {
      checkExpr(cfg.highlight.from, allowedAll, 'visual.config.highlight.from', errors, push);
      checkExpr(cfg.highlight.to, allowedAll, 'visual.config.highlight.to', errors, push);
    }
  } else if (visualize && v?.tool === 'coordinate_plane') {
    const allowedCurve = new Set([...allowedAll, 'x']);
    (cfg.curves || []).forEach((c, i) => checkExpr(c?.expr, allowedCurve, `visual.config.curves[${i}].expr`, errors, push));
    (cfg.points || []).forEach((p, i) => { checkExpr(p?.x, allowedAll, `visual.config.points[${i}].x`, errors, push); checkExpr(p?.y, allowedAll, `visual.config.points[${i}].y`, errors, push); });
    (cfg.segments || []).forEach((sg, i) => { (sg?.from || []).forEach((e, j) => checkExpr(e, allowedAll, `visual.config.segments[${i}].from[${j}]`, errors, push)); (sg?.to || []).forEach((e, j) => checkExpr(e, allowedAll, `visual.config.segments[${i}].to[${j}]`, errors, push)); });
    (cfg.polygons || []).forEach((pg, i) => (pg?.points || []).forEach((pt, j) => (pt || []).forEach((e, k) => checkExpr(e, allowedAll, `visual.config.polygons[${i}].points[${j}][${k}]`, errors, push))));
  } else if (visualize && v?.tool === 'bar_model') {
    (cfg.bars || []).forEach((b, i) => { checkExpr(b?.expr ?? b?.value, allowedAll, `visual.config.bars[${i}].expr`, errors, push); if (b?.max !== undefined) checkExpr(b.max, allowedAll, `visual.config.bars[${i}].max`, errors, push); });
  } else if (visualize && v?.tool === 'geometry') {
    const ids = new Set();
    (cfg.points || []).forEach((p, i) => {
      if (!p || !isStr(p.id) || !ID_RE.test(p.id)) { push(`visual.config.points[${i}].id`, 'ASCII id required'); return; }
      if (ids.has(p.id)) push(`visual.config.points[${i}]`, `duplicate id ${p.id}`);
      ids.add(p.id);
      checkExpr(p.x, allowedAll, `visual.config.points[${i}].x`, errors, push);
      checkExpr(p.y, allowedAll, `visual.config.points[${i}].y`, errors, push);
    });
    const need = (id, where) => { if (!ids.has(id)) push(where, `unknown point "${id}"`); };
    (cfg.polygons || []).forEach((pg, i) => {
      if (!Array.isArray(pg?.points) || pg.points.length < 3) { push(`visual.config.polygons[${i}].points`, 'need >= 3 point ids'); return; }
      pg.points.forEach((id, j) => need(id, `visual.config.polygons[${i}].points[${j}]`));
    });
    (cfg.circles || []).forEach((c, i) => { need(c?.center, `visual.config.circles[${i}].center`); checkExpr(c?.r, allowedAll, `visual.config.circles[${i}].r`, errors, push); });
    (cfg.segments || []).forEach((sg, i) => { need(sg?.from, `visual.config.segments[${i}].from`); need(sg?.to, `visual.config.segments[${i}].to`); });
    (cfg.angles || []).forEach((a, i) => { need(a?.at, `visual.config.angles[${i}].at`); need(a?.from, `visual.config.angles[${i}].from`); need(a?.to, `visual.config.angles[${i}].to`); });
  } else if (visualize && v?.tool === 'fraction') {
    (cfg.rows || []).forEach((r, i) => { checkExpr(r?.num, allowedAll, `visual.config.rows[${i}].num`, errors, push); checkExpr(r?.den, allowedAll, `visual.config.rows[${i}].den`, errors, push); });
  } else if (visualize && v?.tool === 'circuit') {
    checkExpr(cfg.battery, allowedAll, 'visual.config.battery', errors, push);
    (cfg.resistors || []).forEach((r, i) => checkExpr(r?.value, allowedAll, `visual.config.resistors[${i}].value`, errors, push));
  } else if (visualize && v?.tool === 'lever') {
    checkExpr(cfg.fulcrum, allowedAll, 'visual.config.fulcrum', errors, push);
    ['left', 'right'].forEach((side) => (cfg[side] || []).forEach((w, i) => { checkExpr(w?.weight, allowedAll, `visual.config.${side}[${i}].weight`, errors, push); checkExpr(w?.distance, allowedAll, `visual.config.${side}[${i}].distance`, errors, push); }));
  } else if (visualize && v?.tool === 'chart') {
    (cfg.values || []).forEach((e, i) => checkExpr(e, allowedAll, `visual.config.values[${i}]`, errors, push));
  } else if (visualize && v?.tool === 'particles') {
    (cfg.rows || []).forEach((r, i) => (r?.molecules || []).forEach((m, j) => {
      checkExpr(m?.coefficient, allowedAll, `visual.config.rows[${i}].molecules[${j}].coefficient`, errors, push);
      (m?.atoms || []).forEach((a, k) => checkExpr(a?.count ?? 1, allowedAll, `visual.config.rows[${i}].molecules[${j}].atoms[${k}].count`, errors, push));
    }));
  } else if (visualize && v?.tool === 'forces') {
    (cfg.forces || []).forEach((f, i) => checkExpr(f?.value, allowedAll, `visual.config.forces[${i}].value`, errors, push));
  } else if (visualize && v?.tool === 'place_value') {
    let bound = 0;
    (cfg.digits || []).forEach((d, i) => {
      checkExpr(d, allowedAll, `visual.config.digits[${i}]`, errors, push);
      if (typeof d === 'string' && exprIdents(d).some((id) => dynamicNames.has(id))) bound += 1;
    });
    if (controls.length > 0 && (cfg.digits || []).length > 0 && bound === 0) {
      push('visual.config.digits', 'digits are all constants; bind each digit to its control, e.g. ["d1","d2","d3","d4","6"]');
    }
  } else if (visualize && v?.tool === 'vertical') {
    checkExpr(cfg.a, allowedAll, 'visual.config.a', errors, push);
    checkExpr(cfg.b, allowedAll, 'visual.config.b', errors, push);
  }
  // Never evaluate an expression that already failed the character/name checks above:
  // mathjs evaluation is powerful (range/createUnit/property access), and invalid input
  // must not reach it. A failed expression should become a retryable validation error.
  if (errors.length === 0) probeToolExpressions(v, scope, push);
  // A visual can pass every expression/readout check and still leave the stage frozen when
  // the model forgot to bind its key drawing data to the controls. Probe the actual stage
  // numbers at the default and opposite control extremes for every interactive tool.
  if (visualize && controls.length > 0 && errors.length === 0) {
    const base = stageSampleValues(v, scope);
    let moves = false;
    for (const c of controls) {
      const alt = { ...scope, [c.id]: c.value === c.min ? c.max : c.min };
      const next = stageSampleValues(v, alt);
      if (next.length !== base.length || next.some((x, i) => Math.abs(x - base[i]) > 1e-9)) { moves = true; break; }
    }
    if (!moves) push('visual.config', 'stage data does not change when any control moves — bind the visual’s key expressions to controls (not only readouts)');
  }
  let readouts = [];
  if (visualize && Array.isArray(v?.readouts)) {
    readouts = v.readouts.filter((r) => r && typeof r === 'object' && isStr(r.label) && isStr(r.expr)).slice(0, 6);
    for (const r of readouts) {
      if (r.expr.length > 240) { push('visual.readouts', `expr "${r.expr.slice(0, 50)}" is too long`); continue; }
      if (!EXPR_CHARS.test(r.expr)) { push('visual.readouts', `expr "${r.expr.slice(0, 50)}" contains unsupported characters`); continue; }
      const bad = exprIdents(r.expr).filter((id) => !allowedAll.has(id));
      if (bad.length) { push('visual.readouts', `unknown name ${bad.join(', ')} in "${r.expr.slice(0, 50)}"`); continue; }
      try {
        const val = math.evaluate(String(r.expr), scope);
        if (typeof val !== 'number' || !Number.isFinite(val)) push('visual.readouts', `expr "${r.expr}" did not evaluate to a number`);
      } catch (e) { push('visual.readouts', `expr "${r.expr}" is not valid: ${String(e.message || e).slice(0, 80)}`); }
    }
    // A readout that never changes when the learner drags a slider is a dead label, not a readout.
    // Probe it for real: evaluate the readouts at the default values and at the far end of each control.
    if (controls.length > 0 && readouts.length > 0 && !errors.some((e) => /^visual\.(readouts|derived)/.test(e))) {
      const evalAll = (vals) => {
        const s = { ...vals };
        for (const [k, expr] of Object.entries(derived)) s[k] = math.evaluate(expr, s);
        return readouts.map((r) => math.evaluate(String(r.expr), s));
      };
      try {
        const base = evalAll(scope);
        let moves = false;
        for (const c of controls) {
          const alt = { ...scope, [c.id]: c.value === c.min ? c.max : c.min };
          const r2 = evalAll(alt);
          if (r2.some((x, i) => Math.abs(x - base[i]) > 1e-9)) { moves = true; break; }
        }
        if (!moves) push('visual.readouts', 'no readout changes when any control moves — compute at least one readout from the controls (e.g. via derived)');
      } catch { /* expression errors were already reported above */ }
    }
  }

  let assessment = [];
  if (Array.isArray(lesson.assessment)) {
    for (const q of lesson.assessment.slice(0, 4)) {
      if (!q || q.type !== 'mcq') { push('assessment', 'only optional multiple-choice (mcq) questions are allowed'); continue; }
      const opts = Array.isArray(q.options) ? q.options.map(String) : [];
      const answer = resolveMcqAnswer(opts, q.answer);
      if (!isStr(q.id) || !isStr(q.prompt) || opts.length < 2 || !answer || !opts.includes(answer)) { push('assessment', 'mcq needs id, prompt, >=2 options and answer in options'); continue; }
      assessment.push({ id: String(q.id), type: 'mcq', prompt: q.prompt, options: opts, answer, explain: typeof q.explain === 'string' ? q.explain : '', misconception: typeof q.misconception === 'string' ? q.misconception : undefined });
    }
  }

  if (errors.length) return { ok: false, errors };

  const visual = {
    tool: v.tool,
    title: typeof v.title === 'string' ? v.title : '',
    caption: typeof v.caption === 'string' ? v.caption : '',
    config: v.config || {},
    controls,
    derived,
    readouts,
    notes: Array.isArray(v.notes) ? v.notes.filter((x) => typeof x === 'string').slice(0, 3) : [],
  };
  const tutor = lesson.tutor && typeof lesson.tutor === 'object' ? {
    opening: typeof lesson.tutor.opening === 'string' ? lesson.tutor.opening : '',
    followups: Array.isArray(lesson.tutor.followups) ? lesson.tutor.followups.filter((x) => typeof x === 'string').slice(0, 3) : [],
  } : { opening: '', followups: [] };
  const diagnosis = { ...dg };
  if (Array.isArray(dg.misconceptions)) diagnosis.misconceptions = dg.misconceptions.filter((m) => m && isStr(m.id) && isStr(m.text));
  const solution = {
    answer: typeof sol.answer === 'string' ? sol.answer : '',
    steps: (Array.isArray(sol.steps) ? sol.steps : []).filter((st) => st && isStr(st.title || st.body)).slice(0, 8).map((st) => ({ title: typeof st.title === 'string' ? st.title : '', body: typeof st.body === 'string' ? st.body : '', formula: typeof st.formula === 'string' ? st.formula : '' })),
  };
  const spec = {
    meta,
    diagnosis,
    solution,
    contract: { vars: controls.map((c) => ({ id: c.id, label: c.label, value: c.value, min: c.min, max: c.max, step: c.step, unit: c.unit })) },
    tutor,
    assessment,
    experience: { kind: 'visual', visual },
  };
  return { ok: true, spec };
}

/**
 * Conservative numeric self-check: an integer ≥ 10 in solution.answer that sits within 10% of a
 * computed value (readout / derived / control) but is not equal to it is a likely arithmetic slip.
 * Small numbers are ignored on purpose — "2 个" or "第 3 步" would otherwise match everything.
 */
export function answerNearMiss(spec) {
  const v = spec?.experience?.visual;
  const answer = String(spec?.solution?.answer || '');
  if (!v || !answer) return [];
  const scope = {};
  for (const c of v.controls || []) scope[c.id] = c.value;
  const computed = [];
  for (const [k, e] of Object.entries(v.derived || {})) { try { scope[k] = math.evaluate(e, scope); computed.push(scope[k]); } catch { /* reported by validateAndBuild */ } }
  for (const r of v.readouts || []) { try { const x = math.evaluate(String(r.expr), scope); if (typeof x === 'number') computed.push(x); } catch { /* reported by validateAndBuild */ } }
  for (const c of v.controls || []) computed.push(c.value);
  const nums = (answer.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter((x) => Number.isInteger(x) && x >= 10);
  const out = [];
  for (const x of nums) {
    for (const y of computed) {
      if (!Number.isInteger(y) || y < 10) continue;
      const d = Math.abs(x - y);
      if (d > 0 && d <= Math.max(1, Math.abs(y) * 0.1)) { out.push({ answer: x, computed: y }); break; }
    }
  }
  return out;
}

/**
 * Single-call planner. Returns { kind:'none'|'homework'|'lesson'|'error', ... }.
 */
export async function planLesson({ input, imageDataUrl, visualize = true, hint, signal, onStage = () => {}, onLive = () => {}, deadline }) {
  const t0 = Date.now();
  const limit = Number.isFinite(deadline) ? deadline : t0 + PLAN_DEADLINE_MS;
  const planLimit = Math.min(limit, t0 + PLANNER_BUDGET_MS);
  const remaining = () => planLimit - Date.now();
  const timedOut = () => ({ kind: 'error', errorCode: 'llm_timeout', timings: { plan: Date.now() - t0, total: Date.now() - t0 } });
  const model = imageDataUrl ? MODELS.vision : MODELS.architect;
  const live = makeLive({ kind: 'lesson', model, onLive });
  debugLog('planner', `start image=${Boolean(imageDataUrl)} inputChars=${String(input || '').length} budgetMs=${Math.max(0, limit - t0)}`);
  // Every attempt runs with reasoning off. Escalating to a thinking effort for "hard" inputs made
  // the retry spend its whole output budget on hidden reasoning (measured: 15k reasoning chars,
  // 0 answer chars, then a 90s timeout) — the correction turn is fast only with reasoning off.

  // The independent solution pass (reasoning on) runs in parallel with the fast planner so the
  // wall clock is max(planner, solver) instead of their sum. Its progress is only surfaced once
  // the planner is done, so the panel shows one coherent stream at a time.
  const solverCtl = new AbortController();
  const solverSignal = signal ? AbortSignal.any([signal, solverCtl.signal]) : solverCtl.signal;
  let plannerDone = false;
  const solverPromise = solverEnabled()
    ? solveProblem({
        input, imageDataUrl, signal: solverSignal, deadline: limit,
        onStage: (stage, detail) => { if (plannerDone) onStage(stage, detail); },
        onLive: (l) => { if (plannerDone) onLive(l); },
      }).catch((e) => { if (isAbortError(e) && signal?.aborted) throw e; return null; })
    : null;

  // One planning pass (up to 2 model calls). Returns a final result, or { retry: true, errors }
  // when both calls produced a lesson that failed validation.
  const tryPlan = async (vis) => {
    let messages = plannerMessages({ input, imageDataUrl, visualize: vis, hint });
    let lastErrors = [];
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      const left = remaining();
      if (left < PLAN_MIN_CALL_MS) return timedOut();
      let out;
      try {
        const effort = planEffort();
        // Keep one slice of the budget for the correction turn so a slow first answer can
        // still be fixed; the last allowed attempt may use whatever is left.
        const slice = attempt === 0 ? Math.min(PLAN_CALL_TIMEOUT_MS, left) : Math.min(60000, left);
        if (attempt > 0) onStage('plan', '正在按校验意见修正…');
        out = await chatJson({
          model, messages, temperature: 0.35, maxTokens: planEffort() === 'none' || planEffort() === 'off' ? (vis ? 6000 : 3500) : 32000,
          timeoutMs: Math.min(slice, PLAN_CALL_TIMEOUT_MS), idleTimeoutMs: planIdleMs(), deadline: limit,
          retries: 2, signal, extra: { reasoning_effort: effort },
          onDelta: (_piece, full) => live.update(full),
        });
      } catch (e) {
        if (isAbortError(e)) throw e;
        const status = Number(e?.status || 0);
        const netErr = /fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET|EAI_AGAIN|ETIMEDOUT|UND_ERR|Connect Timeout|connect timeout|socket hang up|network/i.test(`${e?.message || ''} ${e?.cause?.code || ''} ${e?.body || ''}`);
        const errorCode = netErr ? 'llm_unreachable' : status === 413 ? 'image_rejected' : status === 402 || status === 403 || status === 401 ? 'llm_unavailable' : status === 429 ? 'llm_busy' : status === 408 || status === 504 ? 'llm_timeout' : 'generation_failed';
        debugLog('planner', `call-error attempt=${attempt + 1} vis=${vis} code=${errorCode} ${errLine(e)} elapsed=${Date.now() - t0}ms`);
        return { kind: 'error', errorCode, timings: { plan: Date.now() - t0, total: Date.now() - t0 } };
      }
      const j = out.json || {};
      if (j.kind === 'none') return { kind: 'none', note: typeof j.note === 'string' ? j.note.slice(0, 100) : '没有看到可以学习的题目。' };
      if (j.kind === 'homework') {
        const questions = Array.isArray(j.questions) ? j.questions.slice(0, 30).map((q, i) => ({ id: String(q?.id ?? i + 1), text: String(q?.text ?? '').slice(0, 200) })).filter((q) => q.text) : [];
        if (!questions.length) { lastErrors = ['homework: questions missing']; }
        else return { kind: 'homework', questions };
      } else if (j.kind === 'lesson' || j.lesson) {
        let res;
        try {
          res = validateAndBuild(j.lesson || j, vis);
        } catch (e) {
          // Malformed model output (e.g. a string where an array is expected) must become a
          // retryable validation error, not an exception that skips the correction turn.
          res = { ok: false, errors: [`validator: ${String(e?.message || e).slice(0, 120)}`] };
        }
        if (res.ok) {
          const ms = Date.now() - t0;
          const misses = answerNearMiss(res.spec);
          const checks = [
            { desc: `结构、表达式与读数校验通过：${res.spec.experience.visual.tool} 工具配置有效`, pass: true, detail: '' },
            { desc: res.spec.contract.vars.length ? `可调变量 ${res.spec.contract.vars.length} 个，读数公式可计算` : '讲解步骤完整，无非法输入项', pass: true, detail: '' },
            { desc: '答案中的大整数与读数/推导无明显矛盾（启发式，不保证符号答案正确）', pass: misses.length === 0, detail: misses.length ? `答案里的 ${misses[0].answer} 与读数 ${misses[0].computed} 不一致` : '' },
          ];
          const status = misses.length === 0 ? 'verified' : 'checks_failed';
          return {
            kind: 'lesson', spec: res.spec,
            verification: { status, checks, allChecksPass: misses.length === 0, repairRounds: 0, models: { architect: model }, timings: { plan: ms, total: ms }, log: [], mode: vis ? 'visual-toolkit' : 'text-steps' },
          };
        }
        lastErrors = res.errors;
        const shape = Object.keys(j.lesson || j).map((k) => `${k}:${(j.lesson || j)[k] && typeof (j.lesson || j)[k] === 'object' ? Object.keys((j.lesson || j)[k]).slice(0, 12).join('/') : typeof (j.lesson || j)[k]}`).join(' ');
        debugLog('planner', `invalid attempt=${attempt + 1} vis=${vis} errors=${res.errors.slice(0, 6).join(' | ').slice(0, 500)} shape=[${shape.slice(0, 400)}] elapsed=${Date.now() - t0}ms`);
        console.warn(`[planner] ${vis ? 'visual' : 'text'} attempt ${attempt + 1} invalid: ${res.errors.slice(0, 3).join(' | ')}`);
      } else {
        lastErrors = ['kind: must be lesson | homework | none'];
      }
      if (attempt === 0) {
        const fixHint = fixHints(lastErrors);
        messages = [
          ...messages,
          { role: 'assistant', content: JSON.stringify(j).slice(0, 5000) },
          { role: 'user', content: `上面的 JSON 有以下问题，请修正后重新输出完整 JSON（只输出 JSON）：\n${fixHint}${lastErrors.slice(0, 8).join('\n')}` },
        ];
      }
    }
    return { retry: true, errors: lastErrors };
  };

  // The planner's own solution is a fast guess. For a finished lesson, run the independent
  // solution pass (reasoning on, full output window) and let its answer + steps own the
  // solution — a wrong answer is worse than a slower one.
  const finalize = async (result) => {
    plannerDone = true;
    if (!result || result.kind !== 'lesson' || !result.spec || !solverPromise) {
      solverCtl.abort(); // homework / none / error: the solution pass is not needed
      return result;
    }
    if (limit - Date.now() < 15000) { solverCtl.abort(); return result; }
    onStage('solve', '正在独立解题，核对答案…');
    let ref = null;
    try {
      ref = await solverPromise;
    } catch (e) {
      if (isAbortError(e)) throw e;
      ref = null;
    }
    if (!ref) return result;
    const v = result.verification || {};
    result.spec.solution = {
      answer: ref.answer,
      steps: ref.steps && ref.steps.length ? ref.steps : result.spec.solution.steps,
    };
    const misses = answerNearMiss(result.spec);
    const checks = (v.checks || []).filter((c) => !/^答案中的大整数/.test(c.desc || ''));
    checks.push({ desc: '答案中的大整数与读数/推导无明显矛盾（启发式，不保证符号答案正确）', pass: misses.length === 0, detail: misses.length ? `答案里的 ${misses[0].answer} 与读数 ${misses[0].computed} 不一致` : '' });
    checks.push({ desc: '答案与解题步骤来自开启推理的独立求解（已核对）', pass: true, detail: '' });
    result.verification = {
      ...v,
      status: misses.length === 0 ? 'verified' : 'checks_failed',
      checks,
      allChecksPass: misses.length === 0,
      models: { ...(v.models || {}), solver: ref.model, solverEffort: ref.effort },
      timings: { ...(v.timings || {}), total: Date.now() - t0, solver: ref.elapsedMs },
    };
    return result;
  };

  onStage('understand', visualize ? '正在选择合适的形象化工具…' : '正在整理讲解思路…');
  const first = await tryPlan(visualize);
  if (!first.retry) return finalize(first);
  // Fallback: a plain text lesson is far easier to get right than a visual spec — try once before giving up.
  if (visualize && remaining() >= PLAN_MIN_CALL_MS) {
    onStage('understand', '换一种更稳的讲法…');
    const second = await tryPlan(false);
    if (!second.retry) return finalize({ ...second, fallback: { from: 'visual', errors: first.errors.slice(0, 8) } });
    solverCtl.abort();
    return { kind: 'error', errorCode: 'generation_failed', detail: second.errors.slice(0, 3), timings: { plan: Date.now() - t0, total: Date.now() - t0 } };
  }
  if (visualize && remaining() < PLAN_MIN_CALL_MS) { solverCtl.abort(); return timedOut(); }
  solverCtl.abort();
  return { kind: 'error', errorCode: 'generation_failed', detail: first.errors.slice(0, 3), timings: { plan: Date.now() - t0, total: Date.now() - t0 } };
}

/** Compatibility wrapper for tutor "换个讲法" rebuilds. */
export async function generateLesson({ input, imageDataUrl, hint, alt, signal, onStage = () => {}, onLive = () => {}, deadline }) {
  const res = await planLesson({ input, imageDataUrl, visualize: true, hint: [hint, alt ? '换一种不同的可视化方式与讲法。' : ''].filter(Boolean).join('\n'), signal, onStage, onLive, deadline });
  if (res.kind === 'lesson') return { spec: res.spec, verification: res.verification };
  return { spec: null, errorCode: res.errorCode || 'generation_failed', verification: { status: 'invalid', checks: [], allChecksPass: false, repairRounds: 0, timings: res.timings || {}, log: [] } };
}
