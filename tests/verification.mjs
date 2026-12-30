// No-model regression tests for planner validation and the heuristic answer check.
// Run with: node tests/verification.mjs

import assert from 'node:assert/strict';
import * as math from 'mathjs';
import { validateAndBuild, answerNearMiss } from '../app/server/pipeline/planner.mjs';
import { bindPlaceValueDigits, bindVerticalInputs } from '../src/client/components/visual/shared.js';

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.error(`FAIL ${name} — ${e.message}`);
  }
}

const numberLine = {
  meta: { title: '数轴上的相反数', subject: '初中数学 · 数轴', summary: '拖动 x 看相反数', domain: 'math' },
  diagnosis: { bigIdea: '相反数关于 0 对称', whyHard: '容易把符号和距离混在一起' },
  visual: {
    tool: 'number_line',
    title: '数轴上的 x 与 -x',
    caption: '拖动 x，看它和 -x 到 0 的距离',
    config: {
      min: -5, max: 5, step: 1,
      points: [{ expr: 'x', label: 'x' }, { expr: '-x', label: '-x', color: 'accent' }],
      arcs: [{ from: '0', to: 'x', label: '距离' }],
      segments: [],
    },
    controls: [{ id: 'x', label: '你选的数', min: -5, max: 5, step: 1, value: 2 }],
    readouts: [{ label: 'x', expr: 'x' }, { label: '-x', expr: '-x', accent: true }],
    notes: ['拖动 x，观察两个点到 0 的距离。'],
  },
  solution: { answer: 'x = 2 时，-x = -2', steps: [{ title: '第 1 步', body: '把 x 换成 2，再取相反数。' }] },
  tutor: { opening: '先拖一拖 x。', followups: [] },
  assessment: [],
};

const plane = {
  ...numberLine,
  meta: { ...numberLine.meta, title: '抛物线', subject: '初中数学 · 二次函数' },
  visual: {
    tool: 'coordinate_plane',
    title: '抛物线与线段',
    caption: '看 B、A 和抛物线',
    config: {
      xRange: [-4, 2], yRange: [-2, 8],
      curves: [{ expr: '-x^2-2*x+3', domain: [-4, 1], label: 'y=-x²-2x+3' }],
      points: [{ x: 'u', y: '-u^2-2*u+3', label: 'B' }],
      segments: [{ from: ['u', '-u^2-2*u+3'], to: ['-3', '0'], label: 'AB' }],
      polygons: [],
    },
    controls: [{ id: 'u', label: 'u', min: 0, max: 1, step: 0.1, value: 0.5 }],
    readouts: [{ label: 'u', expr: 'u', accent: true }],
    notes: ['拖动 u，观察线段。'],
  },
  solution: { answer: 'u = 0.5', steps: [{ title: '第 1 步', body: '代入。' }] },
};

const placeValue = {
  meta: { title: '23456 的数位表', subject: '小学数学 · 数位与位值', summary: '拖动每一位的数字', domain: 'math' },
  diagnosis: { bigIdea: '同一个数字在不同数位表示不同大小', whyHard: '容易把数位和数字本身混在一起' },
  visual: {
    tool: 'place_value',
    title: '23456 的数位表',
    caption: '拖动每个数位上的数字，看它表示多少',
    config: {
      places: ['万位', '千位', '百位', '十位', '个位'],
      digits: ['d1', 'd2', 'd3', 'd4', '6'],
    },
    controls: [
      { id: 'd1', label: '万位上的数字', min: 0, max: 9, step: 1, value: 2 },
      { id: 'd2', label: '千位上的数字', min: 0, max: 9, step: 1, value: 3 },
      { id: 'd3', label: '百位上的数字', min: 0, max: 9, step: 1, value: 4 },
      { id: 'd4', label: '十位上的数字', min: 0, max: 9, step: 1, value: 5 },
    ],
    readouts: [
      { label: '万位表示', expr: 'd1*10000', accent: true },
      { label: '千位表示', expr: 'd2*1000' },
      { label: '百位表示', expr: 'd3*100' },
      { label: '十位表示', expr: 'd4*10' },
      { label: '个位表示', expr: '6' },
    ],
    notes: ['拖动每一位，观察数位表。'],
  },
  solution: { answer: '23456', steps: [{ title: '第 1 步', body: '2 个万、3 个千、4 个百、5 个十、6 个一。' }] },
  assessment: [],
};

check('valid number_line lesson passes structure + expression probes', () => {
  const res = validateAndBuild(numberLine, true);
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.spec.experience.visual.tool, 'number_line');
});

check('valid coordinate_plane lesson passes structure + expression probes', () => {
  const res = validateAndBuild(plane, true);
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.spec.experience.visual.tool, 'coordinate_plane');
});

check('valid place_value lesson with digits bound to controls passes', () => {
  const res = validateAndBuild(placeValue, true);
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.deepEqual(res.spec.experience.visual.config.digits, ['d1', 'd2', 'd3', 'd4', '6']);
});

check('coordinate_plane with a static stage is rejected even when its readout moves', () => {
  const bad = structuredClone(plane);
  bad.visual.config.points = [{ x: '0', y: '3', label: 'B' }];
  bad.visual.config.segments = [{ from: ['0', '3'], to: ['-3', '0'], label: 'AB' }];
  const res = validateAndBuild(bad, true);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /stage data does not change/.test(e)), JSON.stringify(res.errors));
});

check('other tools with frozen stage data are rejected generically', () => {
  const vertical = structuredClone(numberLine);
  vertical.visual = {
    tool: 'vertical', title: '竖式', caption: '', config: { op: '+', a: '35', b: '27' },
    controls: [{ id: 'x', label: 'x', min: 0, max: 9, step: 1, value: 1 }],
    readouts: [{ label: 'x', expr: 'x', accent: true }], notes: [],
  };
  let res = validateAndBuild(vertical, true);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /stage data does not change/.test(e)), JSON.stringify(res.errors));

  const chart = structuredClone(numberLine);
  chart.visual = {
    tool: 'chart', title: '统计图', caption: '', config: { type: 'bar', labels: ['甲', '乙'], values: ['2', '3'] },
    controls: [{ id: 'x', label: 'x', min: 0, max: 9, step: 1, value: 1 }],
    readouts: [{ label: 'x', expr: 'x', accent: true }], notes: [],
  };
  res = validateAndBuild(chart, true);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /stage data does not change/.test(e)), JSON.stringify(res.errors));
});

check('place_value with only constant digits is rejected so the stage cannot stay frozen', () => {
  const bad = structuredClone(placeValue);
  bad.visual.config.digits = ['2', '3', '4', '5', '6'];
  const res = validateAndBuild(bad, true);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('visual.config.digits')), JSON.stringify(res.errors));
});

check('legacy place_value constants bind to matching controls for rendering', () => {
  const cfg = { places: ['万位', '千位', '百位', '十位', '个位'], digits: ['2', '3', '4', '5', '6'] };
  const bound = bindPlaceValueDigits(cfg, placeValue.visual.controls);
  assert.deepEqual(bound.digits, ['d1', 'd2', 'd3', 'd4', '6']);

  const partial = { ...cfg, digits: ['d1', '3', '4', '5', '6'] };
  assert.deepEqual(bindPlaceValueDigits(partial, placeValue.visual.controls).digits, ['d1', 'd2', 'd3', 'd4', '6']);

  const already = { ...cfg, digits: ['d1', 'd2', 'd3', 'd4', '6'] };
  assert.deepEqual(bindPlaceValueDigits(already, placeValue.visual.controls).digits, ['d1', 'd2', 'd3', 'd4', '6']);

  const generic = { places: ['甲', '乙', '丙', '丁', '戊'], digits: ['1', '2', '3', '4', '5'] };
  const genericControls = [{ id: 'a', label: 'x' }, { id: 'b', label: 'y' }, { id: 'c', label: 'z' }, { id: 'd', label: 'w' }];
  assert.deepEqual(bindPlaceValueDigits(generic, genericControls).digits, ['a', 'b', 'c', 'd', '5']);
});

check('legacy vertical constants bind to matching controls for rendering', () => {
  const cfg = { op: '+', a: '35', b: '27' };
  const controls = [{ id: 'a', label: '第一个数' }, { id: 'b', label: '第二个数' }];
  assert.deepEqual(bindVerticalInputs(cfg, controls), { op: '+', a: 'a', b: 'b' });
  assert.deepEqual(bindVerticalInputs(cfg, [{ id: 'x', label: 'x' }, { id: 'y', label: 'y' }]), { op: '+', a: 'x', b: 'y' });
  assert.equal(bindVerticalInputs(cfg, []), cfg);
});

check('syntactically invalid curve expression is rejected', () => {
  const bad = structuredClone(plane);
  bad.visual.config.curves[0].expr = 'x +';
  const res = validateAndBuild(bad, true);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('visual.config.curves[0]')), JSON.stringify(res.errors));
});

check('mathjs range/constructor escapes in visual expressions are rejected', () => {
  for (const expr of ['range(0, 5)', 'x.constructor', 'createUnit("x", "1 m")', '[1,2]', '1:5']) {
    const bad = structuredClone(plane);
    bad.visual.config.curves[0].expr = expr;
    const res = validateAndBuild(bad, true);
    assert.equal(res.ok, false, `${expr} should be rejected`);
  }
});

check('invalid point expression and overlong expression are rejected', () => {
  const badPoint = structuredClone(plane);
  badPoint.visual.config.points[0].x = '0 +';
  assert.equal(validateAndBuild(badPoint, true).ok, false);

  const long = structuredClone(plane);
  long.visual.config.curves[0].expr = 'x+' + '1+'.repeat(130) + '1';
  const res = validateAndBuild(long, true);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /too long/.test(e)), JSON.stringify(res.errors));
});

check('answerNearMiss flags a large integer that contradicts a readout', () => {
  const built = validateAndBuild(numberLine, true);
  assert.equal(built.ok, true);
  const spec = structuredClone(built.spec);
  spec.experience.visual.controls[0].value = 13;
  spec.contract.vars[0].value = 13;
  spec.experience.visual.readouts[0].expr = 'x';
  spec.experience.visual.readouts[1].expr = '-x';
  spec.solution.answer = '12';
  const misses = answerNearMiss(spec);
  assert.ok(misses.some((m) => m.answer === 12 && m.computed === 13), JSON.stringify(misses));
});

check('answerNearMiss stays quiet when the answer matches the readout', () => {
  const built = validateAndBuild(numberLine, true);
  assert.equal(built.ok, true);
  const spec = structuredClone(built.spec);
  spec.experience.visual.controls[0].value = 13;
  spec.contract.vars[0].value = 13;
  spec.experience.visual.readouts[0].expr = 'x';
  spec.solution.answer = 'x = 13';
  assert.deepEqual(answerNearMiss(spec), []);
});

check('particles coefficient is validated as a scalar expression', () => {
  const particleLesson = {
    ...numberLine,
    meta: { ...numberLine.meta, title: '氢气燃烧', subject: '初中化学 · 化学方程式' },
    visual: {
      tool: 'particles',
      title: '氢气燃烧的微观过程',
      caption: '拖动系数，观察分子个数',
      config: {
        rows: [
          { label: '反应前', molecules: [{ name: 'H₂', coefficient: 'x', atoms: [{ el: 'H', count: '2' }] }, { name: 'O₂', coefficient: '1', atoms: [{ el: 'O', count: '2' }] }] },
          { label: '反应后', molecules: [{ name: 'H₂O', coefficient: 'x', atoms: [{ el: 'H', count: '2' }, { el: 'O', count: '1' }] }] },
        ],
      },
      controls: [{ id: 'x', label: '水分子系数', min: 1, max: 3, step: 1, value: 2 }],
      readouts: [{ label: '氢原子', expr: '2*x', accent: true }],
      notes: ['反应前后原子的种类和数目都不变。'],
    },
    solution: { answer: '2H₂ + O₂ = 2H₂O', steps: [{ title: '第 1 步', body: '配平。' }] },
  };
  const ok = validateAndBuild(particleLesson, true);
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  const bad = structuredClone(particleLesson);
  bad.visual.config.rows[0].molecules[0].coefficient = 'x +';
  assert.equal(validateAndBuild(bad, true).ok, false);
});

check('invalid expressions never reach mathjs (no createUnit side effect)', () => {
  const unit = `zzzqa${Date.now()}`;
  const bad = structuredClone(numberLine);
  bad.visual.config.points[0].expr = `createUnit("${unit}", "2 m")`;
  const res = validateAndBuild(bad, true);
  assert.equal(res.ok, false);
  assert.throws(() => math.evaluate(`3 ${unit}`), 'createUnit must not run while validating');

  const badReadout = structuredClone(numberLine);
  badReadout.visual.readouts[0].expr = `createUnit("${unit}b", "2 m")`;
  assert.equal(validateAndBuild(badReadout, true).ok, false);
  assert.throws(() => math.evaluate(`3 ${unit}b`), 'readout validation must not run createUnit');

  const badDerived = structuredClone(numberLine);
  badDerived.visual.derived = { y: `createUnit("${unit}c", "2 m")` };
  assert.equal(validateAndBuild(badDerived, true).ok, false);
  assert.throws(() => math.evaluate(`3 ${unit}c`), 'derived validation must not run createUnit');

  const bomb = structuredClone(numberLine);
  bomb.visual.config.points[0].expr = 'range(0, 30000000)';
  assert.equal(validateAndBuild(bomb, true).ok, false);
});

check('quotes, brackets, assignment, statements and property access are rejected', () => {
  for (const expr of ['x["constructor"]', 'x[0]', 'x = 1', 'x ? 1 : 2', '1; 2', 'x.__proto__', 'x.constructor']) {
    const bad = structuredClone(plane);
    bad.visual.config.curves[0].expr = expr;
    const res = validateAndBuild(bad, true);
    assert.equal(res.ok, false, `${expr} should be rejected`);
  }
});

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
