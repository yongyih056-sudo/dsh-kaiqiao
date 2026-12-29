import React, { useId } from 'react';
import { evalExpr, fmtNum } from '../../lib/expr.js';
import {
  colorOf, num, clamp, fmt, niceTicks, inkOn, angleMark,
  INK, MUTED, PAPER, PLOT, GRID, AXIS, GUIDE,
} from './shared.js';

const HALO = { stroke: PLOT, strokeWidth: 4, paintOrder: 'stroke' };

/* ---------------- number_line ---------------- */
export function NumberLine({ config, values, w }) {
  const min = num(config.min, -10), max = num(config.max, 10);
  const W = Math.max(240, w), pad = 30;
  const span = (max - min) || 1;
  const x = (v) => pad + ((v - min) / span) * (W - pad * 2);
  const stepCfg = num(config.step, 0);
  let allTicks = [];
  let labelTicks = [];
  if (stepCfg > 0 && span / stepCfg <= 160) {
    for (let v = min; v <= max + 1e-9; v += stepCfg) allTicks.push(Math.round(v * 1e6) / 1e6);
    const maxLabels = Math.max(3, Math.floor(W / 46));
    const k = Math.max(1, Math.ceil(allTicks.length / maxLabels));
    labelTicks = allTicks.filter((_, i) => i % k === 0 || i === allTicks.length - 1);
  } else {
    allTicks = niceTicks(min, max, Math.max(4, Math.min(10, Math.floor(W / 62))));
    labelTicks = allTicks;
  }
  const points = (Array.isArray(config.points) ? config.points : []).map((p, i) => {
    const raw = evalExpr(p?.expr, values);
    return { ...p, raw, x: x(raw), color: colorOf(p?.color, i === 0 ? 'primary' : 'accent'), labelText: p?.label ? `${p.label} = ${fmt(raw, 2)}` : fmt(raw, 2), row: i % 2 };
  }).filter((p) => Number.isFinite(p.raw) && p.raw >= min - 1e-9 && p.raw <= max + 1e-9);
  const arcs = (Array.isArray(config.arcs) ? config.arcs : []).map((a, i) => {
    const v1 = evalExpr(a?.from, values), v2 = evalExpr(a?.to, values);
    if (!Number.isFinite(v1) || !Number.isFinite(v2)) return null;
    const x1 = x(Math.min(v1, v2)), x2 = x(Math.max(v1, v2));
    const h = num(a.height, 42 + i * 12);
    return { ...a, x1, x2, mid: (x1 + x2) / 2, topY: 0, h, color: colorOf(a.color, i === 0 ? 'primary' : 'accent') };
  }).filter(Boolean);
  const segments = (Array.isArray(config.segments) ? config.segments : []).map((s, i) => {
    const v1 = evalExpr(s?.from, values), v2 = evalExpr(s?.to, values);
    if (!Number.isFinite(v1) || !Number.isFinite(v2)) return null;
    return { ...s, x1: x(Math.min(v1, v2)), x2: x(Math.max(v1, v2)), color: colorOf(s.color, 'ink'), y: 0 };
  }).filter(Boolean);
  const arcMax = arcs.reduce((m, a) => Math.max(m, a.h), 0);
  const axisY = 54 + arcMax * 1.55 + (arcs.some((a) => a.label) ? 12 : 0);
  arcs.forEach((a) => { a.topY = axisY - a.h * 1.55; });
  const labelBase = axisY + 38;
  const segBase = labelBase + (points.length ? 44 : 8);
  segments.forEach((s, i) => { s.y = segBase + i * 30; });
  const H = Math.max(220, segBase + segments.length * 30 + 14);
  let highlight = null;
  if (config.highlight && typeof config.highlight === 'object') {
    const h = config.highlight;
    const v1 = evalExpr(h.from, values), v2 = evalExpr(h.to, values);
    if (Number.isFinite(v1) && Number.isFinite(v2)) {
      const a = x(Math.max(min, Math.min(max, Math.min(v1, v2)))), b = x(Math.max(min, Math.min(max, Math.max(v1, v2))));
      highlight = { x: a, w: Math.max(2, b - a), color: colorOf(h.color, 'primary') };
    }
  }
  return (
    <svg className="vf-svg vf-nl" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
      {highlight && <rect x={highlight.x} y={axisY - 8} width={highlight.w} height="16" rx="8" fill={highlight.color} fillOpacity=".16" />}
      <line x1={pad - 14} y1={axisY} x2={W - pad + 8} y2={axisY} stroke={INK} strokeWidth="2" strokeLinecap="round" />
      <polygon points={`${W - pad + 12},${axisY} ${W - pad + 1},${axisY - 5} ${W - pad + 1},${axisY + 5}`} fill={INK} />
      {allTicks.map((v, i) => {
        const zero = Math.abs(v) < 1e-9;
        return (
          <g key={i}>
            <line x1={x(v)} y1={axisY - (zero ? 8 : 5)} x2={x(v)} y2={axisY + (zero ? 8 : 5)} stroke={zero ? AXIS : MUTED} strokeWidth={zero ? 2 : 1.3} />
            {labelTicks.includes(v) && (
              <text x={x(v)} y={axisY + 23} textAnchor="middle" className={`vf-tick ${zero ? 'vf-tick-zero' : ''}`}>{v}</text>
            )}
          </g>
        );
      })}
      {arcs.map((a, i) => (
        <g key={`a${i}`}>
          <path className="vf-seg" d={`M ${a.x1} ${axisY} Q ${a.mid} ${a.topY} ${a.x2} ${axisY}`} fill="none" stroke={a.color} strokeWidth="2.6" strokeLinecap="round" />
          {a.label && (
            <g className="vf-move" style={{ transform: `translate(${clamp(a.mid, 54, W - 54)}px, ${a.topY - 8}px)` }}>
              <text x="0" y="0" textAnchor="middle" className="vf-arc-label" fill={a.color} {...HALO}>{a.label}</text>
            </g>
          )}
        </g>
      ))}
      {segments.map((s, i) => (
        <g key={`s${i}`}>
          <path className="vf-seg" d={`M ${s.x1} ${s.y} L ${s.x2} ${s.y}`} fill="none" stroke={s.color} strokeWidth="2.6" strokeLinecap="round" />
          <line x1={s.x1} y1={s.y - 6} x2={s.x1} y2={s.y + 6} stroke={s.color} strokeWidth="1.8" strokeLinecap="round" />
          <line x1={s.x2} y1={s.y - 6} x2={s.x2} y2={s.y + 6} stroke={s.color} strokeWidth="1.8" strokeLinecap="round" />
          {s.label && (
            <g className="vf-move" style={{ transform: `translate(${clamp((s.x1 + s.x2) / 2, 46, W - 46)}px, ${s.y - 10}px)` }}>
              <text x="0" y="0" textAnchor="middle" className="vf-arc-label" fill={s.color} {...HALO}>{s.label}</text>
            </g>
          )}
        </g>
      ))}
      {points.map((p, i) => (
        <g key={`p${i}`}>
          <g className="vf-move" style={{ transform: `translate(${p.x}px, ${axisY}px)` }}>
            <circle r="14" fill={p.color} fillOpacity=".14" />
            <circle r="7.5" fill={p.color} stroke={PAPER} strokeWidth="3" />
            <circle r="2.2" fill={PAPER} />
          </g>
          <g className="vf-move" style={{ transform: `translate(${clamp(p.x, 42, W - 42)}px, ${labelBase + p.row * 19}px)` }}>
            <text x="0" y="0" textAnchor="middle" dominantBaseline="middle" className="vf-point-label" fill={p.color} {...HALO}>{p.labelText}</text>
          </g>
        </g>
      ))}
    </svg>
  );
}

/* ---------------- coordinate_plane ---------------- */
export function CoordinatePlane({ config, values, w, guides = true }) {
  const [x0, x1] = Array.isArray(config.xRange) && config.xRange.length === 2 ? config.xRange.map(Number) : [-5, 5];
  const [y0, y1] = Array.isArray(config.yRange) && config.yRange.length === 2 ? config.yRange.map(Number) : [-5, 5];
  const W = Math.max(260, w), H = Math.round(clamp(W * 0.64, 260, 460));
  const L = 46, R = 18, T = 22, B = 38;
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const sx = (v) => L + ((v - x0) / (x1 - x0)) * (W - L - R);
  const sy = (v) => H - B - ((v - y0) / (y1 - y0)) * (H - T - B);
  const xt = niceTicks(x0, x1, W < 480 ? 5 : 7), yt = niceTicks(y0, y1, H < 320 ? 4 : 6);
  const showGuides = guides !== false;
  const xAxis = y0 <= 0 && y1 >= 0;
  const yAxis = x0 <= 0 && x1 >= 0;
  const evalPoint = (arr) => {
    if (!Array.isArray(arr) || arr.length < 2) return null;
    const px = evalExpr(arr[0], values), py = evalExpr(arr[1], values);
    return Number.isFinite(px) && Number.isFinite(py) ? [px, py] : null;
  };
  const polygons = (Array.isArray(config.polygons) ? config.polygons : []).map((p, i) => {
    const pts = (Array.isArray(p?.points) ? p.points : []).map(evalPoint).filter(Boolean);
    if (pts.length < 3) return null;
    return { ...p, pts, fill: colorOf(p.fill, 'primary'), stroke: colorOf(p.stroke, 'ink') };
  }).filter(Boolean);
  const curves = (Array.isArray(config.curves) ? config.curves : []).map((c, i) => {
    const dom = Array.isArray(c?.domain) && c.domain.length === 2 ? c.domain.map(Number) : [x0, x1];
    const N = 220;
    let d = '', pen = false;
    for (let k = 0; k <= N; k++) {
      const xv = dom[0] + ((dom[1] - dom[0]) * k) / N;
      const yv = evalExpr(c?.expr, { ...values, x: xv });
      if (!Number.isFinite(yv) || yv < y0 - 1e3 || yv > y1 + 1e3) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'} ${sx(xv).toFixed(1)} ${sy(yv).toFixed(1)} `;
      pen = true;
    }
    return { ...c, d, color: colorOf(c?.color, ['blue', 'accent', 'green', 'violet'][i % 4]) };
  }).filter((c) => c.d);
  const segments = (Array.isArray(config.segments) ? config.segments : []).map((s, i) => {
    const a = evalPoint(s?.from), b = evalPoint(s?.to);
    if (!a || !b) return null;
    return { ...s, ax: sx(a[0]), ay: sy(a[1]), bx: sx(b[0]), by: sy(b[1]), mx: (sx(a[0]) + sx(b[0])) / 2, my: (sy(a[1]) + sy(b[1])) / 2, color: colorOf(s.color, ['ink', 'primary', 'accent', 'violet'][i % 4]) };
  }).filter(Boolean);
  const points = (Array.isArray(config.points) ? config.points : []).map((p, i) => {
    const px = evalExpr(p?.x, values), py = evalExpr(p?.y, values);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
    return { ...p, px, py, cx: sx(px), cy: sy(py), color: colorOf(p.color, 'primary'), dx: num(p.dx, 9), dy: num(p.dy, -10), labelText: p.label || `(${fmt(px, 2)}, ${fmt(py, 2)})` };
  }).filter(Boolean);
  const minorX = [], minorY = [];
  if (showGuides && xt.length > 1) {
    const st = xt[1] - xt[0];
    if (st > 0) for (let v = x0; v <= x1 + 1e-9 && minorX.length < 70; v += st / 2) if (!xt.some((t) => Math.abs(t - v) < st * 0.01)) minorX.push(v);
  }
  if (showGuides && yt.length > 1) {
    const st = yt[1] - yt[0];
    if (st > 0) for (let v = y0; v <= y1 + 1e-9 && minorY.length < 70; v += st / 2) if (!yt.some((t) => Math.abs(t - v) < st * 0.01)) minorY.push(v);
  }
  const plotW = W - L - R, plotH = H - T - B;
  const legend = curves.filter((c) => c.label);
  const clampX = (v) => clamp(v, L + 6, W - R - 6);
  const clampY = (v) => clamp(v, T + 12, H - B - 6);
  return (
    <svg className="vf-svg vf-cp" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
      <defs><clipPath id={`vfclip-${uid}`}><rect x={L} y={T} width={plotW} height={plotH} rx="12" /></clipPath></defs>
      <rect x={L} y={T} width={plotW} height={plotH} rx="12" fill={PLOT} stroke={GRID} />
      <g clipPath={`url(#vfclip-${uid})`}>
        {minorX.map((v, i) => <line key={`mx${i}`} x1={sx(v)} y1={T} x2={sx(v)} y2={H - B} stroke={GRID} strokeWidth=".7" opacity=".5" />)}
        {minorY.map((v, i) => <line key={`my${i}`} x1={L} y1={sy(v)} x2={W - R} y2={sy(v)} stroke={GRID} strokeWidth=".7" opacity=".5" />)}
        {xt.map((v, i) => <line key={`gx${i}`} x1={sx(v)} y1={T} x2={sx(v)} y2={H - B} stroke={GRID} strokeWidth="1" />)}
        {yt.map((v, i) => <line key={`gy${i}`} x1={L} y1={sy(v)} x2={W - R} y2={sy(v)} stroke={GRID} strokeWidth="1" />)}
        {xAxis && <line x1={L} y1={sy(0)} x2={W - R + 6} y2={sy(0)} stroke={AXIS} strokeWidth="1.8" />}
        {yAxis && <line x1={sx(0)} y1={H - B} x2={sx(0)} y2={T - 6} stroke={AXIS} strokeWidth="1.8" />}
        {showGuides && points.map((p, i) => (
          <g key={`gd${i}`} stroke={GUIDE} strokeWidth="1.1" strokeDasharray="3 5">
            <line x1={p.cx} y1={p.cy} x2={p.cx} y2={xAxis ? sy(0) : H - B} />
            <line x1={p.cx} y1={p.cy} x2={yAxis ? sx(0) : L} y2={p.cy} />
          </g>
        ))}
        {polygons.map((p, i) => (
          <g key={`poly${i}`}>
            <polygon points={p.pts.map(([a, b]) => `${sx(a)},${sy(b)}`).join(' ')} fill={p.fill} fillOpacity=".16" stroke={p.stroke} strokeWidth="2.2" strokeLinejoin="round" strokeDasharray={p.dash ? '7 6' : undefined} />
            {p.label && (() => {
              const lx = p.labelAt ? sx(evalExpr(p.labelAt[0], values)) : p.pts.reduce((s, q) => s + sx(q[0]), 0) / p.pts.length;
              const ly = p.labelAt ? sy(evalExpr(p.labelAt[1], values)) : p.pts.reduce((s, q) => s + sy(q[1]), 0) / p.pts.length;
              return <text x={clampX(lx)} y={clampY(ly)} textAnchor="middle" className="vf-arc-label" fill={p.stroke} {...HALO}>{p.label}</text>;
            })()}
          </g>
        ))}
        {curves.map((c, i) => (
          <path key={`c${i}`} className="vf-curve" d={c.d} fill="none" stroke={c.color} strokeWidth={num(c.width, 3)} strokeDasharray={c.dash ? '7 6' : undefined} strokeLinecap="round" strokeLinejoin="round" />
        ))}
        {segments.map((s, i) => (
          <g key={`s${i}`}>
            <line x1={s.ax} y1={s.ay} x2={s.bx} y2={s.by} stroke={s.color} strokeWidth={num(s.width, 2.6)} strokeDasharray={s.dash ? '7 6' : undefined} strokeLinecap="round" />
            <circle cx={s.ax} cy={s.ay} r="2.6" fill={s.color} />
            <circle cx={s.bx} cy={s.by} r="2.6" fill={s.color} />
            {s.label && (() => {
              const vertical = Math.abs(s.bx - s.ax) < 1;
              return <text x={vertical ? s.ax + 7 : clampX(s.mx + num(s.dx, 0))} y={vertical ? clampY(Math.min(s.ay, s.by) + 18) : clampY(s.my + num(s.dy, -9))} textAnchor={vertical ? 'start' : 'middle'} className="vf-label" fill={s.color} {...HALO}>{s.label}</text>;
            })()}
          </g>
        ))}
        {points.map((p, i) => {
          // Keep labels inside the plot: flip to the left side when the point sits near the right edge.
          const nearRight = p.cx + p.dx > W - R - 62;
          const lx = clampX(nearRight ? p.cx - 10 : p.cx + p.dx);
          const ly = clampY(p.cy + p.dy);
          return (
            <g key={`p${i}`}>
              <g className="vf-move" style={{ transform: `translate(${p.cx}px, ${p.cy}px)` }}>
                <circle r="14" fill={p.color} fillOpacity=".14" />
                <circle r={num(p.radius, 6.5)} fill={p.color} stroke={PLOT} strokeWidth="2.5" />
                <circle r="2" fill={PLOT} />
              </g>
              <g className="vf-move" style={{ transform: `translate(${lx}px, ${ly}px)` }}>
                <text x="0" y="0" textAnchor={nearRight ? 'end' : 'start'} className="vf-label" fill={p.color} {...HALO}>{p.labelText}</text>
              </g>
            </g>
          );
        })}
      </g>
      {legend.map((c, i) => (
        <g key={`lg${i}`} className="vf-legend-svg">
          <circle cx={L + 13} cy={T + 14 + i * 18} r="3" fill={c.color} />
          <text x={L + 23} y={T + 18 + i * 18} textAnchor="start" className="vf-label" fill={c.color} {...HALO}>{c.label}</text>
        </g>
      ))}
      {xt.map((v, i) => (xAxis && Math.abs(v) < 1e-9 ? null : <text key={`tx${i}`} x={sx(v)} y={H - B + 20} textAnchor="middle" className="vf-tick">{v}</text>))}
      {yt.map((v, i) => (yAxis && Math.abs(v) < 1e-9 ? null : <text key={`ty${i}`} x={L - 9} y={sy(v) + 4} textAnchor="end" className="vf-tick">{v}</text>))}
      {xAxis && yAxis && <text x={sx(0) - 8} y={sy(0) + 17} textAnchor="end" className="vf-origin">O</text>}
      {xAxis && <polygon points={`${W - R + 8},${sy(0)} ${W - R - 2},${sy(0) - 4.5} ${W - R - 2},${sy(0) + 4.5}`} fill={AXIS} />}
      {yAxis && <polygon points={`${sx(0)},${T - 8} ${sx(0) - 4.5},${T + 2} ${sx(0) + 4.5},${T + 2}`} fill={AXIS} />}
      <text x={W - R - 4} y={xAxis ? sy(0) - 10 : T + 14} textAnchor="end" className="vf-axis-name">x</text>
      <text x={yAxis ? sx(0) + 9 : L + 8} y={T + 14} className="vf-axis-name">y</text>
    </svg>
  );
}

/* ---------------- bar_model ---------------- */
export function BarModel({ config, values }) {
  const fallbackUnit = config.unit || '';
  const bars = (Array.isArray(config.bars) ? config.bars : []).map((b, i) => {
    const v = evalExpr(b?.expr ?? b?.value, values);
    const m = b?.max !== undefined ? evalExpr(b.max, values) : NaN;
    return { ...b, v, m, unit: typeof b.unit === 'string' ? b.unit : fallbackUnit, color: colorOf(b?.color, ['primary', 'accent', 'blue', 'green', 'amber'][i % 5]) };
  }).filter((b) => Number.isFinite(b.v));
  const maxVal = Math.max(1e-9, ...bars.map((b) => (Number.isFinite(b.m) && b.m > 0 ? b.m : b.v)));
  const digits = num(config.digits, 2);
  return (
    <div className="vf-bars" role="list" aria-label={config.aria || '数量条形图'}>
      {bars.length > 0 && (
        <div className="vf-bar-scale" aria-hidden="true">
          <span />
          <div className="vf-bar-scale-track"><span>0</span><span>{fmt(maxVal / 2, 1)}</span><span>{fmt(maxVal, 1)}{fallbackUnit}</span></div>
          <span />
        </div>
      )}
      {bars.map((b, i) => {
        const pct = Math.max(0, Math.min(100, (b.v / maxVal) * 100));
        return (
          <div className={`vf-bar-row ${b.highlight ? 'is-highlight' : ''}`} key={i} role="listitem">
            <div className="vf-bar-label"><span className="vf-bar-swatch" style={{ background: b.color }} aria-hidden="true" /><span>{b.label}</span></div>
            <div className="vf-bar-track" aria-hidden="true"><div className="vf-bar-fill" style={{ width: `${pct}%`, background: b.color, minWidth: b.v > 0 ? 4 : 0 }} /></div>
            <div className="vf-bar-value">{fmt(b.v, digits)}{b.unit || ''}</div>
          </div>
        );
      })}
      {bars.length === 0 && <div className="vf-empty">暂无可显示的条形数据</div>}
    </div>
  );
}

/* ---------------- cycle_flow / comparison / text_steps ---------------- */
export function CycleFlow({ config }) {
  const steps = Array.isArray(config.steps) ? config.steps : [];
  const cols = Math.min(steps.length, 4) || 1;
  return (
    <ol className="vf-flow" style={{ '--cols': cols }} aria-label={config.aria || '过程图'}>
      {steps.map((s, i) => {
        const arrow = i < steps.length - 1 && (i + 1) % cols !== 0;
        return (
          <li className={`vf-flow-step ${arrow ? 'has-arrow' : ''}`} key={i}>
            <div className="vf-flow-num" aria-hidden="true">{i + 1}</div>
            <div className="vf-flow-title">{s.title}</div>
            {s.detail && <div className="vf-flow-detail">{s.detail}</div>}
          </li>
        );
      })}
    </ol>
  );
}

export function Comparison({ config }) {
  const cols = Array.isArray(config.columns) ? config.columns : [];
  return (
    <section className="vf-compare" aria-label={config.aria || '对比图'}>
      {cols.map((c, i) => (
        <div key={i} className={`vf-compare-col tone-${c.tone || (i === 0 ? 'primary' : 'accent')}`}>
          <h4 className="vf-compare-title">{c.title}</h4>
          {c.subtitle && <div className="vf-compare-sub">{c.subtitle}</div>}
          <ul>{(c.items || []).map((it, j) => <li key={j}>{it}</li>)}</ul>
        </div>
      ))}
      {config.footer && <div className="vf-compare-foot">{config.footer}</div>}
    </section>
  );
}

export function TextSteps({ config }) {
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
export function Geometry({ config, values, w, guides = true }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const pts = {};
  for (const p of Array.isArray(config.points) ? config.points : []) {
    if (!p || !p.id) continue;
    const x = evalExpr(p.x, values), y = evalExpr(p.y, values);
    if (Number.isFinite(x) && Number.isFinite(y)) pts[p.id] = { x, y, label: p.label || p.id };
  }
  const circles = (Array.isArray(config.circles) ? config.circles : []).map((c) => {
    const ctr = pts[c.center]; const r = evalExpr(c.r, values);
    if (!ctr || !Number.isFinite(r) || r <= 0) return null;
    return { ...c, cx: ctr.x, cy: ctr.y, r };
  }).filter(Boolean);
  const polygons = (Array.isArray(config.polygons) ? config.polygons : []).map((pg) => ({ ...pg, ids: pg.points || [], pts: (pg.points || []).map((id) => pts[id]).filter(Boolean) })).filter((pg) => pg.pts.length >= 3);
  const segments = (Array.isArray(config.segments) ? config.segments : []).map((sg) => ({ ...sg, a: pts[sg.from], b: pts[sg.to] })).filter((sg) => sg.a && sg.b);
  const angles = (Array.isArray(config.angles) ? config.angles : []).map((a) => ({ ...a, at: pts[a.at], from: pts[a.from], to: pts[a.to] })).filter((a) => a.at && a.from && a.to);
  const explicitAngleAt = new Set((Array.isArray(config.angles) ? config.angles : []).map((a) => a.at));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const add = (x, y) => { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; };
  Object.values(pts).forEach((p) => add(p.x, p.y));
  circles.forEach((c) => { add(c.cx - c.r, c.cy - c.r); add(c.cx + c.r, c.cy + c.r); });
  if (!Number.isFinite(minX)) return <div className="vf-empty">图形数据不完整</div>;
  const span = Math.max(maxX - minX, maxY - minY, 1e-6);
  const pad = span * 0.2 + 0.3;
  minX -= pad; maxX += pad; minY -= pad; maxY += pad;
  // Dense diagrams keep a readable minimum width and scroll horizontally inside the stage on narrow panels.
  const W = Math.max(420, w), H = Math.round(clamp(W * 0.62, 280, 480));
  const padPx = 24;
  const scale = Math.min((W - padPx * 2) / (maxX - minX), (H - padPx * 2) / (maxY - minY));
  const ox = (W - (maxX - minX) * scale) / 2, oy = (H - (maxY - minY) * scale) / 2;
  const sx = (x) => ox + (x - minX) * scale;
  const sy = (y) => H - oy - (y - minY) * scale;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const allPts = Object.values(pts);
  const gcx = allPts.reduce((s, p) => s + sx(p.x), 0) / Math.max(1, allPts.length);
  const gcy = allPts.reduce((s, p) => s + sy(p.y), 0) / Math.max(1, allPts.length);
  const cxOf = (v) => clamp(v, 30, W - 30);
  const cyOf = (v) => clamp(v, 20, H - 18);
  const circleCenters = new Set(circles.map((c) => c.center));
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
        sides.push({ key: k, x: cxOf(mx + (dx / dl) * 18), y: cyOf(my + (dy / dl) * 18 + 4), text: fmt(dist(a, b), 2) });
      }
    }
    const angs = [];
    if (pg.showAngles) {
      for (let k = 0; k < pg.pts.length; k++) {
        if (explicitAngleAt.has(pg.ids[k])) continue;
        const v = pg.pts[k], a = pg.pts[(k + pg.pts.length - 1) % pg.pts.length], b = pg.pts[(k + 1) % pg.pts.length];
        const arc = angleMark(sx(v.x), sy(v.y), sx(a.x), sy(a.y), sx(b.x), sy(b.y), 18);
        if (arc) angs.push({ key: k, ...arc });
      }
    }
    let area = null;
    if (pg.showArea) {
      let s = 0;
      for (let k = 0; k < pg.pts.length; k++) { const a = pg.pts[k], b = pg.pts[(k + 1) % pg.pts.length]; s += a.x * b.y - b.x * a.y; }
      area = { x: cxOf(cx), y: cyOf(cy + 18), text: `面积 ${fmt(Math.abs(s) / 2, 2)}` };
    }
    return { pg, scr, fill, stroke, sides, angs, area };
  });
  return (
    <>
    <div className="vf-scroll-x vf-geo-wrap" tabIndex={0} role="region" aria-label="几何图形，可横向滚动">
    <svg className="vf-svg vf-geo" style={{ width: W, minWidth: W }} viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
      <defs>
        <pattern id={`vfgeo-${uid}`} width="28" height="28" patternUnits="userSpaceOnUse">
          <path d="M 28 0 L 0 0 0 28" fill="none" stroke={GRID} strokeWidth=".8" />
        </pattern>
      </defs>
      <rect x="8" y="8" width={W - 16} height={H - 16} rx="16" fill={PLOT} stroke={GRID} />
      {guides !== false && <rect x="8" y="8" width={W - 16} height={H - 16} rx="16" fill={`url(#vfgeo-${uid})`} opacity=".7" />}
      {polyEls.map((p, i) => (
        <g key={`pg${i}`}>
          <polygon points={p.scr.map((q) => q.join(',')).join(' ')} fill={p.fill} fillOpacity=".16" stroke={p.stroke} strokeWidth="2.2" strokeLinejoin="round" />
          {p.sides.map((s) => <text key={s.key} x={s.x} y={s.y} textAnchor="middle" className="vf-label" fill={p.stroke} {...HALO}>{s.text}</text>)}
          {p.angs.map((a) => (
            <g key={a.key}>
              <path d={a.d} fill="none" stroke={p.stroke} strokeWidth="2" strokeLinecap="round" />
              <text x={cxOf(a.lx)} y={cyOf(a.ly)} textAnchor="middle" className="vf-arc-label" fill={p.stroke} {...HALO}>{fmt(a.deg, 1)}°</text>
            </g>
          ))}
          {p.area && <text x={p.area.x} y={p.area.y} textAnchor="middle" className="vf-label" fill={p.stroke} {...HALO}>{p.area.text}</text>}
        </g>
      ))}
      {circles.map((c, i) => {
        const cx = sx(c.cx), cy = sy(c.cy), r = c.r * scale;
        const col = colorOf(c.stroke, 'primary');
        const ex = cx + r * Math.cos(-Math.PI / 4), ey = cy + r * Math.sin(-Math.PI / 4);
        const ux = (ex - cx) / (r || 1), uy = (ey - cy) / (r || 1);
        let lx = ex + ux * 8, ly = ey + uy * 8;
        let anchor = ux >= 0 ? 'start' : 'end';
        if (anchor === 'start' && lx > W - 84) { anchor = 'end'; lx = ex - ux * 8; }
        if (anchor === 'end' && lx < 84) { anchor = 'start'; lx = ex + ux * 8; }
        // Keep the area label outside the circle (below, or above when there is no room) so it never sits on the centre.
        const below = cy + r + 22;
        const areaY = below > H - 18 ? cy - r - 14 : below;
        return (
          <g key={`c${i}`}>
            <circle cx={cx} cy={cy} r={r} fill={colorOf(c.fill, 'primary')} fillOpacity=".12" stroke={col} strokeWidth="2.2" />
            <line x1={cx} y1={cy} x2={ex} y2={ey} stroke={col} strokeWidth="2" strokeDasharray="6 5" />
            <circle cx={cx} cy={cy} r="4" fill={col} />
            <text x={clamp(lx, 20, W - 20)} y={cyOf(ly)} textAnchor={anchor} className="vf-label" fill={col} {...HALO}>{c.label ? `${c.label} = ${fmt(c.r, 2)}` : `r = ${fmt(c.r, 2)}`}</text>
            {c.showArea && <text x={cxOf(cx)} y={cyOf(areaY)} textAnchor="middle" className="vf-label" fill={col} {...HALO}>面积 {fmt(Math.PI * c.r * c.r, 2)}</text>}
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
            {sg.label && <text x={cxOf(mx + nx * 18)} y={cyOf(my + ny * 18 + 4)} textAnchor="middle" className="vf-label" fill={col} {...HALO}>{sg.label}</text>}
          </g>
        );
      })}
      {angles.map((a, i) => {
        const arc = angleMark(sx(a.at.x), sy(a.at.y), sx(a.from.x), sy(a.from.y), sx(a.to.x), sy(a.to.y), 18);
        if (!arc) return null;
        const col = colorOf(a.color, 'accent');
        return (
          <g key={`a${i}`}>
            <path d={arc.d} fill="none" stroke={col} strokeWidth="2.2" strokeLinecap="round" />
            <text x={cxOf(arc.lx)} y={cyOf(arc.ly)} textAnchor="middle" className="vf-arc-label" fill={col} {...HALO}>{a.label || `${fmt(arc.deg, 1)}°`}</text>
          </g>
        );
      })}
      {Object.entries(pts).map(([id, p]) => {
        const px = sx(p.x), py = sy(p.y);
        const dx = px - gcx, dy = py - gcy; const dl = Math.hypot(dx, dy) || 1;
        const isCenter = circleCenters.has(id);
        // Circle centres sit among radius/area labels; park their name below-right, away from the radius line.
        const lx = isCenter ? px + 15 : px + (dx / dl) * 19;
        const ly = isCenter ? py + 18 : py + (dy / dl) * 19 + 5;
        return (
          <g key={`p${id}`}>
            <g className="vf-move" style={{ transform: `translate(${px}px, ${py}px)` }}>
              <circle r="10" fill={INK} fillOpacity=".1" />
              <circle r="5" fill={INK} stroke={PLOT} strokeWidth="2" />
            </g>
            <g className="vf-move" style={{ transform: `translate(${cxOf(lx)}px, ${cyOf(ly)}px)` }}>
              <text x="0" y="0" textAnchor={isCenter ? 'start' : 'middle'} dominantBaseline="middle" className="vf-point-label" fill={INK} {...HALO}>{p.label}</text>
            </g>
          </g>
        );
      })}
    </svg>
    </div>
    {w < W && <div className="vf-scroll-hint" aria-hidden="true">← 左右滑动看完整图形 →</div>}
    </>
  );
}

/* ---------------- fraction ---------------- */
export function Fraction({ config, values }) {
  const rows = (Array.isArray(config.rows) ? config.rows : []).map((r) => ({ ...r, num: evalExpr(r?.num, values), den: evalExpr(r?.den, values) }))
    .filter((r) => Number.isFinite(r.num) && Number.isFinite(r.den) && r.den >= 1)
    .slice(0, 8);
  return (
    <div className="vf-fracs">
      {rows.map((r, i) => {
        const den = Math.min(24, Math.max(1, Math.round(r.den)));
        const denCapped = Math.round(r.den) > 24;
        const num = Math.max(0, r.num);
        const whole = Math.floor(num / den);
        const rem = Math.round(num - whole * den);
        const maxWhole = 6;
        const bars = [];
        for (let w = 0; w < Math.min(whole, maxWhole); w++) bars.push(den);
        if (rem > 0 || whole === 0) bars.push(rem);
        const more = Math.max(0, whole - maxWhole);
        const col = colorOf(r.color, ['primary', 'accent', 'blue', 'green', 'amber'][i % 5]);
        const numeric = `${fmt(r.num, 2)}/${den}`;
        const sameLabel = r.label && String(r.label).replace(/\s+/g, '') === numeric;
        return (
          <div className="vf-frac-row" key={i}>
            <div className="vf-frac-label">
              <span className="vf-frac-stack" aria-hidden="true"><b>{fmt(r.num, 2)}</b><i /><span>{den}</span></span>
              {r.label && !sameLabel && <span className="vf-frac-name">{r.label}</span>}
            </div>
            <div className="vf-frac-bars" aria-hidden="true">
              {bars.map((filled, j) => (
                <div className="vf-frac-bar" key={j}>
                  {Array.from({ length: den }).map((_, k) => (
                    <span key={k} className={`vf-frac-cell ${k < filled ? 'on' : ''}`} style={k < filled ? { background: col } : undefined} />
                  ))}
                </div>
              ))}
              {more > 0 && <div className="vf-frac-more">还有 {more} 个整体未画出</div>}
            </div>
            <div className="vf-frac-val" style={{ color: col }}>{numeric}</div>
            <span className="sr-only">
              {`${r.label || numeric}：把整体平均分成 ${den} 份，涂色 ${fmt(num, 2)} 份${denCapped ? '；分母超过 24，只画出前 24 份' : ''}${more > 0 ? `；另有 ${more} 个整体未画出` : ''}。`}
            </span>
          </div>
        );
      })}
      {config.unit && <div className="vf-frac-unit">{config.unit}</div>}
    </div>
  );
}

/* ---------------- timeline ---------------- */
export function Timeline({ config }) {
  const events = Array.isArray(config.events) ? config.events : [];
  return (
    <ol className="vf-timeline" aria-label={config.aria || '时间轴'}>
      {events.map((e, i) => (
        <li className="vf-tl-item" key={i}>
          <div className="vf-tl-time">{e.time}</div>
          <div className="vf-tl-rail" aria-hidden="true"><span className="vf-tl-dot" /></div>
          <div className="vf-tl-card">
            <div className="vf-tl-title">{e.title}</div>
            {e.detail && <div className="vf-tl-detail">{e.detail}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}

/* ---------------- circuit ---------------- */
export function Circuit({ config, values, w, guides = true }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const type = config.type === 'parallel' ? 'parallel' : 'series';
  const U = evalExpr(config.battery, values);
  const resistors = (Array.isArray(config.resistors) ? config.resistors : []).map((r, i) => ({ ...r, v: evalExpr(r?.value, values), color: colorOf(r?.color, ['primary', 'accent', 'blue', 'green'][i % 4]) }));
  const W = Math.max(260, w), H = 280;
  const L = 56, R = W - 36, T = 66, B = H - 56;
  const wire = AXIS;
  const resBox = (x, y, r, i, bw) => (
    <g key={`r${i}`}>
      <rect x={x - bw / 2} y={y - 18} width={bw} height="36" rx="9" fill={PLOT} stroke={r.color} strokeWidth="2.4" />
      <text x={x} y={y + 5} textAnchor="middle" className="vf-label" fill={r.color}>{r.label || `R${i + 1}`}</text>
      {Number.isFinite(r.v) && <text x={x} y={y - 27} textAnchor="middle" className="vf-label" fill={r.color} {...HALO}>{fmt(r.v, 2)}Ω</text>}
    </g>
  );
  const midY = (T + B) / 2;
  const battery = (
    <g>
      <line x1={L - 18} y1={midY - 7} x2={L + 18} y2={midY - 7} stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <line x1={L - 9} y1={midY + 7} x2={L + 9} y2={midY + 7} stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <line x1={L} y1={T} x2={L} y2={midY - 7} stroke={wire} strokeWidth="2.4" />
      <line x1={L} y1={midY + 7} x2={L} y2={B} stroke={wire} strokeWidth="2.4" />
      <text x={L + 26} y={midY + 5} textAnchor="start" className="vf-label" fill={INK}>{Number.isFinite(U) ? `U = ${fmt(U, 2)}V` : 'U'}</text>
    </g>
  );
  const bg = (
    <>
      <defs>
        <pattern id={`vfc-${uid}`} width="28" height="28" patternUnits="userSpaceOnUse">
          <path d="M 28 0 L 0 0 0 28" fill="none" stroke={GRID} strokeWidth=".8" />
        </pattern>
      </defs>
      <rect x="10" y="10" width={W - 20} height={H - 20} rx="16" fill={PLOT} stroke={GRID} />
      {guides !== false && <rect x="10" y="10" width={W - 20} height={H - 20} rx="16" fill={`url(#vfc-${uid})`} opacity=".7" />}
      <text x="26" y="36" className="vf-svg-note">{type === 'parallel' ? '并联电路' : '串联电路'}</text>
    </>
  );
  if (type === 'series') {
    const n = Math.max(1, resistors.length);
    const span = R - L - 60;
    const bw = Math.min(80, Math.max(50, span / n - 12));
    return (
      <svg className="vf-svg vf-circuit" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
        {bg}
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
    <svg className="vf-svg vf-circuit" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
      {bg}
      <line x1={L} y1={T} x2={x0} y2={T} stroke={wire} strokeWidth="2.4" />
      <line x1={L} y1={B} x2={x0} y2={B} stroke={wire} strokeWidth="2.4" />
      <line x1={x0} y1={T} x2={x0} y2={B} stroke={wire} strokeWidth="2.4" />
      <line x1={R} y1={y1} x2={R} y2={y2} stroke={wire} strokeWidth="2.4" />
      <line x1={x0} y1={y1} x2={R} y2={y1} stroke={wire} strokeWidth="2.4" />
      <line x1={x0} y1={y2} x2={R} y2={y2} stroke={wire} strokeWidth="2.4" />
      {[[x0, y1], [x0, y2], [R, y1], [R, y2]].map(([jx, jy], i) => <circle key={i} cx={jx} cy={jy} r="3.2" fill={wire} />)}
      {groups[0].map((r, i) => resBox((x0 + R) / 2, y1, r, i, bw))}
      {groups[1].map((r, i) => resBox((x0 + R) / 2, y2, r, 10 + i, bw))}
      {battery}
    </svg>
  );
}

/* ---------------- lever ---------------- */
export function Lever({ config, values, w }) {
  const beam = Number.isFinite(Number(config.beam)) && Number(config.beam) > 0 ? Number(config.beam) : 10;
  const f = evalExpr(config.fulcrum, values);
  const side = (arr) => (Array.isArray(arr) ? arr : []).map((x) => ({ ...x, wv: evalExpr(x?.weight, values), d: evalExpr(x?.distance, values) })).filter((x) => Number.isFinite(x.wv) && Number.isFinite(x.d));
  const left = side(config.left), right = side(config.right);
  if (!Number.isFinite(f)) return <div className="vf-empty">杠杆数据不完整</div>;
  const maxL = Math.max(0, ...left.map((x) => x.d)), maxR = Math.max(0, ...right.map((x) => x.d));
  const lo = Math.min(0, f - maxL), hi = Math.max(beam, f + maxR);
  const W = Math.max(240, w), H = 264, pad = 38, beamY = 104;
  const sx = (v) => pad + ((v - lo) / Math.max(hi - lo, 1e-6)) * (W - pad * 2);
  const fx = sx(f);
  const torqueL = left.reduce((s, x) => s + x.wv * x.d, 0), torqueR = right.reduce((s, x) => s + x.wv * x.d, 0);
  const tilt = clamp((torqueL - torqueR) / Math.max(Math.abs(torqueL), Math.abs(torqueR), 1e-9), -1, 1) * 0.15;
  const beamYAt = (x) => beamY - (x - fx) * Math.tan(tilt);
  const weights = [
    ...left.map((x, i) => ({ ...x, x: sx(f - x.d), side: 'left', i })),
    ...right.map((x, i) => ({ ...x, x: sx(f + x.d), side: 'right', i })),
  ];
  const state = Math.abs(torqueL - torqueR) < 1e-6 ? '平衡' : torqueL > torqueR ? '左侧下沉' : '右侧下沉';
  return (
    <svg className="vf-svg vf-lever" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
      <text x={W / 2} y="26" textAnchor="middle" className="vf-lever-state">{state}</text>
      <line x1={sx(lo)} y1={beamYAt(sx(lo))} x2={sx(hi)} y2={beamYAt(sx(hi))} stroke={INK} strokeWidth="5" strokeLinecap="round" />
      <polygon points={`${fx},${beamY} ${fx - 16},${beamY + 32} ${fx + 16},${beamY + 32}`} fill={INK} />
      <line x1={fx - 30} y1={beamY + 32} x2={fx + 30} y2={beamY + 32} stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
      <text x={fx} y={beamY + 50} textAnchor="middle" className="vf-tick">支点</text>
      {weights.map((x, k) => {
        const col = colorOf(x.color, x.side === 'left' ? 'primary' : 'accent');
        const y = beamYAt(x.x);
        const mid = (x.x + fx) / 2;
        return (
          <g key={k}>
            <line x1={x.x} y1={y} x2={x.x} y2={y + 24} stroke={AXIS} strokeWidth="2" />
            <rect x={x.x - 38} y={y + 24} width="76" height="34" rx="9" fill={col} />
            <text x={x.x} y={y + 46} textAnchor="middle" className="vf-weight-label" fill={inkOn(col)}>{`${x.label || 'F'} ${fmt(x.wv, 2)}`}</text>
            <g className="vf-move" style={{ transform: `translate(${mid}px, ${beamYAt(mid) - 10}px)` }}>
              <text x="0" y="0" textAnchor="middle" className="vf-label" fill={MUTED} {...HALO}>{fmt(x.d, 2)}</text>
            </g>
          </g>
        );
      })}
      <text x={pad} y={H - 14} textAnchor="start" className="vf-tick">左侧力矩 {fmt(torqueL, 2)}</text>
      <text x={W - pad} y={H - 14} textAnchor="end" className="vf-tick">右侧力矩 {fmt(torqueR, 2)}</text>
    </svg>
  );
}

/* ---------------- chart ---------------- */
const PALETTE = ['primary', 'accent', 'blue', 'green', 'amber', 'violet'];
export function Chart({ config, values, w, guides = true }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const type = ['bar', 'line', 'pie'].includes(config.type) ? config.type : 'bar';
  const labels = (Array.isArray(config.labels) ? config.labels : []).map(String);
  const vals = (Array.isArray(config.values) ? config.values : []).map((v) => evalExpr(v, values));
  const data = [];
  for (let i = 0; i < Math.min(labels.length, vals.length); i++) if (Number.isFinite(vals[i])) data.push({ label: labels[i], v: vals[i], color: config.colors?.[i] });
  if (!data.length) return <div className="vf-empty">图表数据不完整</div>;
  const unit = config.unit || '';
  const W = Math.max(260, w);
  if (type === 'pie') {
    const H = Math.round(clamp(W * 0.72, 250, 360));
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
        <svg className="vf-svg vf-pie" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
          {slices.map((s, i) => (
            <g key={i}>
              <path className="vf-pie-slice" d={s.path} fill={s.color} fillOpacity=".94" stroke={PLOT} strokeWidth="2.5" />
              {s.pct >= 6 && <text x={s.lx} y={s.ly + 5} textAnchor="middle" className="vf-label" fill={inkOn(s.color)}>{s.pct}%</text>}
            </g>
          ))}
        </svg>
        <ul className="vf-legend">
          {slices.map((s, i) => (
            <li key={i}><span className="vf-legend-dot" style={{ background: s.color }} aria-hidden="true" />{s.label}<b>{fmt(s.v, 2)}{unit}</b><em>{s.pct}%</em></li>
          ))}
        </ul>
      </div>
    );
  }
  const rotate = data.length > 6 || labels.some((l) => l.length > 5);
  const L = 48, R = 18, T = 34, B = rotate ? 66 : 44;
  const H = 330;
  const plotW = W - L - R, plotH = H - T - B;
  const maxData = Math.max(...data.map((d) => d.v));
  const minData = Math.min(...data.map((d) => d.v));
  const hi = Math.max(maxData, 0) > 0 ? Math.max(maxData, 0) * 1.15 : Math.max(1, minData);
  const lo = Math.min(0, minData);
  const span = (hi - lo) || 1;
  const y = (v) => T + plotH - ((v - lo) / span) * plotH;
  const slot = plotW / data.length;
  const xc = (i) => L + slot * (i + 0.5);
  const ticks = niceTicks(lo, hi, 5);
  const lineCol = colorOf(config.color, 'primary');
  const pts = data.map((d, i) => [xc(i), y(d.v)]);
  const lineD = pts.map(([px, py], i) => `${i ? 'L' : 'M'} ${px.toFixed(1)} ${py.toFixed(1)}`).join(' ');
  const areaD = `${lineD} L ${pts[pts.length - 1][0].toFixed(1)} ${y(0).toFixed(1)} L ${pts[0][0].toFixed(1)} ${y(0).toFixed(1)} Z`;
  return (
    <svg className="vf-svg vf-chart-svg" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`vfg-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={lineCol} stopOpacity=".22" />
          <stop offset="100%" stopColor={lineCol} stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x={L} y={T} width={plotW} height={plotH} rx="10" fill={PLOT} stroke={GRID} />
      {guides !== false && ticks.map((t, i) => (
        <line key={`g${i}`} x1={L} y1={y(t)} x2={W - R} y2={y(t)} stroke={GRID} strokeWidth="1" />
      ))}
      {ticks.map((t, i) => <text key={`t${i}`} x={L - 9} y={y(t) + 4} textAnchor="end" className="vf-tick">{t}</text>)}
      <line x1={L} y1={T} x2={L} y2={H - B} stroke={AXIS} strokeWidth="1.6" />
      <line x1={L} y1={y(lo)} x2={W - R} y2={y(lo)} stroke={AXIS} strokeWidth="1.6" />
      {lo < 0 && hi > 0 && <line x1={L} y1={y(0)} x2={W - R} y2={y(0)} stroke={AXIS} strokeWidth="1.2" strokeDasharray="4 4" />}
      {type === 'bar' && data.map((d, i) => {
        const bw = Math.min(56, slot * 0.52);
        const y0 = y(Math.max(0, d.v)), y1 = y(Math.min(0, d.v));
        const top = Math.min(y0, y1);
        const col = colorOf(d.color, PALETTE[i % PALETTE.length]);
        return (
          <g key={i}>
            <rect x={xc(i) - bw / 2} y={top} width={bw} height={Math.max(2, Math.abs(y1 - y0))} rx={Math.min(8, bw / 2)} fill={col} fillOpacity=".92" className="vf-bar-rect" />
            <text x={clamp(xc(i), L + 22, W - R - 22)} y={d.v >= 0 ? Math.max(T + 12, y0 - 9) : Math.min(H - B - 6, y1 + 17)} textAnchor="middle" className="vf-label" fill={INK} {...HALO}>{fmt(d.v, 2)}{unit}</text>
            <text x={xc(i)} y={H - B + (rotate ? 18 : 20)} textAnchor={rotate ? 'end' : 'middle'} transform={rotate ? `rotate(-30 ${xc(i)} ${H - B + 18})` : undefined} className="vf-tick">{d.label}</text>
          </g>
        );
      })}
      {type === 'line' && (
        <>
          <path d={areaD} fill={`url(#vfg-${uid})`} />
          <path className="vf-line" d={lineD} fill="none" stroke={lineCol} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
          {data.map((d, i) => (
            <g key={i}>
              <g className="vf-move" style={{ transform: `translate(${xc(i)}px, ${y(d.v)}px)` }}>
                <circle r="5.5" fill={lineCol} stroke={PLOT} strokeWidth="2" />
              </g>
              <g className="vf-move" style={{ transform: `translate(${clamp(xc(i), L + 22, W - R - 22)}px, ${Math.max(T + 12, y(d.v) - 12)}px)` }}>
                <text x="0" y="0" textAnchor="middle" className="vf-label" fill={lineCol} {...HALO}>{fmt(d.v, 2)}{unit}</text>
              </g>
              <text x={xc(i)} y={H - B + (rotate ? 18 : 20)} textAnchor={rotate ? 'end' : 'middle'} transform={rotate ? `rotate(-30 ${xc(i)} ${H - B + 18})` : undefined} className="vf-tick">{d.label}</text>
            </g>
          ))}
        </>
      )}
    </svg>
  );
}

/* ---------------- particles ---------------- */
// Pastel atom discs + fixed dark ink read well on both light and dark stages.
const ELEMENT_STYLE = {
  H: { bg: '#d7e7f0', ink: '#14313f' }, O: { bg: '#f8c9bc', ink: '#5a1e10' }, C: { bg: '#d9dde3', ink: '#1b1f26' },
  N: { bg: '#c9d6f7', ink: '#16295e' }, Cl: { bg: '#c4ead0', ink: '#0f3a20' }, Na: { bg: '#f6d7a8', ink: '#4a3204' },
  S: { bg: '#f2e3a0', ink: '#4a3a04' }, Fe: { bg: '#e3cdf2', ink: '#3b1a52' }, Ca: { bg: '#d9d2f5', ink: '#2f2257' },
  Mg: { bg: '#c4ead0', ink: '#0f3a20' }, Cu: { bg: '#f6d7a8', ink: '#4a3204' }, P: { bg: '#f8c9bc', ink: '#5a1e10' },
  K: { bg: '#e3cdf2', ink: '#3b1a52' }, Zn: { bg: '#d9dde3', ink: '#1b1f26' },
  __default: { bg: '#d9dde3', ink: '#1b1f26' },
};
const atomStyle = (el) => ELEMENT_STYLE[el] || ELEMENT_STYLE.__default;
const MAX_ATOMS = 24;
const MAX_MOLECULES = 6;

export function Particles({ config, values }) {
  const rows = (Array.isArray(config.rows) ? config.rows : []).map((r) => ({
    label: r?.label || '',
    molecules: (Array.isArray(r?.molecules) ? r.molecules : []).map((m) => {
      // coefficient = how many copies of this molecule; atoms[].count = atoms inside one molecule.
      const rawCoeff = Math.round(evalExpr(m?.coefficient ?? 1, values));
      const actualCoeff = Number.isFinite(rawCoeff) ? Math.max(1, rawCoeff) : 1;
      const coeff = Math.min(actualCoeff, MAX_MOLECULES);
      const rawAtoms = (Array.isArray(m?.atoms) ? m.atoms : []).map((a) => {
        const raw = Math.round(evalExpr(a?.count ?? 1, values));
        return { el: String(a?.el || '?'), raw: Number.isFinite(raw) ? Math.max(0, raw) : 0 };
      }).filter((a) => a.raw > 0);
      const perTotal = rawAtoms.reduce((s, a) => s + a.raw, 0);
      const rawTotal = perTotal * actualCoeff;
      const copies = [];
      let left = MAX_ATOMS;
      for (let c = 0; c < coeff; c++) {
        const list = [];
        rawAtoms.forEach((a) => { for (let k = 0; k < a.raw && left > 0; k++) { list.push(a.el); left -= 1; } });
        copies.push(list);
      }
      const shown = copies.reduce((s, list) => s + list.length, 0);
      return { name: m?.name || '', rawAtoms, perTotal, rawTotal, actualCoeff, coeff, copies, overflow: Math.max(0, rawTotal - shown) };
    }),
  }));
  return (
    <div className="vf-particles" role="list" aria-label={config.aria || '微观粒子示意图'}>
      {rows.map((r, i) => (
        <div className="vf-part-row" key={i} role="listitem">
          <div className="vf-part-label">{r.label}</div>
          <div className="vf-part-mols">
            {r.molecules.map((m, j) => {
              const cut = m.overflow > 0 || m.actualCoeff > m.coeff;
              const atomText = m.rawAtoms.map((a) => `${a.raw} 个 ${a.el} 原子`).join('，') || '无原子';
              return (
                <React.Fragment key={j}>
                  {j > 0 && <span className="vf-part-plus" aria-hidden="true">+</span>}
                  <div className="vf-part-group">
                    {m.copies.map((atoms, ci) => (
                      <div className="vf-part-mol" key={ci}>
                        <div className="vf-part-atoms" aria-hidden="true">
                          {atoms.map((el, k) => {
                            const st = atomStyle(el);
                            return <span key={k} className="vf-part-atom" style={{ background: st.bg, color: st.ink }} title={`${el} 原子`}>{el}</span>;
                          })}
                          {ci === m.copies.length - 1 && m.overflow > 0 && <span className="vf-part-more">+{m.overflow}</span>}
                        </div>
                        <div className="vf-part-name">{m.name}</div>
                      </div>
                    ))}
                    <span className="sr-only">
                      {`${m.actualCoeff} 个 ${m.name || '分子'}，每个含 ${atomText}`}
                      {cut ? `；图中只画出 ${m.coeff} 个分子、前 ${MAX_ATOMS} 个原子` : ''}
                      {'。'}
                    </span>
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
export function Forces({ config, values, w, guides = true }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const forces = (Array.isArray(config.forces) ? config.forces : []).map((f, i) => ({ ...f, v: evalExpr(f?.value, values), ang: Number(f?.angle) || 0, color: colorOf(f?.color, ['accent', 'blue', 'green', 'violet', 'amber'][i % 5]) })).filter((f) => Number.isFinite(f.v));
  const W = Math.max(240, w);
  const boxW = 104, boxH = 64;
  const maxV = Math.max(...forces.map((f) => Math.abs(f.v)), 1e-9);
  const len = (v) => 28 + (Math.abs(v) / maxV) * 92;
  const maxLen = forces.length ? Math.max(...forces.map((f) => len(f.v))) : 60;
  const H = boxH + 2 * (maxLen + 44);
  const cx = W / 2, cy = H / 2;
  return (
    <svg className="vf-svg vf-forces" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
      <defs>
        <pattern id={`vff-${uid}`} width="28" height="28" patternUnits="userSpaceOnUse">
          <path d="M 28 0 L 0 0 0 28" fill="none" stroke={GRID} strokeWidth=".8" />
        </pattern>
      </defs>
      <rect x="8" y="8" width={W - 16} height={H - 16} rx="16" fill={PLOT} stroke={GRID} />
      {guides !== false && <rect x="8" y="8" width={W - 16} height={H - 16} rx="16" fill={`url(#vff-${uid})`} opacity=".7" />}
      {guides !== false && <line x1={cx} y1={14} x2={cx} y2={H - 14} stroke={GUIDE} strokeWidth="1" strokeDasharray="3 6" />}
      {guides !== false && <line x1={14} y1={cy} x2={W - 14} y2={cy} stroke={GUIDE} strokeWidth="1" strokeDasharray="3 6" />}
      <rect x={cx - boxW / 2} y={cy - boxH / 2} width={boxW} height={boxH} rx="12" fill={PLOT} stroke={INK} strokeWidth="2.4" />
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
            <text x={clamp(lx, 8, W - 8)} y={clamp(ly, 14, H - 8)} textAnchor={anchor} className="vf-label" fill={INK} {...HALO}>{f.label ? `${f.label} ${fmt(f.v, 2)}` : fmt(f.v, 2)}</text>
          </g>
        );
      })}
    </svg>
  );
}

/* ---------------- place_value ---------------- */
export function PlaceValue({ config, values }) {
  const places = (Array.isArray(config.places) ? config.places : []).map(String);
  const digits = (Array.isArray(config.digits) ? config.digits : []).map((d) => evalExpr(d, values));
  const total = Math.min(places.length, digits.length);
  const n = Math.min(total, 8);
  const rows = [];
  for (let i = 0; i < n; i++) {
    const d = Math.round(digits[i]);
    const unit = Math.pow(10, n - 1 - i);
    rows.push({ place: places[i], d, unit, value: d * unit });
  }
  if (!rows.length) return <div className="vf-empty">数位数据不完整</div>;
  return (
    <div className="vf-place">
      <div className="vf-scroll-x" tabIndex={0} role="region" aria-label="数位表图，可横向滚动">
        <div className="vf-place-grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(72px, 1fr))` }} aria-hidden="true">
          {rows.map((r, i) => <div className="vf-place-head" key={`h${i}`}>{r.place}</div>)}
          {rows.map((r, i) => <div className={`vf-place-digit ${r.d === 0 ? 'is-zero' : ''}`} key={`d${i}`}>{r.d}</div>)}
          {rows.map((r, i) => <div className="vf-place-val" key={`v${i}`}><span>{r.d} × {r.unit}</span><b>= {r.value}</b></div>)}
        </div>
      </div>
      <div className="vf-place-sum" aria-hidden="true">{rows.map((r) => r.value).join(' + ')} = {rows.reduce((s, r) => s + r.value, 0)}</div>
      {total > n && <div className="vf-place-more">数位较多，只画出前 8 位</div>}
    </div>
  );
}

/* ---------------- vertical ---------------- */
export function Vertical({ config, values }) {
  const op = ['+', '-', '×'].includes(config.op) ? config.op : '+';
  const a = Math.round(evalExpr(config.a, values)), b = Math.round(evalExpr(config.b, values));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return <div className="vf-empty">竖式数据不完整</div>;
  const res = op === '+' ? a + b : op === '-' ? a - b : a * b;
  const sa = String(Math.abs(a)), sb = String(Math.abs(b));
  if (a < 0 || b < 0 || sa.length > 8 || sb.length > 8) {
    return <div className="vf-empty">竖式仅支持非负整数（最多 8 位）：{a} {op} {b} = {res}</div>;
  }
  const negative = res < 0;
  const sr = String(Math.abs(res));
  const cols = Math.max(sa.length, sb.length, sr.length) + 1;
  const cells = (s, lead = '') => {
    const arr = new Array(cols).fill('');
    const ds = [...s];
    ds.forEach((d, i) => { arr[cols - ds.length + i] = d; });
    if (lead) arr[cols - ds.length - 1] = lead;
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
    rows.push({ kind: 'res', cells: cells(sr, negative ? '-' : '') });
  } else {
    rows.push({ kind: 'num', cells: cells(sa) });
    rows.push({ kind: 'num', cells: cells(sb, '×') });
    rows.push({ kind: 'line' });
    const ds = [...sb].reverse().map(Number);
    if (ds.length > 1) {
      ds.forEach((d, i) => {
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
    <div className="vf-vertical">
      <div className="vf-scroll-x" tabIndex={0} role="region" aria-label="竖式图，可横向滚动">
        <div className="vf-vgrid" style={{ '--cols': cols }} aria-hidden="true">
          {rows.map((r, i) => (r.kind === 'line'
            ? <div className="vf-vline" key={i} />
            : r.cells.map((ch, j) => (
              <span key={`${i}-${j}`} className={`vf-vcell ${r.kind === 'carry' ? 'vf-vcarry' : ''} ${r.kind === 'res' ? 'vf-vres' : ''} ${ch === '+' || ch === '-' || ch === '×' ? 'vf-vop' : ''}`}>{ch}</span>
            ))))}
        </div>
      </div>
    </div>
  );
}

export const TOOL_COMPONENTS = {
  number_line: NumberLine, coordinate_plane: CoordinatePlane, bar_model: BarModel, cycle_flow: CycleFlow,
  comparison: Comparison, text_steps: TextSteps, geometry: Geometry, fraction: Fraction, timeline: Timeline,
  circuit: Circuit, lever: Lever, chart: Chart, particles: Particles, forces: Forces, place_value: PlaceValue, vertical: Vertical,
};

export const GUIDE_TOOLS = new Set(['coordinate_plane', 'geometry', 'chart', 'circuit', 'forces']);

export const TOOL_META = {
  number_line: { label: '数轴', hint: '拖动滑块，看点怎样在数轴上移动' },
  coordinate_plane: { label: '坐标系', hint: '拖动滑块，观察点与曲线怎样一起变化' },
  bar_model: { label: '条形模型', hint: '拖动滑块，比较每一段有多长' },
  cycle_flow: { label: '过程图', hint: '按顺序读一读每一步' },
  comparison: { label: '对比图', hint: '左右对照，找出相同和不同' },
  text_steps: { label: '文字讲解', hint: '一步一步读下来' },
  geometry: { label: '平面几何', hint: '拖动滑块，观察边长、角度和面积' },
  fraction: { label: '分数条', hint: '拖动滑块，看看涂色部分怎样变化' },
  timeline: { label: '时间轴', hint: '沿着时间顺序读一读' },
  circuit: { label: '电路图', hint: '拖动滑块，改变电源或电阻' },
  lever: { label: '杠杆', hint: '拖动滑块，看看杠杆还平不平衡' },
  chart: { label: '统计图', hint: '拖动滑块，比较数据的变化' },
  particles: { label: '微观粒子', hint: '拖动滑块，观察分子和原子的数量' },
  forces: { label: '受力分析', hint: '拖动滑块，观察力的大小和方向' },
  place_value: { label: '数位表', hint: '拖动滑块，观察每一位表示多少' },
  vertical: { label: '竖式', hint: '拖动滑块，观察进位与结果' },
};
