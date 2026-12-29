// No-model regression tests for the tutor's model-controlled `calc` action.
// The action must stay scalar arithmetic: no mathjs constructors, range/array
// builders, unit registration, parser/evaluator access, or property access.
// Run with: node tests/calc-safety.mjs

import assert from 'node:assert/strict';
import { safeEval } from '../app/server/pipeline/tutor.mjs';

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

const one = (expr, scope = {}) => safeEval([expr], scope);
const valueOf = (expr, scope = {}) => one(expr, scope)[0]?.value;

check('ordinary scalar expressions evaluate', () => {
  assert.equal(valueOf('sqrt(16) + 2^3'), 12);
  assert.equal(valueOf('min(x, 3)', { x: 2 }), 2);
  assert.equal(valueOf('atan2(1, 1)'), 0.785398);
  assert.ok(Math.abs(valueOf('2*pi') - 6.283185) < 1e-5);
  assert.equal(valueOf('-x + 2', { x: 5 }), -3);
});

check('variables come from finite numeric scope only', () => {
  assert.equal(valueOf('x + y', { x: 2, y: 3 }), 5);
  assert.equal(valueOf('x + 1', { x: '4' }), 5);
  const bad = one('x + 1', { x: 'not a number' })[0];
  assert.ok(bad.error);
  assert.equal(bad.value, undefined);
});

check('mathjs range / array builders are rejected', () => {
  for (const expr of ['range(0, 100000000)', 'ones(1000)', 'zeros(1000)', 'matrix([1,2])', 'identity(100)', 'diag([1,2])', 'random()', 'randomInt(0, 100)']) {
    const r = one(expr)[0];
    assert.ok(r.error, `${expr} should be rejected`);
    assert.equal(r.value, undefined, `${expr} must not return a value`);
  }
});

check('mathjs unit / parser / evaluator escape hatches are rejected', () => {
  for (const expr of ['createUnit("sin", "1 m")', 'evaluate("2+2")', 'parse("2+2")', 'compile("2+2")', 'simplify("2+2")', 'help("sin")', 'import({})', 'factorial(5)', '2!', 'map([1,2], f)']) {
    const r = one(expr)[0];
    assert.ok(r.error, `${expr} should be rejected`);
    assert.equal(r.value, undefined, `${expr} must not return a value`);
  }
});

check('property access, arrays, ranges, assignments and conditionals are rejected', () => {
  for (const expr of ['x.constructor', 'x.__proto__', '[1,2]', '1:5', 'x = 1', 'x ? 1 : 2', 'x and y', 'x || y', 'a.b.c']) {
    const r = one(expr, { x: 1, y: 2, a: 1, b: 2 })[0];
    assert.ok(r.error, `${expr} should be rejected`);
    assert.equal(r.value, undefined, `${expr} must not return a value`);
  }
});

check('reserved / dangerous names are not accepted as scope variables', () => {
  for (const expr of ['__proto__', 'constructor', 'prototype', 'toString', 'sin']) {
    const r = one(expr, { __proto__: 1, constructor: 1, prototype: 1, toString: 1, sin: 1 })[0];
    assert.ok(r.error, `${expr} should not be a usable variable`);
  }
});

check('expression count, length and literal/result size are bounded', () => {
  const many = safeEval(Array.from({ length: 9 }, (_, i) => `${i}+1`), {});
  assert.equal(many.filter((r) => r.value !== undefined).length, 8);
  assert.ok(many.some((r) => r.error === 'too many expressions'));

  const long = one('1+' + '1+'.repeat(130) + '1')[0];
  assert.match(long.error, /too long/);

  const hugeLiteral = one('10000000 + 1')[0];
  assert.match(hugeLiteral.error, /literal is too large/);

  const hugeResult = one('10^13')[0];
  assert.match(hugeResult.error, /finite number/);

  assert.match(one('1/0')[0].error, /finite number/);
  assert.match(one('sqrt(-1)')[0].error, /finite number/);
  assert.match(one('')[0].error, /empty/);
});

check('malformed expressions fail closed', () => {
  for (const expr of ['x +', 'sqrt(', '2 ** 3', '1,2', '()']) {
    const r = one(expr, { x: 1 })[0];
    assert.ok(r.error, `${expr} should fail`);
    assert.equal(r.value, undefined, `${expr} must not return a value`);
  }
});

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
