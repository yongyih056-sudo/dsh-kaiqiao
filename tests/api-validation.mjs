// Lightweight, no-model checks for the KaiQiao API boundary and session store.
// Run with: node tests/api-validation.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaiqiao-api-test-'));
process.env.KAIQIAO_DATA_DIR = dataDir;

const { handler } = await import('../app/server/app.mjs');
const store = await import('../app/server/store.mjs');

const server = http.createServer((req, res) => handler(req, res));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

async function call(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json };
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

try {
  let r = await call('POST', '/api/kaiqiao/lesson', {});
  check('empty lesson rejected', r.status === 400 && r.json?.code === 'empty_input', `${r.status} ${r.json?.code}`);

  r = await call('POST', '/api/kaiqiao/lesson', { input: 'x'.repeat(20001) });
  check('oversized lesson input rejected', r.status === 400 && r.json?.code === 'input_too_long', `${r.status} ${r.json?.code}`);

  r = await call('POST', '/api/kaiqiao/lesson', { input: 'test', imageDataUrl: 'data:text/html;base64,AAAA' });
  check('non-image data URL rejected', r.status === 400 && r.json?.code === 'bad_image', `${r.status} ${r.json?.code}`);

  r = await call('POST', '/api/kaiqiao/lesson', { input: 'test', imageDataUrl: 'data:image/svg+xml;base64,AAAA' });
  check('SVG data URL rejected', r.status === 400 && r.json?.code === 'bad_image', `${r.status} ${r.json?.code}`);

  r = await call('GET', '/api/kaiqiao/sessions');
  check('sessions list works', r.status === 200 && Array.isArray(r.json?.sessions), `${r.status}`);

  r = await call('GET', '/api/kaiqiao/sessions/..%2F..%2Fetc%2Fpasswd');
  check('path traversal session id blocked', r.status === 404, `${r.status}`);

  r = await call('DELETE', '/api/kaiqiao/sessions/does-not-exist');
  check('delete missing session is 404', r.status === 404 && r.json?.code === 'not_found', `${r.status} ${r.json?.code}`);

  r = await call('POST', '/api/kaiqiao/session/nope/ask', { message: 'hi', stream: false });
  check('ask missing session is 404', r.status === 404 && r.json?.code === 'not_found', `${r.status} ${r.json?.code}`);

  r = await call('POST', '/api/kaiqiao/session/nope/grade', { answers: {} });
  check('grade missing session is 404', r.status === 404 && r.json?.code === 'not_found', `${r.status} ${r.json?.code}`);

  const badRes = await fetch(base + '/api/kaiqiao/lesson', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad',
  });
  check('malformed JSON is 400', badRes.status === 400, `${badRes.status}`);

  check('store rejects traversal get', store.getSession('../../etc/passwd') === null, 'null');
  check('store rejects traversal delete', store.deleteSession('../../etc/passwd') === false, 'false');

  const session = store.createSession({
    kind: 'lesson', title: 'Test lesson', input: 'test',
    spec: { meta: { title: 'Test lesson', subject: 'Math' }, experience: { kind: 'visual', visual: { tool: 'text_steps' } } },
    messages: [],
  });
  check('store creates valid session', Boolean(session.id) && Boolean(store.getSession(session.id)), session.id);
  check('store lists created session', store.listSessions().some((s) => s.id === session.id), 'listed');
  check('store deletes created session', store.deleteSession(session.id) === true && store.getSession(session.id) === null, 'deleted');
} finally {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
}

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
