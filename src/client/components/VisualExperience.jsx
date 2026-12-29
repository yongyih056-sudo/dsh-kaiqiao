import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { evalExpr } from '../lib/expr.js';
import { IconPlay, IconPause, IconReset, IconGrid, IconSliders, IconBulb, IconTable } from './Icons.jsx';
import { colorOf, num, clamp, fmt } from './visual/shared.js';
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

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  ));
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange);
      else if (mq.removeListener) mq.removeListener(onChange);
    };
  }, []);
  return reduced;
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

export default function VisualExperience({ visual, apiRef, onVars }) {
  const controls = Array.isArray(visual?.controls) ? visual.controls : [];
  const makeInit = () => Object.fromEntries(controls.map((c) => [c.id, Number(c.value) || 0]));
  const initial = useMemo(makeInit, [visual]);
  const [vals, setVals] = useState(initial);
  const [stageRef, stageW] = useStageWidth();
  const [playing, setPlaying] = useState(false);
  const [guides, setGuides] = useState(true);
  const [announce, setAnnounce] = useState('');
  const reducedMotion = usePrefersReducedMotion();
  const playRef = useRef({ raf: 0 });
  const playActionRef = useRef(null);
  const focusActionRef = useRef(null);
  const controlsRef = useRef(controls);
  controlsRef.current = controls;
  const summaryId = useId();
  const baseId = useId();

  const stopPlay = useCallback((message) => {
    cancelAnimationFrame(playRef.current.raf);
    playRef.current.raf = 0;
    setPlaying(false);
    if (message) setAnnounce(message);
  }, []);

  const startPlay = useCallback(() => {
    if (reducedMotion || !controls.length) return;
    cancelAnimationFrame(playRef.current.raf);
    const c = controls[0];
    const min = num(c.min, 0), max = num(c.max, 10);
    const span = max - min;
    if (!(span > 0)) return;
    const step = Math.max(num(c.step, 1), span / 600);
    const snap = (v) => clamp(Math.round((v - min) / step) * step + min, min, max);
    const from = snap(vals[c.id] ?? num(c.value, 0));
    const toMaxDur = 1200, sweepDur = 2400;
    let phase = from >= max - step / 2 ? 'sweep' : 'toMax';
    let dir = -1;
    let tPhase = performance.now();
    setPlaying(true);
    setAnnounce('开始演示');
    const tick = (now) => {
      let raw;
      if (phase === 'toMax') {
        const p = clamp((now - tPhase) / toMaxDur, 0, 1);
        raw = from + (max - from) * p;
        if (p >= 1) { phase = 'sweep'; dir = -1; tPhase = now; raw = max; }
      } else {
        const p = clamp((now - tPhase) / sweepDur, 0, 1);
        raw = dir < 0 ? max - span * p : min + span * p;
        if (p >= 1) { dir = -dir; tPhase = now; raw = dir < 0 ? max : min; }
      }
      const next = snap(raw);
      setVals((prev) => (prev[c.id] === next ? prev : { ...prev, [c.id]: next }));
      playRef.current.raf = requestAnimationFrame(tick);
    };
    playRef.current.raf = requestAnimationFrame(tick);
  }, [controls, reducedMotion, vals]);

  const resetVals = useCallback(() => {
    cancelAnimationFrame(playRef.current.raf);
    playRef.current.raf = 0;
    setPlaying(false);
    setVals(initial);
    setAnnounce('已重置');
  }, [initial]);

  useEffect(() => {
    cancelAnimationFrame(playRef.current.raf);
    playRef.current.raf = 0;
    setPlaying(false);
    setGuides(true);
    setAnnounce('');
    setVals(initial);
  }, [visual, initial]);

  useEffect(() => { if (reducedMotion) stopPlay(); }, [reducedMotion, stopPlay]);
  useEffect(() => () => { cancelAnimationFrame(playRef.current.raf); playRef.current.raf = 0; }, []);
  useEffect(() => { onVars?.(vals); }, [vals, onVars]);

  playActionRef.current = startPlay;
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
          setVals((prev) => (prev[id] === n ? prev : { ...prev, [id]: n }));
        } else if (method === 'setVars' && args[0]) {
          setVals((prev) => {
            let next = prev;
            for (const [id, raw] of Object.entries(args[0])) {
              const n = clean(id, raw);
              if (n === undefined || next[id] === n) continue;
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
  }, [apiRef]);

  if (!visual) return null;

  const Tool = TOOL_COMPONENTS[visual.tool] || TOOL_COMPONENTS.text_steps;
  const meta = TOOL_META[visual.tool] || { label: '互动图', hint: '动手试一试' };
  const config = visual.config || {};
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

      <div className="vf-stage" data-tool={visual.tool}>
        <div className="vf-stage-head" aria-hidden="true">
          <span className="vf-stage-tag">{meta.label}</span>
          <span className="vf-stage-hint">{controls.length ? '拖动滑块，或点「演示」' : meta.hint}</span>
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
              <button type="button" className="vf-action" onClick={resetVals} disabled={!dirty && !playing} title="把滑块恢复到初始值">
                <IconReset size={16} />重置
              </button>
              {!reducedMotion && (
                <button
                  type="button"
                  className={`vf-action vf-play ${playing ? 'is-playing' : ''}`}
                  onClick={() => (playing ? stopPlay('演示已暂停') : startPlay())}
                  aria-pressed={playing}
                  title={playing ? '暂停演示' : '自动扫过第一个滑块'}
                >
                  {playing ? <IconPause size={16} /> : <IconPlay size={16} />}{playing ? '暂停' : '演示'}
                </button>
              )}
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
              const pct = max > min ? ((v - min) / (max - min)) * 100 : 0;
              const digits = num(c.digits, 2);
              const cid = `${baseId}-${c.id}`;
              const shown = `${fmt(v, digits)}${c.unit || ''}`;
              return (
                <div className="vf-control" key={c.id}>
                  <div className="vf-control-head">
                    <label className="vf-control-label" htmlFor={cid}>{c.label}</label>
                    <output className="vf-control-val" htmlFor={cid}>{shown}</output>
                  </div>
                  <input
                    id={cid}
                    type="range"
                    min={min}
                    max={max}
                    step={step}
                    value={v}
                    style={{ '--pct': `${Math.max(0, Math.min(100, pct))}%` }}
                    aria-valuetext={shown}
                    onChange={(e) => {
                      const nv = Number(e.target.value);
                      if (playing) stopPlay('演示已暂停');
                      setVals((prev) => ({ ...prev, [c.id]: nv }));
                    }}
                  />
                  <div className="vf-control-scale" aria-hidden="true">
                    <span>{fmt(min, digits)}{c.unit || ''}</span>
                    <span>{fmt(max, digits)}{c.unit || ''}</span>
                  </div>
                </div>
              );
            })}
          </div>
          {reducedMotion && <div className="vf-reduced-note">已按系统设置关闭自动演示，可手动拖动滑块。</div>}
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
