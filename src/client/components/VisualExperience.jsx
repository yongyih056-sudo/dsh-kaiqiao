import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { evalExpr } from '../lib/expr.js';
import { IconPlay, IconPause, IconReset, IconGrid, IconSliders, IconBulb, IconTable } from './Icons.jsx';
import { colorOf, num, clamp, fmt, bindPlaceValueDigits, bindVerticalInputs } from './visual/shared.js';
import { describeVisual } from './visual/describe.js';
import { TOOL_COMPONENTS, GUIDE_TOOLS, TOOL_META } from './visual/tools.jsx';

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

/* Visible "文字说明与数据" disclosure. The summary is also exposed as sr-only text next to the stage. */
function DataDisclosure({ summary, table }) {
  if (!summary && !table) return null;
  return (
    <details className="vf-data">
      <summary>
        <IconTable size={16} />
        <span>文字说明与数据</span>
        {table && <span className="vf-data-count">{table.rows.length} 条</span>}
      </summary>
      <div className="vf-data-body">
        {summary && <p className="vf-data-summary" aria-hidden="true">{summary}</p>}
        {table && (
          <div className="vf-table-wrap" tabIndex={0} role="region" aria-label="数据表，可横向滚动">
            <table className="vf-table">
              <thead>
                <tr>{table.columns.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr>
              </thead>
              <tbody>
                {table.rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((cell, j) => (j === 0
                      ? <th key={j} scope="row">{cell}</th>
                      : <td key={j}>{cell}</td>))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </details>
  );
}

const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function snapToStep(c, value) {
  const min = num(c.min, 0), max = num(c.max, 10), step = num(c.step, 1);
  const v = clamp(Number(value), min, max);
  if (!(step > 0)) return v;
  return clamp(Math.round((v - min) / step) * step + min, min, max);
}

/**
 * One gentle tour per control: current → max → hold → min → hold → current.
 * Continuous values keep the motion smooth even when the slider's step is coarse.
 */
function buildDemoPlan(controls, current) {
  const plan = [];
  const HOLD = 380, MOVE = 600, SWEEP = 1300;
  for (const c of controls) {
    const min = num(c.min, 0), max = num(c.max, 10);
    if (!(max > min)) continue;
    const start = clamp(Number(current?.[c.id] ?? c.value ?? min), min, max);
    const name = c.label || c.id;
    const digits = num(c.digits, 2), unit = c.unit || '';
    if (Math.abs(start - max) > 1e-9) plan.push({ cid: c.id, from: start, to: max, dur: MOVE, label: `调大「${name}」` });
    plan.push({ cid: c.id, from: max, to: max, dur: HOLD, label: `停在最大（${name} = ${fmt(max, digits)}${unit}）` });
    plan.push({ cid: c.id, from: max, to: min, dur: SWEEP, label: `调小「${name}」` });
    plan.push({ cid: c.id, from: min, to: min, dur: HOLD, label: `停在最小（${name} = ${fmt(min, digits)}${unit}）` });
    if (Math.abs(start - min) > 1e-9) plan.push({ cid: c.id, from: min, to: start, dur: MOVE, label: `回到「${name}」初始值` });
  }
  return plan;
}

export default function VisualExperience({ visual, apiRef, onVars }) {
  const controls = Array.isArray(visual?.controls) ? visual.controls : [];
  const makeInit = () => Object.fromEntries(controls.map((c) => [c.id, Number(c.value) || 0]));
  const initial = useMemo(makeInit, [visual]);
  const [vals, setVals] = useState(initial);
  const valsRef = useRef(vals);
  valsRef.current = vals;
  const [stageRef, stageW] = useStageWidth();
  const [playing, setPlaying] = useState(false);
  const [demoActive, setDemoActive] = useState(false);
  const [demoLabel, setDemoLabel] = useState('');
  const [demoCid, setDemoCid] = useState(null);
  const [demoProgress, setDemoProgress] = useState(0);
  const [guides, setGuides] = useState(true);
  const [announce, setAnnounce] = useState('');
  const demoRef = useRef({ raf: 0, active: false, paused: false, plan: [], index: 0, legStart: 0, elapsed: 0, done: 0, total: 0, startVals: null });
  const playActionRef = useRef(null);
  const focusActionRef = useRef(null);
  const controlsRef = useRef(controls);
  controlsRef.current = controls;
  const summaryId = useId();
  const baseId = useId();

  const finishDemo = useCallback(() => {
    const d = demoRef.current;
    cancelAnimationFrame(d.raf);
    const start = d.startVals;
    Object.assign(d, { raf: 0, active: false, paused: false, plan: [], index: 0, legStart: 0, elapsed: 0, done: 0, total: 0, startVals: null });
    if (start) setVals(start);
    setPlaying(false);
    setDemoActive(false);
    setDemoLabel('');
    setDemoCid(null);
    setDemoProgress(0);
    setAnnounce('演示完成');
  }, []);

  const haltDemo = useCallback((message) => {
    const d = demoRef.current;
    cancelAnimationFrame(d.raf);
    Object.assign(d, { raf: 0, active: false, paused: false, plan: [], index: 0, legStart: 0, elapsed: 0, done: 0, total: 0, startVals: null });
    setPlaying(false);
    setDemoActive(false);
    setDemoLabel('');
    setDemoCid(null);
    setDemoProgress(0);
    if (message) setAnnounce(message);
  }, []);

  const runFrame = useCallback((now) => {
    const d = demoRef.current;
    if (!d.active || d.paused) return;
    while (d.index < d.plan.length) {
      const leg = d.plan[d.index];
      const elapsed = now - d.legStart;
      if (elapsed >= leg.dur) {
        setVals((prev) => (prev[leg.cid] === leg.to ? prev : { ...prev, [leg.cid]: leg.to }));
        d.done += leg.dur;
        d.index += 1;
        d.legStart = now;
        if (d.index >= d.plan.length) { finishDemo(); return; }
        setDemoLabel(d.plan[d.index].label);
        setDemoCid(d.plan[d.index].cid);
        continue;
      }
      const t = leg.dur > 0 ? clamp(elapsed / leg.dur, 0, 1) : 1;
      const eased = easeInOutCubic(t);
      const v = leg.from + (leg.to - leg.from) * eased;
      setVals((prev) => (prev[leg.cid] === v ? prev : { ...prev, [leg.cid]: v }));
      setDemoProgress(d.total > 0 ? clamp((d.done + Math.min(elapsed, leg.dur)) / d.total, 0, 1) : 0);
      d.raf = requestAnimationFrame(runFrame);
      return;
    }
    finishDemo();
  }, [finishDemo]);

  const startDemo = useCallback(() => {
    if (!controls.length) return;
    const current = { ...(valsRef.current || {}) };
    const plan = buildDemoPlan(controls, current);
    if (!plan.length) return;
    haltDemo();
    const d = demoRef.current;
    Object.assign(d, {
      active: true, paused: false, plan, index: 0, legStart: performance.now(), elapsed: 0,
      done: 0, total: plan.reduce((sum, leg) => sum + leg.dur, 0), startVals: current,
    });
    setPlaying(true);
    setDemoActive(true);
    setDemoLabel(plan[0].label);
    setDemoCid(plan[0].cid);
    setDemoProgress(0);
    setAnnounce('开始演示');
    d.raf = requestAnimationFrame(runFrame);
  }, [controls, haltDemo, runFrame]);

  const pauseDemo = useCallback(() => {
    const d = demoRef.current;
    if (!d.active || d.paused) return;
    d.paused = true;
    d.elapsed = Math.max(0, performance.now() - d.legStart);
    cancelAnimationFrame(d.raf);
    d.raf = 0;
    setPlaying(false);
    setAnnounce('演示已暂停');
  }, []);

  const resumeDemo = useCallback(() => {
    const d = demoRef.current;
    if (!d.active || !d.paused) return;
    d.paused = false;
    d.legStart = performance.now() - d.elapsed;
    setPlaying(true);
    setAnnounce('继续演示');
    d.raf = requestAnimationFrame(runFrame);
  }, [runFrame]);

  const toggleDemo = useCallback(() => {
    const d = demoRef.current;
    if (d.active) { if (d.paused) resumeDemo(); else pauseDemo(); return; }
    startDemo();
  }, [pauseDemo, resumeDemo, startDemo]);

  const resetVals = useCallback(() => {
    haltDemo('已重置');
    setVals(initial);
  }, [haltDemo, initial]);

  useEffect(() => {
    haltDemo();
    setGuides(true);
    setAnnounce('');
    setVals(initial);
  }, [visual, initial, haltDemo]);

  // A backgrounded tab throttles requestAnimationFrame; pause at the current frame instead of
  // letting the first frame after returning jump through the rest of the tour.
  useEffect(() => {
    const onVisibility = () => {
      const d = demoRef.current;
      if (document.visibilityState === 'hidden' && d.active && !d.paused) pauseDemo();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [pauseDemo]);
  useEffect(() => () => { cancelAnimationFrame(demoRef.current.raf); demoRef.current.raf = 0; }, []);
  useEffect(() => { onVars?.(vals); }, [vals, onVars]);

  playActionRef.current = toggleDemo;
  focusActionRef.current = (ids) => {
    const el = stageRef.current;
    if (!el) return;
    el.focus({ preventScroll: false });
    el.classList.add('is-focus');
    window.setTimeout(() => el.classList.remove('is-focus'), 900);
  };

  useEffect(() => {
    if (!apiRef) return undefined;
    // Only contract controls may be written through the tutor bridge: unknown ids or non-finite numbers
    // would poison the next /ask payload (the server now rejects them with 400).
    const clean = (id, raw) => {
      const c = controlsRef.current.find((x) => x.id === id);
      if (!c) return undefined;
      const n = Number(raw);
      if (!Number.isFinite(n)) return undefined;
      return clamp(n, num(c.min, -Infinity), num(c.max, Infinity));
    };
    apiRef.current = {
      call: (method, ...args) => {
        if (method === 'setVar') {
          const [id, v] = args;
          const n = clean(id, v);
          if (n === undefined) return;
          if (demoRef.current.active) haltDemo('演示已停止，可以自己拖动');
          setVals((prev) => (prev[id] === n ? prev : { ...prev, [id]: n }));
        } else if (method === 'setVars' && args[0]) {
          const nextEntries = Object.entries(args[0])
            .map(([id, raw]) => [id, clean(id, raw)])
            .filter(([, n]) => n !== undefined);
          if (!nextEntries.length) return;
          if (demoRef.current.active) haltDemo('演示已停止，可以自己拖动');
          setVals((prev) => {
            let next = prev;
            for (const [id, n] of nextEntries) {
              if (next[id] === n) continue;
              if (next === prev) next = { ...prev };
              next[id] = n;
            }
            return next;
          });
        } else if (method === 'play') {
          playActionRef.current?.();
        } else if (method === 'focus') {
          focusActionRef.current?.(Array.isArray(args[0]) ? args[0] : []);
        }
      },
    };
    return () => { if (apiRef.current && apiRef.current.call) apiRef.current = null; };
  }, [apiRef, haltDemo]);

  if (!visual) return null;

  const Tool = TOOL_COMPONENTS[visual.tool] || TOOL_COMPONENTS.text_steps;
  const meta = TOOL_META[visual.tool] || { label: '互动图', hint: '动手试一试' };
  const config = visual.tool === 'place_value'
    ? bindPlaceValueDigits(visual.config || {}, controls)
    : visual.tool === 'vertical'
      ? bindVerticalInputs(visual.config || {}, controls)
      : (visual.config || {});
  const scope = { ...vals };
  if (visual.derived && typeof visual.derived === 'object') {
    for (const [k, expr] of Object.entries(visual.derived)) {
      if (Object.prototype.hasOwnProperty.call(vals, k)) continue; // a derived value never overrides a control
      scope[k] = evalExpr(expr, scope);
    }
  }
  const readouts = (Array.isArray(visual.readouts) ? visual.readouts : []).map((r, i) => ({
    ...r, value: evalExpr(r.expr, scope), color: colorOf(r.color, i === 0 ? 'accent' : 'primary'),
  }));
  const notes = Array.isArray(visual.notes) ? visual.notes.filter(Boolean) : [];
  const desc = describeVisual(visual.tool, config, scope);
  const guideTool = GUIDE_TOOLS.has(visual.tool) && !(visual.tool === 'chart' && config.type === 'pie');
  const dirty = controls.some((c) => Math.abs((vals[c.id] ?? initial[c.id] ?? 0) - (initial[c.id] ?? 0)) > 1e-9);
  const liveText = controls.map((c) => `${c.label} ${fmt(vals[c.id] ?? initial[c.id] ?? 0, num(c.digits, 2))}${c.unit || ''}`).join(' · ');

  return (
    <div className={`vf vf-tool-${visual.tool}`} data-tool={visual.tool}>
      <div className="vf-head">
        <div className="vf-head-main">
          <div className="vf-kicker"><span className="vf-kicker-dot" aria-hidden="true" />{meta.label}{controls.length ? ' · 动手实验' : ' · 读一读'}</div>
          <h2 className="vf-title">{visual.title || meta.label}</h2>
          {visual.caption && <p className="vf-caption">{visual.caption}</p>}
        </div>
        {controls.length > 0 && (
          <div className="vf-live" aria-hidden="true" title="拖动滑块时这里会实时变化">
            <span className="vf-live-dot" />{liveText}
          </div>
        )}
      </div>

      <p id={summaryId} className="sr-only">{desc.summary}</p>

      <div className={`vf-stage ${demoActive ? 'is-demo' : ''} ${demoActive && !playing ? 'is-paused' : ''}`} data-tool={visual.tool}>
        <div className={`vf-stage-head ${demoActive ? 'is-demo' : ''}`} aria-hidden="true">
          {demoActive && (
            <span className={`vf-stage-hint is-demo ${playing ? '' : 'is-paused'}`}>
              <span className="vf-demo-text">{`${playing ? '演示中' : '已暂停'}${demoLabel ? `：${demoLabel}` : ''}`}</span>
              <span className="vf-demo-bar" aria-hidden="true"><i style={{ width: `${Math.round(demoProgress * 100)}%` }} /></span>
            </span>
          )}
        </div>
        <div
          className="vf-canvas"
          ref={stageRef}
          tabIndex={-1}
          role="group"
          aria-label={`${meta.label}互动图`}
          aria-describedby={summaryId}
        >
          <Tool config={config} values={scope} w={stageW} guides={guides} />
        </div>
      </div>

      {controls.length > 0 && (
        <div className="vf-console">
          <div className="vf-console-head">
            <div className="vf-console-title"><IconSliders size={17} /><span>动手调一调</span></div>
            <div className="vf-actions">
              <button type="button" className="vf-action" onClick={resetVals} disabled={!dirty && !demoActive} title="把滑块恢复到初始值">
                <IconReset size={16} />重置
              </button>
              <button
                type="button"
                className={`vf-action vf-play ${playing ? 'is-playing' : ''}`}
                onClick={toggleDemo}
                aria-pressed={playing}
                aria-label={playing ? '暂停演示' : demoActive ? '继续演示' : '开始演示'}
                title={playing ? '暂停演示' : demoActive ? '继续演示' : '依次演示每个可调变量'}
              >
                {playing ? <IconPause size={16} /> : <IconPlay size={16} />}{playing ? '暂停' : demoActive ? '继续' : '演示'}
              </button>
              {guideTool && (
                <button
                  type="button"
                  className="vf-action"
                  onClick={() => setGuides((g) => !g)}
                  aria-pressed={guides}
                  title="显示或隐藏辅助网格与参考线"
                >
                  <IconGrid size={16} />辅助线
                </button>
              )}
            </div>
          </div>
          <div className="vf-controls">
            {controls.map((c) => {
              const v = vals[c.id] ?? initial[c.id] ?? 0;
              const min = num(c.min, 0), max = num(c.max, 10), step = num(c.step, 1);
              const frac = max > min ? clamp((v - min) / (max - min), 0, 1) : 0;
              const pct = frac * 100;
              const digits = num(c.digits, 2);
              const cid = `${baseId}-${c.id}`;
              const shown = `${fmt(v, digits)}${c.unit || ''}`;
              const activeDemo = demoActive && demoCid === c.id;
              return (
                <div className={`vf-control ${activeDemo ? 'is-demo-active' : ''}`} key={c.id}>
                  <div className="vf-control-head">
                    <label className="vf-control-label" htmlFor={cid}>{c.label}</label>
                    <output className="vf-control-val" htmlFor={cid}>{shown}</output>
                  </div>
                  <div className="vf-range-wrap" style={{ '--frac': frac }}>
                    <input
                      id={cid}
                      type="range"
                      min={min}
                      max={max}
                      step={demoActive ? 'any' : step}
                      value={v}
                      style={{ '--pct': `${Math.max(0, Math.min(100, pct))}%` }}
                      aria-valuetext={shown}
                      onChange={(e) => {
                        const nv = Number(e.target.value);
                        if (demoRef.current.active) haltDemo('演示已停止，可以自己拖动');
                        const snapped = snapToStep(c, nv);
                        setVals((prev) => (prev[c.id] === snapped ? prev : { ...prev, [c.id]: snapped }));
                      }}
                    />
                    {activeDemo && <span className={`vf-demo-ring ${playing ? '' : 'is-paused'}`} aria-hidden="true" />}
                  </div>
                  <div className="vf-control-scale" aria-hidden="true">
                    <span>{fmt(min, digits)}{c.unit || ''}</span>
                    <span>{fmt(max, digits)}{c.unit || ''}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {readouts.length > 0 && (
        <div className="vf-readouts" role="group" aria-label="实时读数">
          {readouts.map((r, i) => (
            <div key={i} className={`vf-readout ${r.accent ? 'accent' : ''}`}>
              <div className="vf-readout-label">{r.label}</div>
              <output className="vf-readout-value" style={r.accent ? { color: r.color } : undefined}>
                <span key={`${i}-${r.value}`} className="vf-readout-num">{fmt(r.value, num(r.digits, 2))}</span>
                {r.unit && <span className="vf-readout-unit">{r.unit}</span>}
              </output>
            </div>
          ))}
        </div>
      )}

      {notes.length > 0 && (
        <div className="vf-notes-wrap">
          <div className="vf-notes-title"><IconBulb size={16} /><span>观察提示</span></div>
          <ul className="vf-notes">{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </div>
      )}

      <DataDisclosure summary={desc.summary} table={desc.table} />
      <span className="sr-only" role="status" aria-live="polite">{announce}</span>
    </div>
  );
}
