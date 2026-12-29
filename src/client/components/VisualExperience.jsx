import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { evalExpr, fmtNum } from '../lib/expr.js';

const COLORS = { primary: 'var(--primary)', accent: 'var(--accent)', blue: 'var(--info)', green: 'var(--ok)', amber: 'var(--warn)', red: 'var(--bad)', violet: 'var(--violet)', ink: 'var(--ink)', muted: 'var(--muted)' };
const colorOf = (c, fallback = 'primary') => COLORS[c] || (typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : COLORS[fallback]);
const INK = 'var(--ink)', MUTED = 'var(--muted)', PAPER = 'var(--surface)', GRID = 'var(--line)', AXIS = 'var(--ink-2)';

function niceTicks(min, max, count = 6) {
  const span = max - min; if (!(span > 0)) return [min];
  const raw = span / Math.max(2, count);
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / pow;
  const step = (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * pow;
  const out = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-6; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}
function num(v, fallback) { const n = Number(v); return Number.isFinite(n) ? n : fallback; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* The stage width in CSS pixels: SVG tools draw in px units so text stays readable on a phone. */
function useStageWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(720);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => { const cw = Math.round(el.clientWidth); if (cw > 0) setW(cw); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/* ---------------- number_line ---------------- */
function NumberLine({ config, values, w }) {
  const min = num(config.min, -10), max = num(config.max, 10);
  const W = Math.max(280, w), H = 232, axisY = 120, pad = 26;
  const x = (v) => pad + ((v - min) / (max - min)) * (W - pad * 2);
  const stepCfg = num(config.step, 0);
  const tickCount = clamp(Math.floor(W / 62), 4, 10);
  let ticks = stepCfg > 0 ? (() => { const a = []; for (let v = min; v <= max + 1e-9; v += stepCfg) a.push(Math.round(v * 1e6) / 1e6); return a; })() : niceTicks(min, max, tickCount);
  const maxLabels = Math.max(4, Math.floor(W / 28));
  if (ticks.length > maxLabels) { const k = Math.ceil(ticks.length / maxLabels); ticks = ticks.filter((_, i) => i % k === 0); }
  const points = (config.points || []).map((p, i) => {
    const raw = evalExpr(p.expr, values);
    return { ...p, raw, x: x(raw), color: colorOf(p.color, i === 0 ? 'primary' : 'accent'), labelText: p.label ? `${p.label} = ${fmtNum(raw, 2)}` : fmtNum(raw, 2), dy: i % 2 === 0 ? 0 : 22 };
  }).filter((p) => Number.isFinite(p.raw) && p.raw >= min - 1e-9 && p.raw <= max + 1e-9);
  const arcs = (config.arcs || []).map((a, i) => {
    const v1 = evalExpr(a.from, values), v2 = evalExpr(a.to, values);
    if (!Number.isFinite(v1) || !Number.isFinite(v2)) return null;
    const x1 = x(Math.min(v1, v2)), x2 = x(Math.max(v1, v2));
    const h = num(a.height, 40 + i * 16);
    return { ...a, x1, x2, mid: (x1 + x2) / 2, topY: axisY - h * 1.6, color: colorOf(a.color, i === 0 ? 'primary' : 'accent') };
  }).filter(Boolean);
  const segments = (config.segments || []).map((s, i) => {
    const v1 = evalExpr(s.from, values), v2 = evalExpr(s.to, values);
    if (!Number.isFinite(v1) || !Number.isFinite(v2)) return null;
    const y = axisY + 74 + i * 24;
    return { ...s, x1: x(Math.min(v1, v2)), x2: x(Math.max(v1, v2)), y, color: colorOf(s.color, 'ink') };
  }).filter(Boolean);
  return (
    <svg className="vf-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={config.aria || '数轴互动图'}>
      <line x1={pad - 12} y1={axisY} x2={W - pad + 12} y2={axisY} stroke={INK} strokeWidth="2" strokeLinecap="round" />
      <polygon points={`${W - pad + 12},${axisY} ${W - pad + 2},${axisY - 5} ${W - pad + 2},${axisY + 5}`} fill={INK} />
      {ticks.map((v, i) => (
        <g key={i}>
          <line x1={x(v)} y1={axisY - 6} x2={x(v)} y2={axisY + 6} stroke={MUTED} strokeWidth="1.4" />
          <text x={x(v)} y={axisY + 24} textAnchor="middle" className="vf-tick">{v}</text>
        </g>
      ))}
      {arcs.map((a, i) => (
        <g key={i}>
          <path d={`M ${a.x1} ${axisY} Q ${a.mid} ${a.topY} ${a.x2} ${axisY}`} fill="none" stroke={a.color} strokeWidth="2.6" strokeLinecap="round" />
          {a.label && <text x={a.mid} y={a.topY + 2} textAnchor="middle" className="vf-arc-label" fill={a.color}>{a.label}</text>}
        </g>
      ))}
      {segments.map((s, i) => (
        <g key={i}>
          <line x1={s.x1} y1={s.y} x2={s.x2} y2={s.y} stroke={s.color} strokeWidth="2.4" strokeLinecap="round" markerStart="url(#vf-dot)" markerEnd="url(#vf-dot)" />
          {s.label && <text x={(s.x1 + s.x2) / 2} y={s.y - 8} textAnchor="middle" className="vf-arc-label" fill={s.color}>{s.label}</text>}
        </g>
      ))}
      {points.map((p, i) => (
        <g key={i}>
          <circle cx={p.x} cy={axisY} r="8" fill={p.color} stroke={PAPER} strokeWidth="3" />
          <text x={p.x} y={axisY + 46 + p.dy} textAnchor="middle" className="vf-point-label" fill={p.color}>{p.labelText}</text>
        </g>
      ))}
    </svg>
  );
}

/* ---------------- coordinate_plane ---------------- */
function CoordinatePlane({ config, values, w }) {
  const [x0, x1] = Array.isArray(config.xRange) && config.xRange.length === 2 ? config.xRange.map(Number) : [-5, 5];
  const [y0, y1] = Array.isArray(config.yRange) && config.yRange.length === 2 ? config.yRange.map(Number) : [-5, 5];
  const W = Math.max(280, w), H = Math.round(clamp(W * 0.62, 250, 440));
  const L = 40, R = 14, T = 18, B = 34;
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const sx = (v) => L + ((v - x0) / (x1 - x0)) * (W - L - R);
  const sy = (v) => H - B - ((v - y0) / (y1 - y0)) * (H - T - B);
  const xt = niceTicks(x0, x1, W < 480 ? 5 : 7), yt = niceTicks(y0, y1, H < 320 ? 4 : 6);
  const evalPoint = (arr) => { if (!Array.isArray(arr) || arr.length < 2) return null; const px = evalExpr(arr[0], values), py = evalExpr(arr[1], values); return Number.isFinite(px) && Number.isFinite(py) ? [px, py] : null; };

  const polygons = (config.polygons || []).map((p, i) => {
    const pts = (p.points || []).map(evalPoint).filter(Boolean);
    if (pts.length < 3) return null;
    return { ...p, pts, fill: colorOf(p.fill, 'primary'), stroke: colorOf(p.stroke, 'ink') };
  }).filter(Boolean);

  const curves = (config.curves || []).map((c, i) => {
    const dom = Array.isArray(c.domain) && c.domain.length === 2 ? c.domain.map(Number) : [x0, x1];
    const N = 220; let d = '', pen = false;
    for (let k = 0; k <= N; k++) {
      const xv = dom[0] + ((dom[1] - dom[0]) * k) / N;
      const yv = evalExpr(c.expr, { ...values, x: xv });
      if (!Number.isFinite(yv) || yv < y0 - 1e3 || yv > y1 + 1e3) { pen = false; continue; }
      const px = sx(xv), py = sy(yv);
      d += `${pen ? 'L' : 'M'} ${px.toFixed(1)} ${py.toFixed(1)} `;
      pen = true;
    }
    return { ...c, d, color: colorOf(c.color, ['blue', 'accent', 'green', 'violet'][i % 4]) };
  }).filter((c) => c.d);

  const segments = (config.segments || []).map((s, i) => {
    const a = evalPoint(s.from), b = evalPoint(s.to);
    if (!a || !b) return null;
    return { ...s, ax: sx(a[0]), ay: sy(a[1]), bx: sx(b[0]), by: sy(b[1]), mx: (sx(a[0]) + sx(b[0])) / 2, my: (sy(a[1]) + sy(b[1])) / 2, color: colorOf(s.color, ['ink', 'primary', 'accent', 'violet'][i % 4]) };
  }).filter(Boolean);

  const points = (config.points || []).map((p, i) => {
    const px = evalExpr(p.x, values), py = evalExpr(p.y, values);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
    return { ...p, cx: sx(px), cy: sy(py), color: colorOf(p.color, 'primary'), dx: num(p.dx, 9), dy: num(p.dy, -10), labelText: p.label || `(${fmtNum(px, 2)}, ${fmtNum(py, 2)})` };
  }).filter(Boolean);

  return (
    <svg className="vf-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={config.aria || '坐标系互动图'}>
      <defs><clipPath id={`vfclip-${uid}`}><rect x={L} y={T} width={W - L - R} height={H - T - B} /></clipPath></defs>
      <rect x={L} y={T} width={W - L - R} height={H - T - B} rx="12" fill={PAPER} stroke={GRID} />
      {xt.map((v, i) => <line key={`gx${i}`} x1={sx(v)} y1={T} x2={sx(v)} y2={H - B} stroke={GRID} strokeWidth="1" />)}
      {yt.map((v, i) => <line key={`gy${i}`} x1={L} y1={sy(v)} x2={W - R} y2={sy(v)} stroke={GRID} strokeWidth="1" />)}
      {x0 <= 0 && x1 >= 0 && <line x1={sx(0)} y1={T} x2={sx(0)} y2={H - B} stroke={AXIS} strokeWidth="1.8" />}
      {y0 <= 0 && y1 >= 0 && <line x1={L} y1={sy(0)} x2={W - R} y2={sy(0)} stroke={AXIS} strokeWidth="1.8" />}
      {xt.map((v, i) => <text key={`tx${i}`} x={sx(v)} y={H - B + 20} textAnchor="middle" className="vf-tick">{v}</text>)}
      {yt.map((v, i) => v !== 0 ? <text key={`ty${i}`} x={L - 8} y={sy(v) + 4} textAnchor="end" className="vf-tick">{v}</text> : null)}
      <g clipPath={`url(#vfclip-${uid})`}>
        {polygons.map((p, i) => (
          <g key={`poly${i}`}>
            <polygon points={p.pts.map(([a, b]) => `${sx(a)},${sy(b)}`).join(' ')} fill={p.fill} fillOpacity=".16" stroke={p.stroke} strokeWidth="2" />
            {p.label && <text x={p.labelAt ? sx(evalExpr(p.labelAt[0], values)) : p.pts.reduce((s, q) => s + sx(q[0]), 0) / p.pts.length} y={p.labelAt ? sy(evalExpr(p.labelAt[1], values)) : p.pts.reduce((s, q) => s + sy(q[1]), 0) / p.pts.length} textAnchor="middle" className="vf-arc-label" fill={p.stroke}>{p.label}</text>}
          </g>
        ))}
        {curves.map((c, i) => <path key={`c${i}`} d={c.d} fill="none" stroke={c.color} strokeWidth={num(c.width, 3)} strokeDasharray={c.dash ? '7 6' : undefined} strokeLinecap="round" strokeLinejoin="round" />)}
        {segments.map((s, i) => (
          <g key={`s${i}`}>
            <line x1={s.ax} y1={s.ay} x2={s.bx} y2={s.by} stroke={s.color} strokeWidth={num(s.width, 2.6)} strokeDasharray={s.dash ? '7 6' : undefined} strokeLinecap="round" />
            {s.label && (() => { const vertical = Math.abs(s.bx - s.ax) < 1; return <text x={vertical ? s.ax + 6 : s.mx + num(s.dx, 0)} y={vertical ? Math.min(s.ay, s.by) + 16 : s.my + num(s.dy, -8)} textAnchor={vertical ? 'start' : 'middle'} className="vf-label" stroke={PAPER} strokeWidth="4" paintOrder="stroke" fill={s.color}>{s.label}</text>; })()}
          </g>
        ))}
        {curves.map((c, i) => c.label ? <text key={`cl${i}`} x={W - R - 10} y={T + 20 + i * 18} textAnchor="end" className="vf-label" stroke={PAPER} strokeWidth="4" paintOrder="stroke" fill={c.color}>{c.label}</text> : null)}
        {points.map((p, i) => (
          <g key={`p${i}`}>
            <circle cx={p.cx} cy={p.cy} r={num(p.radius, 6)} fill={p.color} stroke={PAPER} strokeWidth="2.5" />
            <text x={p.cx + p.dx} y={p.cy + p.dy} textAnchor="start" className="vf-label" stroke={PAPER} strokeWidth="4" paintOrder="stroke" fill={p.color}>{p.labelText}</text>
          </g>
        ))}
      </g>
      <text x={W - R - 6} y={H - B - 6} textAnchor="end" className="vf-axis-name">x</text>
      <text x={L + 8} y={T + 14} className="vf-axis-name">y</text>
    </svg>
  );
}

/* ---------------- bar_model ---------------- */
function BarModel({ config, values }) {
  const bars = (config.bars || []).map((b, i) => {
    const v = evalExpr(b.expr ?? b.value, values);
    const m = b.max !== undefined ? evalExpr(b.max, values) : NaN;
    return { ...b, v, m, color: colorOf(b.color, ['primary', 'accent', 'blue', 'green', 'amber'][i % 5]) };
  }).filter((b) => Number.isFinite(b.v));
  const maxVal = Math.max(1e-9, ...bars.map((b) => Number.isFinite(b.m) && b.m > 0 ? b.m : b.v));
  return (
    <div className="vf-bars" role="img" aria-label={config.aria || '数量条形图'}>
      {bars.map((b, i) => {
        const pct = Math.max(0, Math.min(100, (b.v / maxVal) * 100));
        return (
          <div className="vf-bar-row" key={i}>
            <div className="vf-bar-label">{b.label}</div>
            <div className="vf-bar-track"><div className="vf-bar-fill" style={{ width: `${pct}%`, background: b.color }} /></div>
            <div className="vf-bar-value" style={{ color: b.color }}>{fmtNum(b.v, num(b.digits, 2))}{b.unit || ''}</div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- cycle_flow / comparison / text_steps ---------------- */
function CycleFlow({ config }) {
  const steps = config.steps || [];
  const cols = Math.min(steps.length, 4);
  return (
    <div className="vf-flow" style={{ '--cols': cols }} role="list" aria-label={config.aria || '过程图'}>
      {steps.map((s, i) => {
        const arrow = i < steps.length - 1 && (i + 1) % cols !== 0;
        return (
          <div className={`vf-flow-step ${arrow ? 'has-arrow' : ''}`} role="listitem" key={i}>
            <div className="vf-flow-num">{i + 1}</div>
            <div className="vf-flow-title">{s.title}</div>
            {s.detail && <div className="vf-flow-detail">{s.detail}</div>}
          </div>
        );
      })}
    </div>
  );
}
function Comparison({ config }) {
  const cols = config.columns || [];
  return (
    <div className="vf-compare" role="img" aria-label={config.aria || '对比图'}>
      {cols.map((c, i) => (
        <div key={i} className={`vf-compare-col tone-${c.tone || (i === 0 ? 'primary' : 'accent')}`}>
          <div className="vf-compare-title">{c.title}</div>
          {c.subtitle && <div className="vf-compare-sub">{c.subtitle}</div>}
          <ul>{(c.items || []).map((it, j) => <li key={j}>{it}</li>)}</ul>
        </div>
      ))}
      {config.footer && <div className="vf-compare-foot">{config.footer}</div>}
    </div>
  );
}
function TextSteps({ config }) {
  return (
    <div className="vf-text">
      {config.intro && <p className="vf-text-intro">{config.intro}</p>}
      <ol className="vf-text-steps">
        {(config.steps || []).map((s, i) => (
          <li key={i}>
            <div className="vf-text-step-title">{s.title}</div>
            {s.body && <div className="vf-text-step-body">{s.body}</div>}
            {s.formula && <div className="vf-formula">{s.formula}</div>}
          </li>
        ))}
      </ol>
      {config.example && <div className="vf-example"><b>例子</b>{config.example}</div>}
      {config.takeaway && <div className="vf-takeaway">{config.takeaway}</div>}
    </div>
  );
}

/* ---------------- geometry ---------------- */
function angleArc(cx, cy, ax, ay, bx, by, r) {
  const a1 = Math.atan2(ay - cy, ax - cx), a2 = Math.atan2(by - cy, bx - cx);
  let d = a2 - a1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  if (Math.abs(d) < 1e-4) return null;
  const x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
  const x2 = cx + r * Math.cos(a2), y2 = cy + r * Math.sin(a2);
  const mid = a1 + d / 2;
  return {
    d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${Math.abs(d) > Math.PI ? 1 : 0} ${d > 0 ? 1 : 0} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
    lx: cx + (r + 18) * Math.cos(mid), ly: cy + (r + 18) * Math.sin(mid),
    deg: (Math.abs(d) * 180) / Math.PI,
  };
}

function Geometry({ config, values, w }) {
  const pts = {};
  for (const p of config.points || []) {
    if (!p || !p.id) continue;
    const x = evalExpr(p.x, values), y = evalExpr(p.y, values);
    if (Number.isFinite(x) && Number.isFinite(y)) pts[p.id] = { x, y, label: p.label || p.id };
  }
  const circles = (config.circles || []).map((c) => {
    const ctr = pts[c.center]; const r = evalExpr(c.r, values);
    if (!ctr || !Number.isFinite(r) || r <= 0) return null;
    return { ...c, cx: ctr.x, cy: ctr.y, r };
  }).filter(Boolean);
  const polygons = (config.polygons || []).map((pg) => ({ ...pg, ids: pg.points || [], pts: (pg.points || []).map((id) => pts[id]).filter(Boolean) })).filter((pg) => pg.pts.length >= 3);
  const segments = (config.segments || []).map((sg) => ({ ...sg, a: pts[sg.from], b: pts[sg.to] })).filter((sg) => sg.a && sg.b);
  const angles = (config.angles || []).map((a) => ({ ...a, at: pts[a.at], from: pts[a.from], to: pts[a.to] })).filter((a) => a.at && a.from && a.to);
  const explicitAngleAt = new Set((config.angles || []).map((a) => a.at));

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const add = (x, y) => { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; };
  Object.values(pts).forEach((p) => add(p.x, p.y));
  circles.forEach((c) => { add(c.cx - c.r, c.cy - c.r); add(c.cx + c.r, c.cy + c.r); });
  if (!Number.isFinite(minX)) return <div className="vf-empty">图形数据不完整</div>;
  const span = Math.max(maxX - minX, maxY - minY, 1e-6);
  const pad = span * 0.2 + 0.3;
  minX -= pad; maxX += pad; minY -= pad; maxY += pad;
  const W = Math.max(280, w), H = Math.round(clamp(W * 0.6, 240, 440));
  const scale = Math.min((W - 20) / (maxX - minX), (H - 20) / (maxY - minY));
  const ox = (W - (maxX - minX) * scale) / 2, oy = (H - (maxY - minY) * scale) / 2;
  const sx = (x) => ox + (x - minX) * scale;
  const sy = (y) => H - oy - (y - minY) * scale;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const allPts = Object.values(pts);
  const gcx = allPts.reduce((s, p) => s + sx(p.x), 0) / Math.max(1, allPts.length);
  const gcy = allPts.reduce((s, p) => s + sy(p.y), 0) / Math.max(1, allPts.length);

  const seenEdges = new Set();
  const polyEls = polygons.map((pg) => {
    const scr = pg.pts.map((p) => [sx(p.x), sy(p.y)]);
    const cx = scr.reduce((s, q) => s + q[0], 0) / scr.length;
    const cy = scr.reduce((s, q) => s + q[1], 0) / scr.length;
    const fill = colorOf(pg.fill, 'primary'), stroke = colorOf(pg.stroke, 'ink');
    const sides = [];
    if (pg.showSides !== false) {
      for (let k = 0; k < pg.pts.length; k++) {
        const a = pg.pts[k], b = pg.pts[(k + 1) % pg.pts.length];
        const ekey = [pg.ids[k], pg.ids[(k + 1) % pg.pts.length]].sort().join('|');
        if (seenEdges.has(ekey)) continue;
        seenEdges.add(ekey);
        const mx = (sx(a.x) + sx(b.x)) / 2, my = (sy(a.y) + sy(b.y)) / 2;
        const dx = mx - cx, dy = my - cy; const dl = Math.hypot(dx, dy) || 1;
        sides.push({ key: k, x: mx + (dx / dl) * 16, y: my + (dy / dl) * 16 + 4, text: fmtNum(dist(a, b), 2) });
      }
    }
    const angs = [];
    if (pg.showAngles) {
      for (let k = 0; k < pg.pts.length; k++) {
        if (explicitAngleAt.has(pg.points[k])) continue;
        const v = pg.pts[k], a = pg.pts[(k + pg.pts.length - 1) % pg.pts.length], b = pg.pts[(k + 1) % pg.pts.length];
        const arc = angleArc(sx(v.x), sy(v.y), sx(a.x), sy(a.y), sx(b.x), sy(b.y), 22);
        if (arc) angs.push({ key: k, ...arc });
      }
    }
    let area = null;
    if (pg.showArea) {
      let s = 0;
      for (let k = 0; k < pg.pts.length; k++) { const a = pg.pts[k], b = pg.pts[(k + 1) % pg.pts.length]; s += a.x * b.y - b.x * a.y; }
      area = { x: cx, y: cy + 4, text: `面积 ${fmtNum(Math.abs(s) / 2, 2)}` };
    }
    return { pg, scr, fill, stroke, sides, angs, area };
  });

  return (
    <svg className="vf-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={config.aria || '几何图形'}>
      {polyEls.map((p, i) => (
        <g key={`pg${i}`}>
          <polygon points={p.scr.map((q) => q.join(',')).join(' ')} fill={p.fill} fillOpacity=".16" stroke={p.stroke} strokeWidth="2.2" strokeLinejoin="round" />
          {p.sides.map((s) => <text key={s.key} x={s.x} y={s.y} textAnchor="middle" className="vf-label" stroke={PAPER} strokeWidth="4" paintOrder="stroke" fill={p.stroke}>{s.text}</text>)}
          {p.angs.map((a) => (
            <g key={a.key}>
              <path d={a.d} fill="none" stroke={p.stroke} strokeWidth="2" />
              <text x={a.lx} y={a.ly} textAnchor="middle" className="vf-arc-label" stroke={PAPER} strokeWidth="4" paintOrder="stroke" fill={p.stroke}>{fmtNum(a.deg, 1)}°</text>
            </g>
          ))}
          {p.area && <text x={p.area.x} y={p.area.y} textAnchor="middle" className="vf-label" stroke={PAPER} strokeWidth="4" paintOrder="stroke" fill={p.stroke}>{p.area.text}</text>}
        </g>
      ))}
      {circles.map((c, i) => {
        const cx = sx(c.cx), cy = sy(c.cy), r = c.r * scale;
        const col = colorOf(c.stroke, 'primary');
        const ex = cx + r * Math.cos(-Math.PI / 4), ey = cy + r * Math.sin(-Math.PI / 4);
        return (
          <g key={`c${i}`}>
            <circle cx={cx} cy={cy} r={r} fill={colorOf(c.fill, 'primary')} fillOpacity=".12" stroke={col} strokeWidth="2.2" />
            <line x1={cx} y1={cy} x2={ex} y2={ey} stroke={col} strokeWidth="2" strokeDasharray="6 5" />
            <circle cx={cx} cy={cy} r="4" fill={col} />
            <text x={(cx + ex) / 2 + 10} y={(cy + ey) / 2 - 8} className="vf-label" stroke={PAPER} strokeWidth="4" paintOrder="stroke" fill={col}>{c.label ? `${c.label} = ${fmtNum(c.r, 2)}` : `r = ${fmtNum(c.r, 2)}`}</text>
            {c.showArea && <text x={cx} y={cy + 22} textAnchor="middle" className="vf-label" stroke={PAPER} strokeWidth="4" paintOrder="stroke" fill={col}>面积 {fmtNum(Math.PI * c.r * c.r, 2)}</text>}
          </g>
        );
      })}
      {segments.map((sg, i) => {
        const x1 = sx(sg.a.x), y1 = sy(sg.a.y), x2 = sx(sg.b.x), y2 = sy(sg.b.y);
        const col = colorOf(sg.color, 'accent');
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        const dx = x2 - x1, dy = y2 - y1; const dl = Math.hypot(dx, dy) || 1;
        let nx = -dy / dl, ny = dx / dl;
        if (nx * (mx - gcx) + ny * (my - gcy) < 0) { nx = -nx; ny = -ny; }
        return (
          <g key={`s${i}`}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={col} strokeWidth="2.2" strokeDasharray={sg.dash ? '7 6' : undefined} strokeLinecap="round" />
            {sg.label && <text x={mx + nx * 16} y={my + ny * 16 + 4} textAnchor="middle" className="vf-label" stroke={PAPER} strokeWidth="4" paintOrder="stroke" fill={col}>{sg.label}</text>}
          </g>
        );
      })}
      {angles.map((a, i) => {
        const arc = angleArc(sx(a.at.x), sy(a.at.y), sx(a.from.x), sy(a.from.y), sx(a.to.x), sy(a.to.y), 24);
        if (!arc) return null;
        const col = colorOf(a.color, 'accent');
        return (
          <g key={`a${i}`}>
            <path d={arc.d} fill="none" stroke={col} strokeWidth="2.2" />
            <text x={arc.lx} y={arc.ly} textAnchor="middle" className="vf-arc-label" stroke={PAPER} strokeWidth="4" paintOrder="stroke" fill={col}>{a.label || `${fmtNum(arc.deg, 1)}°`}</text>
          </g>
        );
      })}
      {Object.entries(pts).map(([id, p]) => {
        const px = sx(p.x), py = sy(p.y);
        const dx = px - gcx, dy = py - gcy; const dl = Math.hypot(dx, dy) || 1;
        return (
          <g key={`p${id}`}>
            <circle cx={px} cy={py} r="5" fill={INK} stroke={PAPER} strokeWidth="2" />
            <text x={px + (dx / dl) * 18} y={py + (dy / dl) * 18 + 5} textAnchor="middle" className="vf-point-label" stroke={PAPER} strokeWidth="4" paintOrder="stroke" fill={INK}>{p.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

/* ---------------- fraction ---------------- */
function Fraction({ config, values }) {
  const rows = (config.rows || []).map((r) => ({ ...r, num: evalExpr(r.num, values), den: evalExpr(r.den, values) }))
    .filter((r) => Number.isFinite(r.num) && Number.isFinite(r.den) && r.den >= 1);
  return (
    <div className="vf-fracs" role="img" aria-label={config.aria || '分数条'}>
      {rows.map((r, i) => {
        const den = Math.round(r.den);
        const whole = Math.floor(r.num / den);
        const rem = Math.round(r.num - whole * den);
        const bars = [];
        for (let w = 0; w < whole; w++) bars.push(den);
        if (rem > 0 || whole === 0) bars.push(rem);
        const col = colorOf(r.color, ['primary', 'accent', 'blue', 'green', 'amber'][i % 5]);
        return (
          <div className="vf-frac-row" key={i}>
            <div className="vf-frac-label">{r.label || `${fmtNum(r.num, 2)}/${den}`}</div>
            <div className="vf-frac-bars">
              {bars.map((filled, j) => (
                <div className="vf-frac-bar" key={j}>
                  {Array.from({ length: den }).map((_, k) => (
                    <span key={k} className={`vf-frac-cell ${k < filled ? 'on' : ''}`} style={k < filled ? { background: col } : undefined} />
                  ))}
                </div>
              ))}
            </div>
            <div className="vf-frac-val" style={{ color: col }}>{fmtNum(r.num, 2)}/{den}</div>
          </div>
        );
      })}
      {config.unit && <div className="vf-frac-unit">{config.unit}</div>}
    </div>
  );
}

/* ---------------- timeline ---------------- */
function Timeline({ config }) {
  const events = config.events || [];
  return (
    <div className="vf-timeline" role="list" aria-label={config.aria || '时间轴'}>
      {events.map((e, i) => (
        <div className="vf-tl-item" role="listitem" key={i}>
          <div className="vf-tl-time">{e.time}</div>
          <div className="vf-tl-rail"><span className="vf-tl-dot" /></div>
          <div className="vf-tl-card">
            <div className="vf-tl-title">{e.title}</div>
            {e.detail && <div className="vf-tl-detail">{e.detail}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------------- circuit ---------------- */
function Circuit({ config, values, w }) {
  const type = config.type === 'parallel' ? 'parallel' : 'series';
  const U = evalExpr(config.battery, values);
  const resistors = (config.resistors || []).map((r, i) => ({ ...r, v: evalExpr(r.value, values), color: colorOf(r.color, ['primary', 'accent', 'blue', 'green'][i % 4]) }));
  const W = Math.max(280, w), H = 280;
  const L = 56, R = W - 36, T = 66, B = H - 56;
  const wire = AXIS;
  const resBox = (x, y, r, i, bw) => (
    <g key={`r${i}`}>
      <rect x={x - bw / 2} y={y - 17} width={bw} height="34" rx="8" fill={PAPER} stroke={r.color} strokeWidth="2.4" />
      <text x={x} y={y + 5} textAnchor="middle" className="vf-label" fill={r.color}>{r.label || `R${i + 1}`}</text>
      {Number.isFinite(r.v) && <text x={x} y={y - 25} textAnchor="middle" className="vf-label" stroke={PAPER} strokeWidth="4" paintOrder="stroke" fill={r.color}>{fmtNum(r.v, 2)}Ω</text>}
    </g>
  );
  const midY = (T + B) / 2;
  const battery = (
    <g>
      <line x1={L - 16} y1={midY - 6} x2={L + 16} y2={midY - 6} stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <line x1={L - 8} y1={midY + 6} x2={L + 8} y2={midY + 6} stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <line x1={L} y1={T} x2={L} y2={midY - 6} stroke={wire} strokeWidth="2.4" />
      <line x1={L} y1={midY + 6} x2={L} y2={B} stroke={wire} strokeWidth="2.4" />
      <text x={L + 24} y={midY + 5} textAnchor="start" className="vf-label" fill={INK}>{Number.isFinite(U) ? `U = ${fmtNum(U, 2)}V` : 'U'}</text>
    </g>
  );
  if (type === 'series') {
    const n = Math.max(1, resistors.length);
    const span = R - L - 60;
    const bw = Math.min(80, Math.max(50, span / n - 12));
    return (
      <svg className="vf-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={config.aria || '串联电路'}>
        <polyline points={`${L},${T} ${R},${T} ${R},${B} ${L},${B}`} fill="none" stroke={wire} strokeWidth="2.4" strokeLinejoin="round" />
        {battery}
        {resistors.map((r, i) => resBox(L + 30 + span * ((i + 0.5) / n), T, r, i, bw))}
      </svg>
    );
  }
  const groups = [[], []];
  resistors.forEach((r, i) => groups[i % 2].push(r));
  const y1 = T + (B - T) * 0.26, y2 = T + (B - T) * 0.74;
  const x0 = L + 70;
  const bw = Math.min(80, Math.max(50, (R - x0) - 16));
  return (
    <svg className="vf-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={config.aria || '并联电路'}>
      <line x1={L} y1={T} x2={x0} y2={T} stroke={wire} strokeWidth="2.4" />
      <line x1={L} y1={B} x2={x0} y2={B} stroke={wire} strokeWidth="2.4" />
      <line x1={x0} y1={T} x2={x0} y2={B} stroke={wire} strokeWidth="2.4" />
      <line x1={R} y1={y1} x2={R} y2={y2} stroke={wire} strokeWidth="2.4" />
      <line x1={x0} y1={y1} x2={R} y2={y1} stroke={wire} strokeWidth="2.4" />
      <line x1={x0} y1={y2} x2={R} y2={y2} stroke={wire} strokeWidth="2.4" />
      {groups[0].map((r, i) => resBox((x0 + R) / 2, y1, r, i, bw))}
      {groups[1].map((r, i) => resBox((x0 + R) / 2, y2, r, 10 + i, bw))}
      {battery}
    </svg>
  );
}

/* ---------------- lever ---------------- */
function Lever({ config, values, w }) {
  const beam = Number.isFinite(Number(config.beam)) && Number(config.beam) > 0 ? Number(config.beam) : 10;
  const f = evalExpr(config.fulcrum, values);
  const side = (arr) => (arr || []).map((x) => ({ ...x, wv: evalExpr(x.weight, values), d: evalExpr(x.distance, values) })).filter((x) => Number.isFinite(x.wv) && Number.isFinite(x.d));
  const left = side(config.left), right = side(config.right);
  if (!Number.isFinite(f)) return <div className="vf-empty">杠杆数据不完整</div>;
  const maxL = Math.max(0, ...left.map((x) => x.d)), maxR = Math.max(0, ...right.map((x) => x.d));
  const lo = Math.min(0, f - maxL), hi = Math.max(beam, f + maxR);
  const W = Math.max(280, w), H = 230, pad = 38, beamY = 96;
  const sx = (v) => pad + ((v - lo) / Math.max(hi - lo, 1e-6)) * (W - pad * 2);
  const fx = sx(f);
  const torqueL = left.reduce((s, x) => s + x.wv * x.d, 0), torqueR = right.reduce((s, x) => s + x.wv * x.d, 0);
  const tilt = clamp((torqueL - torqueR) / Math.max(torqueL, torqueR, 1e-9), -1, 1) * 0.15;
  const beamYAt = (x) => beamY - (x - fx) * Math.tan(tilt);
  const weights = [
    ...left.map((x, i) => ({ ...x, x: sx(f - x.d), side: 'left', i })),
    ...right.map((x, i) => ({ ...x, x: sx(f + x.d), side: 'right', i })),
  ];
  return (
    <svg className="vf-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={config.aria || '杠杆'}>
      <line x1={sx(lo)} y1={beamYAt(sx(lo))} x2={sx(hi)} y2={beamYAt(sx(hi))} stroke={INK} strokeWidth="5" strokeLinecap="round" />
      <polygon points={`${fx},${beamY} ${fx - 16},${beamY + 30} ${fx + 16},${beamY + 30}`} fill={INK} />
      <text x={fx} y={beamY + 48} textAnchor="middle" className="vf-tick">支点</text>
      {weights.map((x, k) => {
        const col = colorOf(x.color, x.side === 'left' ? 'primary' : 'accent');
        const y = beamYAt(x.x);
        const mid = (x.x + fx) / 2;
        return (
          <g key={k}>
            <line x1={x.x} y1={y} x2={x.x} y2={y + 24} stroke={AXIS} strokeWidth="2" />
            <rect x={x.x - 36} y={y + 24} width="72" height="34" rx="8" fill={col} />
            <text x={x.x} y={y + 46} textAnchor="middle" className="vf-label" fill="#fff">{`${x.label || 'F'} ${fmtNum(x.wv, 2)}`}</text>
            <text x={mid} y={beamYAt(mid) - 10} textAnchor="middle" className="vf-label" fill={MUTED}>{fmtNum(x.d, 2)}</text>
          </g>
        );
      })}
    </svg>
  );
}

/* ---------------- chart ---------------- */
const PALETTE = ['primary', 'accent', 'blue', 'green', 'amber', 'violet'];
function Chart({ config, values, w }) {
  const type = ['bar', 'line', 'pie'].includes(config.type) ? config.type : 'bar';
  const labels = (config.labels || []).map(String);
  const vals = (config.values || []).map((v) => evalExpr(v, values));
  const data = [];
  for (let i = 0; i < Math.min(labels.length, vals.length); i++) if (Number.isFinite(vals[i])) data.push({ label: labels[i], v: vals[i], color: config.colors?.[i] });
  if (!data.length) return <div className="vf-empty">图表数据不完整</div>;
  const unit = config.unit || '';
  const W = Math.max(280, w), H = 300;
  if (type === 'pie') {
    const total = data.reduce((s, d) => s + Math.max(0, d.v), 0) || 1;
    const cx = W / 2, cy = H / 2, r = Math.min(118, W * 0.3, H * 0.42);
    let a0 = -Math.PI / 2;
    const slices = data.map((d, i) => {
      const frac = Math.max(0, d.v) / total;
      const a1 = a0 + frac * Math.PI * 2;
      const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0);
      const x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
      const mid = (a0 + a1) / 2;
      const path = frac >= 0.9999
        ? `M ${cx - r} ${cy} A ${r} ${r} 0 1 1 ${cx + r} ${cy} A ${r} ${r} 0 1 1 ${cx - r} ${cy} Z`
        : `M ${cx} ${cy} L ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r} ${r} 0 ${frac > 0.5 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)} Z`;
      const s = { ...d, path, color: colorOf(d.color, PALETTE[i % PALETTE.length]), pct: Math.round(frac * 1000) / 10, lx: cx + r * 0.62 * Math.cos(mid), ly: cy + r * 0.62 * Math.sin(mid) };
      a0 = a1;
      return s;
    });
    return (
      <div className="vf-chart">
        <svg className="vf-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={config.aria || '扇形统计图'}>
          {slices.map((s, i) => (
            <g key={i}>
              <path d={s.path} fill={s.color} fillOpacity=".88" stroke={PAPER} strokeWidth="2" />
              {s.pct >= 6 && <text x={s.lx} y={s.ly + 5} textAnchor="middle" className="vf-label" fill="#fff">{s.pct}%</text>}
            </g>
          ))}
        </svg>
        <ul className="vf-legend">
          {slices.map((s, i) => (
            <li key={i}><span className="vf-legend-dot" style={{ background: s.color }} />{s.label}<b>{fmtNum(s.v, 2)}{unit}</b><em>{s.pct}%</em></li>
          ))}
        </ul>
      </div>
    );
  }
  const L = 42, R = 14, T = 26, B = 34;
  const maxV = Math.max(...data.map((d) => d.v), 0) * 1.15 || 1;
  const lo = Math.min(0, ...data.map((d) => d.v));
  const span = (maxV - lo) || 1;
  const plotW = W - L - R, plotH = H - T - B;
  const y = (v) => T + plotH - ((v - lo) / span) * plotH;
  const slot = plotW / data.length;
  const xc = (i) => L + slot * (i + 0.5);
  const ticks = niceTicks(lo, lo + span, 5);
  return (
    <svg className="vf-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={config.aria || '统计图'}>
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={L} y1={y(t)} x2={W - R} y2={y(t)} stroke={GRID} strokeWidth="1" />
          <text x={L - 8} y={y(t) + 4} textAnchor="end" className="vf-tick">{t}</text>
        </g>
      ))}
      <line x1={L} y1={y(lo)} x2={W - R} y2={y(lo)} stroke={AXIS} strokeWidth="1.6" />
      {type === 'bar' && data.map((d, i) => {
        const bw = Math.min(56, slot * 0.52);
        const y0 = y(Math.max(0, d.v)), y1 = y(Math.min(0, d.v));
        const col = colorOf(d.color, PALETTE[i % PALETTE.length]);
        return (
          <g key={i}>
            <rect x={xc(i) - bw / 2} y={y0} width={bw} height={Math.max(2, y1 - y0)} rx="6" fill={col} fillOpacity=".88" />
            <text x={xc(i)} y={y0 - 8} textAnchor="middle" className="vf-label" fill={col}>{fmtNum(d.v, 2)}{unit}</text>
            <text x={xc(i)} y={H - B + 20} textAnchor="middle" className="vf-tick">{d.label}</text>
          </g>
        );
      })}
      {type === 'line' && (
        <>
          <polyline points={data.map((d, i) => `${xc(i)},${y(d.v)}`).join(' ')} fill="none" stroke={colorOf(config.color, 'primary')} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
          {data.map((d, i) => (
            <g key={i}>
              <circle cx={xc(i)} cy={y(d.v)} r="5.5" fill={colorOf(config.color, 'primary')} stroke={PAPER} strokeWidth="2" />
              <text x={xc(i)} y={y(d.v) - 12} textAnchor="middle" className="vf-label" fill={colorOf(config.color, 'primary')}>{fmtNum(d.v, 2)}{unit}</text>
              <text x={xc(i)} y={H - B + 20} textAnchor="middle" className="vf-tick">{d.label}</text>
            </g>
          ))}
        </>
      )}
    </svg>
  );
}

/* ---------------- particles ---------------- */
const ELEMENT_COLORS = { H: '#8fb3c9', O: '#dd5a35', C: '#2b3038', N: '#3060cc', Cl: '#1f8a45', Na: '#b57305', S: '#b57305', Fe: '#9444b5', Ca: '#9444b5', Mg: '#1f8a45', Cu: '#b57305', P: '#dd5a35', K: '#9444b5', Zn: '#6d757d' };
function Particles({ config, values }) {
  const rows = (config.rows || []).map((r) => ({
    label: r.label || '',
    molecules: (r.molecules || []).map((m) => ({
      name: m.name || '',
      atoms: (m.atoms || []).map((a) => ({ el: String(a.el || '?'), count: Math.max(0, Math.round(evalExpr(a.count ?? 1, values))) })).filter((a) => Number.isFinite(a.count)),
    })),
  }));
  return (
    <div className="vf-particles" role="img" aria-label={config.aria || '微观粒子示意图'}>
      {rows.map((r, i) => (
        <div className="vf-part-row" key={i}>
          <div className="vf-part-label">{r.label}</div>
          <div className="vf-part-mols">
            {r.molecules.map((m, j) => {
              const atoms = [];
              m.atoms.forEach((a) => { for (let k = 0; k < a.count; k++) atoms.push(a.el); });
              return (
                <React.Fragment key={j}>
                  {j > 0 && <span className="vf-part-plus" aria-hidden="true">+</span>}
                  <div className="vf-part-mol">
                    <div className="vf-part-atoms">
                      {atoms.map((el, k) => (
                        <span key={k} className="vf-part-atom" style={{ background: ELEMENT_COLORS[el] || '#61666b' }}>{el}</span>
                      ))}
                    </div>
                    <div className="vf-part-name">{m.name}</div>
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------------- forces ---------------- */
function Forces({ config, values, w }) {
  const forces = (config.forces || []).map((f, i) => ({ ...f, v: evalExpr(f.value, values), ang: Number(f.angle) || 0, color: colorOf(f.color, ['accent', 'blue', 'green', 'violet', 'amber'][i % 5]) })).filter((f) => Number.isFinite(f.v));
  const W = Math.max(280, w);
  const boxW = 104, boxH = 64;
  const maxV = Math.max(...forces.map((f) => Math.abs(f.v)), 1e-9);
  const len = (v) => 28 + (Math.abs(v) / maxV) * 92;
  const maxLen = forces.length ? Math.max(...forces.map((f) => len(f.v))) : 60;
  const H = boxH + 2 * (maxLen + 44);
  const cx = W / 2, cy = H / 2;
  return (
    <svg className="vf-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={config.aria || '受力分析图'}>
      <rect x={cx - boxW / 2} y={cy - boxH / 2} width={boxW} height={boxH} rx="10" fill={PAPER} stroke={INK} strokeWidth="2.4" />
      <text x={cx} y={cy + 6} textAnchor="middle" className="vf-label" fill={INK}>{config.object?.label || '物体'}</text>
      {forces.map((f, i) => {
        const rad = (f.ang * Math.PI) / 180;
        const dx = Math.cos(rad), dy = -Math.sin(rad);
        const t = Math.min(Math.abs(dx) > 1e-6 ? (boxW / 2) / Math.abs(dx) : 1e9, Math.abs(dy) > 1e-6 ? (boxH / 2) / Math.abs(dy) : 1e9);
        const x1 = cx + dx * t, y1 = cy + dy * t;
        const L = len(f.v);
        const x2 = x1 + dx * L, y2 = y1 + dy * L;
        const hx = x2 - dx * 14, hy = y2 - dy * 14;
        const px = -dy * 7, py = dx * 7;
        let anchor = dx > 0.3 ? 'start' : dx < -0.3 ? 'end' : 'middle';
        let lx = x2 + dx * 12 + (anchor === 'start' ? 4 : anchor === 'end' ? -4 : 0);
        const ly = y2 + dy * 12 + (dy > 0.3 ? 14 : dy < -0.3 ? -6 : 5);
        if (anchor === 'start' && lx > W - 76) { anchor = 'end'; lx = x2 - 12; }
        if (anchor === 'end' && lx < 76) { anchor = 'start'; lx = x2 + 12; }
        return (
          <g key={i}>
            <line x1={x1} y1={y1} x2={hx} y2={hy} stroke={f.color} strokeWidth="3.2" strokeLinecap="round" />
            <polygon points={`${x2},${y2} ${hx + px},${hy + py} ${hx - px},${hy - py}`} fill={f.color} />
            <text x={lx} y={ly} textAnchor={anchor} className="vf-label" stroke={PAPER} strokeWidth="4" paintOrder="stroke" fill={f.color}>{f.label ? `${f.label} ${fmtNum(f.v, 2)}` : fmtNum(f.v, 2)}</text>
          </g>
        );
      })}
    </svg>
  );
}

/* ---------------- place_value ---------------- */
function PlaceValue({ config, values }) {
  const places = (config.places || []).map(String);
  const digits = (config.digits || []).map((d) => evalExpr(d, values));
  const n = Math.min(places.length, digits.length);
  const rows = [];
  for (let i = 0; i < n; i++) {
    const d = Math.round(digits[i]);
    const unit = Math.pow(10, n - 1 - i);
    rows.push({ place: places[i], d, unit, value: d * unit });
  }
  if (!rows.length) return <div className="vf-empty">数位数据不完整</div>;
  return (
    <div className="vf-place" role="img" aria-label={config.aria || '数位表'}>
      <div className="vf-place-grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {rows.map((r, i) => <div className="vf-place-head" key={`h${i}`}>{r.place}</div>)}
        {rows.map((r, i) => <div className="vf-place-digit" key={`d${i}`}>{r.d}</div>)}
        {rows.map((r, i) => <div className="vf-place-val" key={`v${i}`}><span>{r.d} × {r.unit}</span><b>= {r.value}</b></div>)}
      </div>
      <div className="vf-place-sum">{rows.map((r) => r.value).join(' + ')} = {rows.reduce((s, r) => s + r.value, 0)}</div>
    </div>
  );
}

/* ---------------- vertical ---------------- */
function Vertical({ config, values }) {
  const op = ['+', '-', '×'].includes(config.op) ? config.op : '+';
  const a = Math.round(evalExpr(config.a, values)), b = Math.round(evalExpr(config.b, values));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return <div className="vf-empty">竖式数据不完整</div>;
  const res = op === '+' ? a + b : op === '-' ? a - b : a * b;
  const sa = String(Math.abs(a)), sb = String(Math.abs(b)), sr = String(Math.abs(res));
  const cols = Math.max(sa.length, sb.length, sr.length) + 1;
  const cells = (s, lead = '') => {
    const arr = new Array(cols).fill('');
    const digits = [...s];
    digits.forEach((d, i) => { arr[cols - digits.length + i] = d; });
    if (lead) arr[cols - digits.length - 1] = lead;
    return arr;
  };
  const rows = [];
  if (op === '+' || op === '-') {
    const da = [...sa].reverse().map(Number), db = [...sb].reverse().map(Number);
    const n = Math.max(da.length, db.length);
    const carry = new Array(cols).fill('');
    let c = 0;
    for (let i = 0; i < n; i++) {
      const x = da[i] ?? 0, y = db[i] ?? 0;
      if (op === '+') { const s = x + y + c; c = s >= 10 ? 1 : 0; if (c) carry[cols - 2 - i] = '1'; }
      else { if (x - c - y < 0) { c = 1; carry[cols - 2 - i] = '1'; } else c = 0; }
    }
    if (carry.some(Boolean)) rows.push({ kind: 'carry', cells: carry });
    rows.push({ kind: 'num', cells: cells(sa) });
    rows.push({ kind: 'num', cells: cells(sb, op) });
    rows.push({ kind: 'line' });
    rows.push({ kind: 'res', cells: cells(sr) });
  } else {
    rows.push({ kind: 'num', cells: cells(sa) });
    rows.push({ kind: 'num', cells: cells(sb, '×') });
    rows.push({ kind: 'line' });
    const digits = [...sb].reverse().map(Number);
    if (digits.length > 1) {
      digits.forEach((d, i) => {
        if (d === 0) return;
        const arr = new Array(cols).fill('');
        const prod = [...String(a * d)];
        prod.forEach((ch, k) => { arr[cols - 1 - i - (prod.length - 1 - k)] = ch; });
        rows.push({ kind: 'num', cells: arr });
      });
      rows.push({ kind: 'line' });
    }
    rows.push({ kind: 'res', cells: cells(sr) });
  }
  return (
    <div className="vf-vertical" role="img" aria-label={config.aria || '竖式计算'}>
      <div className="vf-vgrid" style={{ '--cols': cols }}>
        {rows.map((r, i) => r.kind === 'line'
          ? <div className="vf-vline" key={i} />
          : r.cells.map((ch, j) => (
            <span key={`${i}-${j}`} className={`vf-vcell ${r.kind === 'carry' ? 'vf-vcarry' : ''} ${r.kind === 'res' ? 'vf-vres' : ''} ${ch === '+' || ch === '-' || ch === '×' ? 'vf-vop' : ''}`}>{ch}</span>
          )))}
      </div>
    </div>
  );
}

const TOOL_COMPONENTS = { number_line: NumberLine, coordinate_plane: CoordinatePlane, bar_model: BarModel, cycle_flow: CycleFlow, comparison: Comparison, text_steps: TextSteps, geometry: Geometry, fraction: Fraction, timeline: Timeline, circuit: Circuit, lever: Lever, chart: Chart, particles: Particles, forces: Forces, place_value: PlaceValue, vertical: Vertical };

export default function VisualExperience({ visual, apiRef, onVars }) {
  const controls = Array.isArray(visual?.controls) ? visual.controls : [];
  const makeInit = () => Object.fromEntries(controls.map((c) => [c.id, Number(c.value) || 0]));
  const [vals, setVals] = useState(makeInit);
  const [stageRef, stageW] = useStageWidth();
  useEffect(() => { setVals(makeInit()); }, [visual]);
  useEffect(() => { onVars?.(vals); }, [vals, onVars]);
  useEffect(() => {
    if (!apiRef) return undefined;
    apiRef.current = { call: (method, ...args) => { if (method === 'setVar') { const [id, v] = args; setVals((prev) => ({ ...prev, [id]: Number(v) })); } else if (method === 'setVars' && args[0]) { setVals((prev) => ({ ...prev, ...args[0] })); } } };
    return () => { if (apiRef.current && apiRef.current.call) apiRef.current = null; };
  }, [apiRef]);

  if (!visual) return null;
  const Tool = TOOL_COMPONENTS[visual.tool] || TextSteps;
  const config = visual.config || {};
  const scope = { ...vals };
  if (visual.derived && typeof visual.derived === 'object') {
    for (const [k, expr] of Object.entries(visual.derived)) {
      if (Object.prototype.hasOwnProperty.call(vals, k)) continue; // a derived value never overrides a control
      scope[k] = evalExpr(expr, scope);
    }
  }
  const readouts = (visual.readouts || []).map((r, i) => ({ ...r, value: evalExpr(r.expr, scope), color: colorOf(r.color, i === 0 ? 'accent' : 'primary') }));
  const notes = Array.isArray(visual.notes) ? visual.notes.filter(Boolean) : [];

  return (
    <div className={`vf vf-tool-${visual.tool}`}>
      {(visual.title || visual.caption) && (
        <div className="vf-head">
          {visual.title && <div className="vf-title">{visual.title}</div>}
          {visual.caption && <div className="vf-caption">{visual.caption}</div>}
        </div>
      )}
      <div className="vf-stage"><div className="vf-canvas" ref={stageRef}><Tool config={config} values={scope} w={stageW} /></div></div>
      {controls.length > 0 && (
        <div className="vf-controls">
          {controls.map((c) => {
            const v = vals[c.id] ?? (Number(c.value) || 0);
            const min = num(c.min, 0), max = num(c.max, 10), step = num(c.step, 1);
            const pct = max > min ? ((v - min) / (max - min)) * 100 : 0;
            return (
              <label className="vf-control" key={c.id}>
                <div className="vf-control-head"><span className="vf-control-label">{c.label}</span><span className="vf-control-val">{fmtNum(v, num(c.digits, 2))}{c.unit || ''}</span></div>
                <input type="range" min={min} max={max} step={step} value={v} style={{ '--pct': `${Math.max(0, Math.min(100, pct))}%` }} onChange={(e) => { const nv = Number(e.target.value); setVals((prev) => ({ ...prev, [c.id]: nv })); }} aria-label={c.label} />
              </label>
            );
          })}
        </div>
      )}
      {readouts.length > 0 && (
        <div className="vf-readouts">
          {readouts.map((r, i) => (
            <div key={i} className={`vf-readout ${r.accent ? 'accent' : ''}`}>
              <div className="vf-readout-label">{r.label}</div>
              <div className="vf-readout-value" style={r.accent ? { color: r.color } : undefined}>{fmtNum(r.value, num(r.digits, 2))}<span className="vf-readout-unit">{r.unit || ''}</span></div>
            </div>
          ))}
        </div>
      )}
      {notes.length > 0 && <ul className="vf-notes">{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
    </div>
  );
}
