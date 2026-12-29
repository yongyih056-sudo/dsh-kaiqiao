// Plain-language summaries + data tables for every visual tool.
// The SVG is decorative for assistive tech (aria-hidden); these strings are the accessible equivalent.
import { evalExpr } from '../../lib/expr.js';
import { num, fmt, clamp } from './shared.js';

const ok = (v) => typeof v === 'number' && Number.isFinite(v);
const list = (v) => (Array.isArray(v) ? v : []);
const clean = (parts, sep = '；') => parts.filter(Boolean).join(sep);
const table = (columns, rows) => (rows.length ? { columns, rows } : null);

function pointOf(arr, values) {
  if (!Array.isArray(arr) || arr.length < 2) return null;
  const x = evalExpr(arr[0], values), y = evalExpr(arr[1], values);
  return ok(x) && ok(y) ? [x, y] : null;
}
function polyArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}
function angleDeg(at, from, to) {
  const v1 = [from[0] - at[0], from[1] - at[1]];
  const v2 = [to[0] - at[0], to[1] - at[1]];
  const l1 = Math.hypot(v1[0], v1[1]), l2 = Math.hypot(v2[0], v2[1]);
  if (!l1 || !l2) return null;
  return (Math.acos(clamp((v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2), -1, 1)) * 180) / Math.PI;
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function numberLine(config, values) {
  const min = num(config.min, -10), max = num(config.max, 10), step = num(config.step, 0);
  const parts = [], rows = [];
  list(config.points).forEach((p, i) => {
    const v = evalExpr(p?.expr, values);
    if (!ok(v)) return;
    const name = p.label || p.expr || `点 ${i + 1}`;
    parts.push(`${name} 在 ${fmt(v)}`);
    rows.push([name, `位置 ${fmt(v)}`, '标记点']);
  });
  list(config.arcs).forEach((a, i) => {
    const v1 = evalExpr(a?.from, values), v2 = evalExpr(a?.to, values);
    if (!ok(v1) || !ok(v2)) return;
    const name = a.label || `弧线 ${i + 1}`;
    parts.push(`${name}：从 ${fmt(v1)} 到 ${fmt(v2)}`);
    rows.push([name, `${fmt(v1)} → ${fmt(v2)}`, '上方弧线']);
  });
  list(config.segments).forEach((s, i) => {
    const v1 = evalExpr(s?.from, values), v2 = evalExpr(s?.to, values);
    if (!ok(v1) || !ok(v2)) return;
    const name = s.label || `线段 ${i + 1}`;
    parts.push(`${name}：从 ${fmt(v1)} 到 ${fmt(v2)}`);
    rows.push([name, `${fmt(v1)} → ${fmt(v2)}`, '下方线段']);
  });
  if (config.highlight && typeof config.highlight === 'object') {
    const h = config.highlight;
    const v1 = evalExpr(h.from, values), v2 = evalExpr(h.to, values);
    if (ok(v1) && ok(v2)) {
      parts.push(`高亮区间 ${fmt(Math.min(v1, v2))} 到 ${fmt(Math.max(v1, v2))}${h.label ? `（${h.label}）` : ''}`);
      rows.push([h.label || '高亮区间', `${fmt(Math.min(v1, v2))} → ${fmt(Math.max(v1, v2))}`, '高亮']);
    }
  }
  let summary = `数轴，范围 ${fmt(min)} 到 ${fmt(max)}${step > 0 ? `，每 ${fmt(step)} 一格` : ''}。`;
  if (parts.length) summary += ` ${clean(parts)}。`;
  return { summary, table: table(['对象', '数据', '类型'], rows) };
}

function coordinatePlane(config, values) {
  const xr = Array.isArray(config.xRange) && config.xRange.length === 2 ? config.xRange.map(Number) : [-5, 5];
  const yr = Array.isArray(config.yRange) && config.yRange.length === 2 ? config.yRange.map(Number) : [-5, 5];
  const [x0, x1] = xr, [y0, y1] = yr;
  const parts = [], rows = [];
  list(config.points).forEach((p, i) => {
    const x = evalExpr(p?.x, values), y = evalExpr(p?.y, values);
    if (!ok(x) || !ok(y)) return;
    const name = p.label || `点 ${i + 1}`;
    parts.push(`${name} 在 (${fmt(x)}, ${fmt(y)})`);
    rows.push([name, `(${fmt(x)}, ${fmt(y)})`, '点']);
  });
  list(config.curves).forEach((c, i) => {
    const dom = Array.isArray(c?.domain) && c.domain.length === 2 ? c.domain.map(Number) : [x0, x1];
    const name = c.label || c.expr || `曲线 ${i + 1}`;
    parts.push(`曲线 ${name}${c.label && c.expr ? `（${c.expr}）` : ''}，x 从 ${fmt(dom[0])} 到 ${fmt(dom[1])}`);
    rows.push([name, c.expr || '', '曲线']);
  });
  list(config.segments).forEach((s, i) => {
    const a = pointOf(s?.from, values), b = pointOf(s?.to, values);
    if (!a || !b) return;
    const name = s.label || `线段 ${i + 1}`;
    parts.push(`${name}：从 (${fmt(a[0])}, ${fmt(a[1])}) 到 (${fmt(b[0])}, ${fmt(b[1])})`);
    rows.push([name, `(${fmt(a[0])}, ${fmt(a[1])}) → (${fmt(b[0])}, ${fmt(b[1])})`, '线段']);
  });
  list(config.polygons).forEach((p, i) => {
    const pts = list(p?.points).map((q) => pointOf(q, values)).filter(Boolean);
    if (pts.length < 3) return;
    const name = p.label || `多边形 ${i + 1}`;
    parts.push(`${name}：顶点 ${pts.map((q) => `(${fmt(q[0])}, ${fmt(q[1])})`).join('、')}，面积 ${fmt(polyArea(pts))}`);
    rows.push([name, `面积 ${fmt(polyArea(pts))}`, '多边形']);
  });
  let summary = `平面直角坐标系，x 从 ${fmt(x0)} 到 ${fmt(x1)}，y 从 ${fmt(y0)} 到 ${fmt(y1)}。`;
  if (parts.length) summary += ` ${clean(parts)}。`;
  return { summary, table: table(['对象', '数据', '类型'], rows) };
}

function barModel(config, values) {
  const fallbackUnit = config.unit || '';
  const bars = list(config.bars).map((b, i) => {
    const v = evalExpr(b?.expr ?? b?.value, values);
    const m = b?.max !== undefined ? evalExpr(b.max, values) : NaN;
    return ok(v) ? { label: b.label || `第 ${i + 1} 项`, v, m, unit: typeof b.unit === 'string' ? b.unit : fallbackUnit } : null;
  }).filter(Boolean);
  const parts = bars.map((b) => `${b.label}：${fmt(b.v)}${b.unit}${ok(b.m) ? `（满量程 ${fmt(b.m)}${b.unit}）` : ''}`);
  const summary = bars.length ? `条形图，共 ${bars.length} 项。${clean(parts)}。` : '条形图：暂无可显示的数据。';
  return {
    summary,
    table: table(['项目', '数值', '满量程'], bars.map((b) => [b.label, `${fmt(b.v)}${b.unit}`, ok(b.m) ? `${fmt(b.m)}${b.unit}` : '—'])),
  };
}

function cycleFlow(config) {
  const steps = list(config.steps);
  const parts = steps.map((s, i) => `${i + 1}. ${s?.title || ''}${s?.detail ? `：${s.detail}` : ''}`);
  return { summary: steps.length ? `过程图，共 ${steps.length} 步：${clean(parts)}。` : '过程图：暂无步骤。', table: null };
}

function comparison(config) {
  const cols = list(config.columns);
  const parts = cols.map((c) => `${c?.title || '一栏'}：${list(c?.items).join('、')}${c?.subtitle ? `（${c.subtitle}）` : ''}`);
  const footer = config.footer ? ` 总结：${config.footer}` : '';
  return { summary: cols.length ? `对比图，共 ${cols.length} 栏。${clean(parts)}。${footer}` : '对比图：暂无内容。', table: null };
}

function textSteps(config) {
  const steps = list(config.steps);
  const parts = steps.map((s, i) => `${i + 1}. ${s?.title || ''}`);
  return {
    summary: `文字讲解，共 ${steps.length} 步：${clean(parts)}。${config.intro ? ` 引入：${config.intro}` : ''}${config.takeaway ? ` 一句话记住：${config.takeaway}` : ''}`,
    table: null,
  };
}

function geometry(config, values) {
  const pts = {};
  for (const p of list(config.points)) {
    if (!p || !p.id) continue;
    const x = evalExpr(p.x, values), y = evalExpr(p.y, values);
    if (ok(x) && ok(y)) pts[p.id] = { x, y, label: p.label || p.id };
  }
  const parts = [], rows = [];
  Object.entries(pts).forEach(([id, p]) => {
    rows.push([`点 ${p.label}`, `(${fmt(p.x)}, ${fmt(p.y)})`, '点']);
  });
  if (Object.keys(pts).length) parts.push(`点：${Object.values(pts).map((p) => `${p.label}(${fmt(p.x)}, ${fmt(p.y)})`).join('、')}`);
  list(config.polygons).forEach((pg, i) => {
    const ids = list(pg?.points);
    const coords = ids.map((id) => pts[id]).filter(Boolean);
    if (coords.length < 3) return;
    const arr = coords.map((p) => [p.x, p.y]);
    const sides = coords.map((p, k) => `${ids[k]}${ids[(k + 1) % coords.length]}=${fmt(dist([p.x, p.y], [coords[(k + 1) % coords.length].x, coords[(k + 1) % coords.length].y]))}`);
    const name = pg.label || `多边形 ${ids.join('')}`;
    parts.push(`${name}：面积 ${fmt(polyArea(arr))}${pg.showSides !== false ? `，边长 ${sides.join('、')}` : ''}`);
    rows.push([name, `面积 ${fmt(polyArea(arr))}${pg.showSides !== false ? `；边长 ${sides.join('、')}` : ''}`, '多边形']);
  });
  list(config.circles).forEach((c, i) => {
    const ctr = pts[c?.center];
    const r = evalExpr(c?.r, values);
    if (!ctr || !ok(r) || r <= 0) return;
    const name = c.label || `圆 ${c.center}`;
    parts.push(`${name}：圆心 ${ctr.label}(${fmt(ctr.x)}, ${fmt(ctr.y)})，半径 ${fmt(r)}${c.showArea ? `，面积 ${fmt(Math.PI * r * r)}` : ''}`);
    rows.push([name, `圆心 (${fmt(ctr.x)}, ${fmt(ctr.y)})，半径 ${fmt(r)}${c.showArea ? `，面积 ${fmt(Math.PI * r * r)}` : ''}`, '圆']);
  });
  list(config.segments).forEach((sg, i) => {
    const a = pts[sg?.from], b = pts[sg?.to];
    if (!a || !b) return;
    const name = sg.label || `线段 ${sg.from}${sg.to}`;
    const len = dist([a.x, a.y], [b.x, b.y]);
    parts.push(`${name}：${a.label} 到 ${b.label}，长度 ${fmt(len)}`);
    rows.push([name, `${a.label}(${fmt(a.x)}, ${fmt(a.y)}) → ${b.label}(${fmt(b.x)}, ${fmt(b.y)})，长度 ${fmt(len)}`, '线段']);
  });
  list(config.angles).forEach((a, i) => {
    const at = pts[a?.at], from = pts[a?.from], to = pts[a?.to];
    if (!at || !from || !to) return;
    const deg = angleDeg([at.x, at.y], [from.x, from.y], [to.x, to.y]);
    if (!ok(deg)) return;
    const name = a.label || `角 ${a.from}${a.at}${a.to}`;
    parts.push(`${name}：${fmt(deg, 1)}°`);
    rows.push([name, `${fmt(deg, 1)}°`, '角']);
  });
  const summary = parts.length ? `平面几何图。${clean(parts)}。` : '平面几何图：暂无可显示的数据。';
  return { summary, table: table(['对象', '数据', '类型'], rows) };
}

function fraction(config, values) {
  const parts = [], rows = [];
  list(config.rows).forEach((r) => {
    const n = evalExpr(r?.num, values), d = evalExpr(r?.den, values);
    if (!ok(n) || !ok(d) || d < 1) return;
    const den = Math.round(d);
    const name = r.label || `${fmt(n)}/${den}`;
    parts.push(`${name}：把整体平均分成 ${den} 份，涂色 ${fmt(n)} 份${den > 24 ? '（图中最多画 24 份）' : ''}`);
    rows.push([name, fmt(n), den, fmt(n / den, 3)]);
  });
  return {
    summary: parts.length ? `分数条，共 ${parts.length} 行。${clean(parts)}。${config.unit ? ` 每一整条表示：${config.unit}。` : ''}` : '分数条：暂无数据。',
    table: table(['分数', '分子', '分母', '小数值'], rows),
  };
}

function timeline(config) {
  const events = list(config.events);
  const parts = events.map((e) => `${e?.time || ''} ${e?.title || ''}${e?.detail ? `（${e.detail}）` : ''}`.trim());
  return { summary: events.length ? `时间轴，共 ${events.length} 个事件：${clean(parts)}。` : '时间轴：暂无事件。', table: null };
}

function circuit(config, values) {
  const type = config.type === 'parallel' ? '并联' : '串联';
  const U = evalExpr(config.battery, values);
  const resistors = list(config.resistors).map((r, i) => ({ label: r?.label || `R${i + 1}`, v: evalExpr(r?.value, values) }));
  const parts = resistors.map((r) => `${r.label} = ${fmt(r.v)}Ω`);
  const summary = `${type}电路。电源电压 ${ok(U) ? `U = ${fmt(U)}V` : '未知'}${parts.length ? `；电阻 ${parts.join('、')}` : ''}。`;
  return {
    summary,
    table: table(['元件', '数值'], [
      ['电源', ok(U) ? `U = ${fmt(U)}V` : '—'],
      ...resistors.map((r) => [r.label, ok(r.v) ? `${fmt(r.v)}Ω` : '—']),
    ]),
  };
}

function lever(config, values) {
  const f = evalExpr(config.fulcrum, values);
  const beam = Number.isFinite(Number(config.beam)) && Number(config.beam) > 0 ? Number(config.beam) : 10;
  const side = (arr) => list(arr).map((x) => ({ ...x, wv: evalExpr(x?.weight, values), d: evalExpr(x?.distance, values) })).filter((x) => ok(x.wv) && ok(x.d));
  const left = side(config.left), right = side(config.right);
  const torqueL = left.reduce((s, x) => s + x.wv * x.d, 0);
  const torqueR = right.reduce((s, x) => s + x.wv * x.d, 0);
  const state = Math.abs(torqueL - torqueR) < 1e-6 ? '平衡' : torqueL > torqueR ? '左侧下沉' : '右侧下沉';
  const rows = [];
  const parts = [];
  const addSide = (name, arr, sideName) => {
    arr.forEach((x, i) => {
      const label = x.label || `${sideName}${i + 1}`;
      parts.push(`${sideName} ${label}：力 ${fmt(x.wv)}，力臂 ${fmt(x.d)}`);
      rows.push([sideName, label, fmt(x.wv), fmt(x.d), fmt(x.wv * x.d)]);
    });
  };
  addSide('left', left, '左'); addSide('right', right, '右');
  const summary = ok(f)
    ? `杠杆，总长 ${fmt(beam)}，支点在 ${fmt(f)}。${parts.length ? ` ${clean(parts)}。` : ''} 左侧力矩 ${fmt(torqueL)}，右侧力矩 ${fmt(torqueR)}，${state}。`
    : '杠杆：支点数据不完整。';
  return {
    summary,
    table: table(['位置', '标记', '力', '力臂', '力矩'], rows),
  };
}

function chart(config, values) {
  const typeName = config.type === 'pie' ? '扇形' : config.type === 'line' ? '折线' : '条形';
  const labels = list(config.labels).map(String);
  const vals = list(config.values).map((v) => evalExpr(v, values));
  const data = [];
  for (let i = 0; i < Math.min(labels.length, vals.length); i++) if (ok(vals[i])) data.push({ label: labels[i], v: vals[i] });
  if (!data.length) return { summary: '统计图：暂无可显示的数据。', table: null };
  const unit = config.unit || '';
  const total = data.reduce((s, d) => s + Math.max(0, d.v), 0);
  const parts = data.map((d) => `${d.label} ${fmt(d.v)}${unit}${config.type === 'pie' && total > 0 ? `（${Math.round((Math.max(0, d.v) / total) * 1000) / 10}%）` : ''}`);
  return {
    summary: `${typeName}统计图，共 ${data.length} 项${unit ? `，单位：${unit}` : ''}。${clean(parts)}。`,
    table: table(
      config.type === 'pie' ? ['类别', '数值', '占比'] : ['类别', '数值'],
      data.map((d) => (config.type === 'pie'
        ? [d.label, `${fmt(d.v)}${unit}`, `${Math.round((Math.max(0, d.v) / (total || 1)) * 1000) / 10}%`]
        : [d.label, `${fmt(d.v)}${unit}`])),
    ),
  };
}

function particles(config, values) {
  const rows = [], parts = [];
  list(config.rows).forEach((r, i) => {
    const mols = list(r?.molecules).map((m) => {
      const atoms = list(m?.atoms).map((a) => {
        const c = evalExpr(a?.count ?? 1, values);
        return ok(c) ? { el: String(a?.el || '?'), count: Math.max(0, Math.round(c)) } : null;
      }).filter(Boolean);
      const coeffRaw = Math.round(evalExpr(m?.coefficient ?? 1, values));
      const coeff = ok(coeffRaw) ? Math.max(1, coeffRaw) : 1;
      const per = atoms.map((a) => `${a.count} 个 ${a.el} 原子`).join('，') || '无原子';
      const total = atoms.map((a) => `${a.count * coeff} 个 ${a.el} 原子`).join('，');
      const cut = coeff > 6 ? '（图中最多画 6 个分子）' : '';
      parts.push(`${r?.label || `第 ${i + 1} 行`}的 ${coeff} 个 ${m?.name || '分子'}，每个含 ${per}${coeff > 1 ? `，共 ${total}` : ''}${cut}`);
      rows.push([r?.label || `第 ${i + 1} 行`, `${m?.name || '分子'} ×${coeff}`, `每个含 ${per}${coeff > 1 ? `；共 ${total}` : ''}${cut}`]);
      return m;
    });
    return mols;
  });
  return {
    summary: rows.length ? `微观粒子示意图。${clean(parts)}。` : '微观粒子示意图：暂无数据。',
    table: table(['行', '分子', '原子构成'], rows),
  };
}

function forces(config, values) {
  const obj = config.object?.label || '物体';
  const parts = [], rows = [];
  list(config.forces).forEach((f, i) => {
    const v = evalExpr(f?.value, values);
    if (!ok(v)) return;
    const ang = Number(f?.angle) || 0;
    const name = f.label || `力 ${i + 1}`;
    parts.push(`${name} ${fmt(v)}（方向 ${ang}°）`);
    rows.push([name, fmt(v), `${ang}°`]);
  });
  return {
    summary: `受力分析：${obj}${parts.length ? `，受 ${parts.length} 个力：${clean(parts)}` : '，暂无力'}。`,
    table: table(['力', '大小', '方向角'], rows),
  };
}

function placeValue(config, values) {
  const places = list(config.places).map(String);
  const digits = list(config.digits).map((d) => evalExpr(d, values));
  const n = Math.min(places.length, digits.length);
  const rows = [], parts = [], terms = [];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.round(digits[i]);
    if (!ok(d)) continue;
    const unit = Math.pow(10, n - 1 - i);
    sum += d * unit;
    terms.push(`${d} × ${unit}`);
    rows.push([places[i], String(d), `${fmt(d * unit)}（${d} × ${unit}）`]);
    parts.push(`${places[i]}是 ${d}`);
  }
  return {
    summary: rows.length ? `数位表，共 ${rows.length} 位：${clean(parts)}。展开式：${terms.join(' + ')} = ${fmt(sum)}。` : '数位表：暂无数据。',
    table: table(['数位', '数字', '表示的值'], rows),
  };
}

function vertical(config, values) {
  const op = ['+', '-', '×'].includes(config.op) ? config.op : '+';
  const a = Math.round(evalExpr(config.a, values)), b = Math.round(evalExpr(config.b, values));
  if (!ok(a) || !ok(b)) return { summary: '竖式：数据不完整。', table: null };
  const res = op === '+' ? a + b : op === '-' ? a - b : a * b;
  const rows = [['算式', `${a} ${op} ${b} = ${res}`]];
  let extra = '';
  if (a >= 0 && b >= 0 && String(a).length <= 8 && String(b).length <= 8) {
    if (op === '×') {
      const parts = [...String(b)].reverse().map(Number).filter((d) => d !== 0).map((d) => `${a} × ${d} = ${a * d}`);
      if (parts.length) extra = ` 部分积：${parts.join('；')}（后一个部分积向左移一位）。`;
      parts.forEach((p) => rows.push(['部分积', p]));
    } else if (op === '-') {
      extra = a < b ? ' 被减数小于减数，结果是负数。' : '';
    }
  }
  return {
    summary: `竖式计算：${a} ${op} ${b} = ${res}。${extra}`,
    table: table(['项目', '内容'], rows),
  };
}

export function describeVisual(tool, config = {}, values = {}) {
  const cfg = config && typeof config === 'object' ? config : {};
  switch (tool) {
    case 'number_line': return numberLine(cfg, values);
    case 'coordinate_plane': return coordinatePlane(cfg, values);
    case 'bar_model': return barModel(cfg, values);
    case 'cycle_flow': return cycleFlow(cfg, values);
    case 'comparison': return comparison(cfg, values);
    case 'text_steps': return textSteps(cfg, values);
    case 'geometry': return geometry(cfg, values);
    case 'fraction': return fraction(cfg, values);
    case 'timeline': return timeline(cfg, values);
    case 'circuit': return circuit(cfg, values);
    case 'lever': return lever(cfg, values);
    case 'chart': return chart(cfg, values);
    case 'particles': return particles(cfg, values);
    case 'forces': return forces(cfg, values);
    case 'place_value': return placeValue(cfg, values);
    case 'vertical': return vertical(cfg, values);
    default: return { summary: '互动图。', table: null };
  }
}
