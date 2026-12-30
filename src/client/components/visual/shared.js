// Shared, dependency-free helpers for the declarative visual toolkit.
// Everything here is pure so it can be reused by both the renderers and the text summaries.
import { fmtNum } from '../../lib/expr.js';

export const COLORS = {
  primary: 'var(--primary)', accent: 'var(--accent)', blue: 'var(--info)', green: 'var(--ok)',
  amber: 'var(--warn)', red: 'var(--bad)', violet: 'var(--violet)', ink: 'var(--ink)', muted: 'var(--muted)',
};

export const colorOf = (c, fallback = 'primary') => (
  COLORS[c] || (typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : COLORS[fallback])
);

export const INK = 'var(--ink)';
export const MUTED = 'var(--muted)';
export const PAPER = 'var(--vf-paper)';
export const PLOT = 'var(--vf-plot)';
export const GRID = 'var(--vf-grid)';
export const AXIS = 'var(--vf-axis)';
export const GUIDE = 'var(--vf-guide)';

export const fmt = (v, d = 2) => fmtNum(v, d);
export const num = (v, fallback) => { const n = Number(v); return Number.isFinite(n) ? n : fallback; };
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function niceTicks(min, max, count = 6) {
  const span = max - min;
  if (!(span > 0)) return [min];
  const raw = span / Math.max(2, count);
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / pow;
  const step = (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * pow;
  const out = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-6; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

function hexToRgb(hex) {
  let h = String(hex).replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length < 6) return null;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}
function channel(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }

/** Pick readable text for a coloured fill. Token fills follow the theme; custom hex fills are measured. */
export function inkOn(color) {
  if (typeof color === 'string' && color.startsWith('var(')) return 'var(--on-primary)';
  if (typeof color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(color)) {
    const rgb = hexToRgb(color);
    if (rgb) {
      const lum = 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
      return lum > 0.42 ? '#101318' : '#ffffff';
    }
  }
  return '#ffffff';
}

/**
 * Arc or right-angle marker for an angle at (cx, cy) between rays to (ax, ay) and (bx, by).
 * Returns SVG path data + a label anchor + the measured angle in degrees.
 */
export function angleMark(cx, cy, ax, ay, bx, by, r) {
  const a1 = Math.atan2(ay - cy, ax - cx);
  const a2 = Math.atan2(by - cy, bx - cx);
  let d = a2 - a1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  if (Math.abs(d) < 1e-4) return null;
  const deg = (Math.abs(d) * 180) / Math.PI;
  if (Math.abs(deg - 90) < 0.6) {
    const l1 = Math.hypot(ax - cx, ay - cy) || 1;
    const l2 = Math.hypot(bx - cx, by - cy) || 1;
    const u1x = (ax - cx) / l1, u1y = (ay - cy) / l1;
    const u2x = (bx - cx) / l2, u2y = (by - cy) / l2;
    const p1x = cx + u1x * r, p1y = cy + u1y * r;
    const p2x = cx + u2x * r, p2y = cy + u2y * r;
    const p3x = cx + (u1x + u2x) * r, p3y = cy + (u1y + u2y) * r;
    return {
      d: `M ${p1x.toFixed(1)} ${p1y.toFixed(1)} L ${p3x.toFixed(1)} ${p3y.toFixed(1)} L ${p2x.toFixed(1)} ${p2y.toFixed(1)}`,
      lx: cx + (u1x + u2x) * r * 1.55,
      ly: cy + (u1y + u2y) * r * 1.55,
      deg,
    };
  }
  const x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
  const x2 = cx + r * Math.cos(a2), y2 = cy + r * Math.sin(a2);
  const mid = a1 + d / 2;
  return {
    d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${Math.abs(d) > Math.PI ? 1 : 0} ${d > 0 ? 1 : 0} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
    lx: cx + (r + 18) * Math.cos(mid),
    ly: cy + (r + 18) * Math.sin(mid),
    deg,
  };
}

const NUM_CONST_RE = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)\s*$/;

/**
 * Older place_value lessons can carry constant digits (e.g. ["2","3","4","5","6"])
 * while their controls/readouts are live. Bind those constants to the matching
 * controls for rendering so the stage moves with the sliders without rewriting
 * the stored lesson. New lessons are validated to bind digits at generation time.
 */
export function bindPlaceValueDigits(config, controls) {
  if (!config || !Array.isArray(config.digits) || !Array.isArray(controls) || !controls.length) return config;
  const places = Array.isArray(config.places) ? config.places.map(String) : [];
  const digits = config.digits.map((d) => (typeof d === 'number' ? String(d) : String(d ?? '')));
  const isConst = (d) => NUM_CONST_RE.test(d);
  const used = new Set();
  let changed = false;
  let anyDynamic = false;
  const next = digits.map((d, i) => {
    if (!isConst(d)) { anyDynamic = true; return d; }
    const place = places[i] || '';
    const match = controls.find((c) => c && c.id && !used.has(c.id) && place && String(c.label || '').includes(place));
    if (match) { used.add(match.id); changed = true; return match.id; }
    return d;
  });
  if (!changed && !anyDynamic) {
    // No labels matched: a place_value with only numeric digits and controls is a digit lesson.
    const mapped = digits.map((d, i) => {
      if (!isConst(d)) return d;
      const c = controls[i];
      if (!c || !c.id || used.has(c.id)) return d;
      used.add(c.id);
      changed = true;
      return c.id;
    });
    if (changed) return { ...config, digits: mapped };
  }
  return changed ? { ...config, digits: next } : config;
}

/**
 * Older vertical lessons can also freeze the stage: config.a/b are constants
 * (e.g. "35"/"27") while the a/b controls and readouts are live. Bind constant
 * operands to the matching control (by id first, then in order) for rendering.
 */
export function bindVerticalInputs(config, controls) {
  if (!config || !Array.isArray(controls) || !controls.length) return config;
  const isConst = (v) => typeof v === 'number' || NUM_CONST_RE.test(String(v ?? ''));
  const next = { ...config };
  const used = new Set();
  let changed = false;
  for (const key of ['a', 'b']) {
    if (!isConst(next[key])) continue;
    const byId = controls.find((c) => c && c.id === key && !used.has(c.id));
    const c = byId || controls.find((x) => x && x.id && !used.has(x.id));
    if (!c) continue;
    next[key] = c.id;
    used.add(c.id);
    changed = true;
  }
  return changed ? next : config;
}
