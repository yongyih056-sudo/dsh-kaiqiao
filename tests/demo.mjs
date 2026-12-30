// No-model regression tests for the problem -> interactive HTML demo pipeline.
// Uses a mock DSH llm, so no network or real model is called.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.KAIQIAO_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kaiqiao-demo-test-'));
const { handler } = await import('../app/server/app.mjs');
const { setDshLlm } = await import('../app/server/llm.mjs');
const { generateDemo, checkDemoHtml, normalizeDemoHtml } = await import('../app/server/pipeline/demo.mjs');
const { demoMessages } = await import('../app/server/prompts.mjs');
const { buildDemoSrcDoc, buildStandaloneDemo, DEMO_POLICY } = await import('../src/client/lib/demo.js');
const { getSession } = await import('../app/server/store.mjs');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const VALID_HTML = '<style>body{font-family:system-ui;padding:16px}</style><canvas id="c" width="400" height="240"></canvas><label>k <input id="k" type="range" min="-3" max="3" step="0.1" value="1"></label><output id="o"></output><script>var k=document.getElementById("k"),o=document.getElementById("o");function draw(){o.textContent="y = "+k.value+"x";}k.oninput=draw;draw();</script>';
const valid = (title = '一次函数的斜率') => JSON.stringify({
  title, subject: '初中数学 · 一次函数', summary: '拖动 k，观察直线倾斜程度',
  question: '一次函数 y = kx 中，k 的变化怎样影响图像？', html: VALID_HTML,
});

let queue = [];
let captured = null;
const llm = {
  async resolveModelInfo() { return { reasoning: { efforts: [{ id: 'off' }, { id: 'low' }, { id: 'high' }] } }; },
  stream(options) {
    captured = options;
    const item = queue.shift() || { text: valid() };
    return (async function* () {
      if (item.throw) throw item.throw;
      yield { type: 'text-delta', index: 0, text: item.text };
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })();
  },
};
setDshLlm(llm, { provider: 'mock', model: 'mock-demo' }, null);

const server = http.createServer((req, res) => handler(req, res));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

async function postDemo(body) {
  const res = await fetch(base + '/api/kaiqiao/demo', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const text = await res.text();
  let lines = [];
  try { lines = text.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { /* maybe JSON error */ }
  let json = null;
  try { json = JSON.parse(text); } catch { /* NDJSON */ }
  return { status: res.status, lines, json, text };
}

try {
  // Static validation.
  check('valid demo HTML passes static checks', checkDemoHtml(VALID_HTML).length === 0, checkDemoHtml(VALID_HTML).join('; '));
  const fullDoc = `<!doctype html><html><head><meta charset="utf-8"><title>x</title><style>.x{color:red}</style></head><body><canvas></canvas><input type="range"><script>document.querySelector("canvas");</script></body></html>`;
  const normalized = normalizeDemoHtml(fullDoc);
  check('full HTML document is normalized to a safe fragment', !/<html|<head|<body|<meta|<!doctype/i.test(normalized) && normalized.includes('<canvas>') && normalized.includes('.x{color:red}') && checkDemoHtml(normalized).length === 0, normalized.slice(0, 120));
  for (const [name, html] of [
    ['full document', '<!doctype html><html><body><canvas></canvas><script>1</script></body></html>'],
    ['external script', '<canvas></canvas><script src="https://x.test/a.js"></script>'],
    ['iframe', '<iframe src="https://x.test"></iframe><button>go</button>'],
    ['network API', '<button>go</button><script>fetch("https://x.test")</script>'],
    ['bad script syntax', '<button>go</button><script>function (</script>'],
    ['no interactive control', '<style>p{color:red}</style><p>hello</p>'],
  ]) {
    check(`demo validation rejects ${name}`, checkDemoHtml(html).length > 0, checkDemoHtml(html)[0]);
  }

  // Image block in demo prompt.
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=';
  const imgMessages = demoMessages({ input: '', imageDataUrl: png });
  const user = imgMessages.find((m) => m.role === 'user');
  check('demo prompt attaches the photo as an image block', Array.isArray(user.content) && user.content.some((b) => b.type === 'image_url'), 'image_url block');

  // Pipeline: valid generation.
  queue = [{ text: valid() }];
  const stages = [];
  const out = await generateDemo({ input: '一次函数 y=kx 中 k 的作用', onStage: (s) => stages.push(s) });
  check('generateDemo returns a checked demo', out.kind === 'demo' && out.demo.title === '一次函数的斜率' && out.demo.html === VALID_HTML && out.verification.status === 'checks_only', JSON.stringify({ kind: out.kind, title: out.demo?.title, status: out.verification?.status }));
  check('generateDemo reports build and verify stages', stages.includes('build') && stages.includes('verify'), stages.join(','));

  // Pipeline: invalid first reply is repaired on the second call.
  queue = [{ text: JSON.stringify({ title: '坏演示', subject: '初中数学 · 一次函数', html: '<canvas></canvas><script>fetch("x")</script>' }) }, { text: valid('修好的演示') }];
  const repaired = await generateDemo({ input: '一次函数' });
  check('generateDemo retries a bad HTML reply and succeeds', repaired.kind === 'demo' && repaired.demo.title === '修好的演示', JSON.stringify({ kind: repaired.kind, title: repaired.demo?.title }));

  // Pipeline: two bad replies become a structured error (no throw).
  queue = [{ text: '{"title":"坏","subject":"数学","html":"<button>x</button><script>fetch(1)</script>"}' }, { text: '{"title":"坏","subject":"数学","html":"<button>x</button><script>fetch(1)</script>"}' }];
  const failed = await generateDemo({ input: '一次函数' });
  check('generateDemo fails closed after two bad replies', failed.kind === 'error' && failed.errorCode === 'generation_failed', JSON.stringify(failed));

  // API route: creates a demo session and streams done.
  queue = [{ text: valid() }];
  let r = await postDemo({ input: '一次函数 y=kx 中 k 的作用' });
  const done = r.lines.find((e) => e.done);
  check('POST /demo streams a done event with a demo session', r.status === 200 && done?.kind === 'demo' && done?.session?.kind === 'demo', JSON.stringify({ status: r.status, kind: done?.kind }));
  const saved = done?.session ? getSession(done.session.id) : null;
  check('demo session stores HTML and checks-only verification', saved?.kind === 'demo' && saved?.spec?.experience?.kind === 'demo' && saved?.spec?.experience?.html === VALID_HTML && saved?.verification?.status === 'checks_only', JSON.stringify({ kind: saved?.kind, exp: saved?.spec?.experience?.kind }));

  // API route: revise previous HTML.
  queue = [{ text: valid('改过的一次函数') }];
  r = await postDemo({ input: '一次函数', previousHtml: VALID_HTML, request: '增加一个重置按钮' });
  const revised = r.lines.find((e) => e.done);
  check('POST /demo accepts a previous HTML revision request', r.status === 200 && revised?.session?.title === '改过的一次函数', JSON.stringify({ status: r.status, title: revised?.session?.title }));

  // API route: invalid requests.
  r = await postDemo({});
  check('POST /demo rejects empty input', r.status === 400 && r.json?.code === 'empty_input', `${r.status} ${r.json?.code}`);
  r = await postDemo({ input: 'x', request: 'a'.repeat(2001) });
  check('POST /demo rejects an overlong revise request', r.status === 400 && r.json?.code === 'request_too_long', `${r.status} ${r.json?.code}`);
  r = await postDemo({ input: 'x', previousHtml: '<iframe></iframe>' });
  check('POST /demo rejects unsafe previous HTML', r.status === 400 && r.json?.code === 'bad_previous', `${r.status} ${r.json?.code}`);

  // Client wrappers: CSP and sandbox-facing document.
  const src = buildDemoSrcDoc(VALID_HTML);
  check('srcDoc wrapper adds CSP and a runtime-error bridge', src.includes(DEMO_POLICY) && src.includes('kq-demo-error') && src.includes(VALID_HTML), 'csp + bridge');
  check('standalone export is a full offline document', buildStandaloneDemo(VALID_HTML, '一次函数').startsWith('<!doctype html>') && buildStandaloneDemo(VALID_HTML, '一次函数').includes(DEMO_POLICY));
} catch (e) {
  console.error('demo test crashed:', e);
  check('demo test completed without throwing', false, String(e?.message || e));
} finally {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(process.env.KAIQIAO_DATA_DIR, { recursive: true, force: true });
}

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) console.log('FAILED:\n' + failed.map((f) => `- ${f.name}`).join('\n'));
process.exitCode = failed.length ? 1 : 0;
