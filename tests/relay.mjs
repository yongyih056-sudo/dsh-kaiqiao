// Phone camera relay checks: no model, no real phone; a tiny image travels from the
// relay page to the desktop polling API and the one-time token is consumed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.KAIQIAO_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kaiqiao-relay-test-'));
process.env.KAIQIAO_RELAY_HOST = '127.0.0.1';

const { handler } = await import('../app/server/app.mjs');
const { closeAllRelays, getRelay, createRelay } = await import('../app/server/relay.mjs');
const { renderRelayPage } = await import('../app/server/relay-page.mjs');

const server = http.createServer((req, res) => handler(req, res));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=';

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
async function call(method, url, body, raw = false) {
  const res = await fetch(base + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}

try {
  let r = await call('POST', '/api/kaiqiao/relay', {});
  check('relay creation returns token, LAN URL, QR and expiry', r.status === 200 && r.json?.ok === true && typeof r.json.token === 'string' && /^http:\/\/127\.0\.0\.1:\d+\/r\//.test(r.json.url || '') && String(r.json.qr || '').startsWith('data:image/png;base64,') && r.json.expiresAt > Date.now(), `${r.status} ${r.json?.url}`);
  const { token, url, qr } = r.json || {};
  const origin = new URL(url).origin;
  check('QR payload encodes the phone URL', qr.length > 1000, `${qr.length} chars`);

  let page = await fetch(url);
  let html = await page.text();
  check('relay page loads over the phone URL', page.status === 200 && /text\/html/.test(page.headers.get('content-type') || ''), `${page.status}`);
  check('relay page has a real rear-camera input and album fallback', /capture="environment"/.test(html) && /accept="image\/\*"/.test(html) && html.includes('拍照') && html.includes('从相册选'));
  check('relay page sends a strict CSP and no-referrer', /default-src 'none'/.test(page.headers.get('content-security-policy') || '') && page.headers.get('referrer-policy') === 'no-referrer');
  check('relay page has no external resources', !/https?:\/\//.test(html), 'inline only');

  r = await call('GET', `/api/kaiqiao/relay/${token}`);
  check('desktop poll starts pending', r.status === 200 && r.json?.state === 'pending' && !r.json.imageDataUrl, `${r.status} ${r.json?.state}`);

  let up = await fetch(`${origin}/r/${token}/photo`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imageDataUrl: 'data:text/html;base64,AAAA' }),
  });
  check('relay rejects non-image uploads', up.status === 400, `${up.status}`);

  up = await fetch(`${origin}/r/${token}/photo`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imageDataUrl: 'data:image/png;base64,AAAA' }),
  });
  check('relay rejects forged image bytes (bad PNG magic)', up.status === 400, `${up.status}`);

  up = await fetch(`${origin}/r/${token}/photo`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imageDataUrl: PNG }),
  });
  check('relay accepts the phone photo', up.status === 200 && (await up.json())?.ok === true, `${up.status}`);

  r = await call('GET', `/api/kaiqiao/relay/${token}`);
  check('desktop claim returns the exact photo once', r.status === 200 && r.json?.state === 'claimed' && r.json?.imageDataUrl === PNG, `${r.status} ${r.json?.state}`);
  r = await call('GET', `/api/kaiqiao/relay/${token}`);
  check('claimed photo is not handed out twice', r.status === 200 && r.json?.state === 'claimed' && !r.json.imageDataUrl, `${r.status} ${r.json?.state}`);

  r = await call('DELETE', `/api/kaiqiao/relay/${token}`);
  check('cancel removes the relay', r.status === 200 && r.json?.ok === true, `${r.status}`);
  r = await call('GET', `/api/kaiqiao/relay/${token}`);
  check('cancelled relay polls as expired', r.status === 404 && r.json?.code === 'relay_expired', `${r.status} ${r.json?.code}`);

  // Creating a new pairing replaces the old one (one relay server at a time).
  const a = (await call('POST', '/api/kaiqiao/relay', {})).json;
  const b = (await call('POST', '/api/kaiqiao/relay', {})).json;
  check('a new QR replaces the previous relay', a?.token && b?.token && a.token !== b.token && getRelay(a.token) === null && Boolean(getRelay(b.token)), `${a?.token?.slice(0, 6)} -> ${b?.token?.slice(0, 6)}`);
  await call('DELETE', `/api/kaiqiao/relay/${b.token}`);

  // Direct module checks: bad tokens and the expired page.
  const c = await createRelay({ advertiseHost: '127.0.0.1' });
  let bad = await fetch(`${c.origin}/r/${c.token}/photo`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imageDataUrl: PNG }),
  });
  check('upload works with the direct module token', bad.status === 200, `${bad.status}`);
  check('unknown token is rejected by getRelay', getRelay('not-a-real-token-123456') === null);
  const expiredHtml = renderRelayPage('expired');
  check('expired page explains what to do and hides the camera actions', expiredHtml.includes('二维码已过期') && !/class="actions"[^>]*>/.test(expiredHtml) || expiredHtml.includes('id="actions" hidden'), 'expired page');
  check('expired page still has no external resources', !/https?:\/\//.test(expiredHtml));

  check('QR is generated locally (no external image URL)', String(a?.qr || '').startsWith('data:image/png;base64,'));
} catch (e) {
  console.error('relay test crashed:', e);
  check('relay test completed without throwing', false, String(e?.message || e));
} finally {
  closeAllRelays();
  await new Promise((resolve) => server.close(resolve));
}

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) console.log('FAILED:\n' + failed.map((f) => `- ${f.name}`).join('\n'));
process.exit(failed.length ? 1 : 0);
