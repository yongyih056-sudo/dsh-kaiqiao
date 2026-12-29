// Phone camera relay: the desktop shows a QR code, the phone opens a tiny page on a
// short-lived HTTP server, takes a photo, and uploads it back to this process. The
// desktop receives it through the authenticated /api/kaiqiao/relay/:token poll.
// No cloud service, no DSH remote-access dependency; phone and computer share Wi-Fi.

import http from 'node:http';
import os from 'node:os';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { renderRelayPage } from './relay-page.mjs';

const TTL = 10 * 60 * 1000; // a pairing lives ten minutes
const MAX_PHOTO = 12 * 1024 * 1024; // data-URL length, same ceiling as /lesson
const MAX_BODY = 18 * 1024 * 1024; // base64 overhead for a 12 MB image
const IMAGE_RE = /^data:image\/(png|jpe?g|webp|gif);base64,/i;
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const relays = new Map();

/** The phone page always sends a real JPEG; reject forged prefixes with invalid bytes. */
function validImageDataUrl(value) {
  if (typeof value !== 'string' || !IMAGE_RE.test(value) || value.length > MAX_PHOTO) return false;
  const mime = /^data:image\/(png|jpe?g|webp|gif);base64,/i.exec(value)?.[1]?.toLowerCase();
  const comma = value.indexOf(',');
  const b64 = comma >= 0 ? value.slice(comma + 1) : '';
  if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return false;
  let buf;
  try { buf = Buffer.from(b64, 'base64'); } catch { return false; }
  if (!buf.length) return false;
  if (mime === 'png') return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  if (mime === 'jpg' || mime === 'jpeg') return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'gif') return buf.length >= 6 && (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a');
  if (mime === 'webp') return buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  return false;
}

function envHost() {
  const h = String(process.env.KAIQIAO_RELAY_HOST || '').trim();
  return /^[A-Za-z0-9.-]+$/.test(h) ? h : '';
}

/** Candidate phone URLs, best first: home LAN, then Tailscale, then other IPv4. */
export function accessUrls(port) {
  const override = envHost();
  if (override) return [{ kind: 'override', name: 'override', url: `http://${override}:${port}` }];
  const urls = [];
  const seen = new Set();
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal || seen.has(a.address)) continue;
      if (a.address.startsWith('169.254.')) continue;
      seen.add(a.address);
      const second = Number(a.address.split('.')[1]);
      let rank = 4;
      if (a.address.startsWith('192.168.')) rank = 0;
      else if (a.address.startsWith('10.')) rank = 1;
      else if (a.address.startsWith('172.') && second >= 16 && second <= 31) rank = 2;
      else if (a.address.startsWith('100.') && second >= 64 && second <= 127) rank = 3;
      urls.push({ kind: rank <= 2 ? 'lan' : rank === 3 ? 'tailscale' : 'other', name, rank, url: `http://${a.address}:${port}` });
    }
  }
  urls.sort((a, b) => a.rank - b.rank);
  return urls;
}

function securityHeaders(res, html = false) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (html) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  }
}

function sendJson(res, status, obj) {
  if (res.headersSent) { try { res.end(); } catch { /* closed */ } return; }
  securityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', Connection: 'close' });
  res.end(JSON.stringify(obj));
}

function sendHtml(res, status, html) {
  securityHeaders(res, true);
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
  res.end(html);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (err) => { if (settled) return; settled = true; reject(err); };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        const err = new Error('too large');
        err.code = 'too_large';
        fail(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { if (settled) return; settled = true; resolve(Buffer.concat(chunks)); });
    req.on('error', (err) => fail(err));
    req.on('aborted', () => fail(Object.assign(new Error('aborted'), { code: 'aborted' })));
  });
}

function stopServer(relay, force = false) {
  if (relay.timer) { clearTimeout(relay.timer); relay.timer = null; }
  const server = relay.server;
  relay.server = null;
  if (!server) return;
  try { server.close(); } catch { /* already closed */ }
  if (force) { try { server.closeAllConnections?.(); } catch { /* closed */ } }
}

/** Close the phone-facing server but keep the relay record so the desktop can claim the photo. */
function finishUpload(relay) {
  const server = relay.server;
  relay.server = null;
  if (server) { try { server.close(); } catch { /* already closed */ } }
}

export function closeRelay(token) {
  const relay = relays.get(token);
  if (!relay) return false;
  relays.delete(token);
  stopServer(relay, true);
  return true;
}

export function closeAllRelays() {
  for (const token of [...relays.keys()]) closeRelay(token);
}

export function getRelay(token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  const relay = relays.get(token);
  if (!relay) return null;
  if (Date.now() > relay.expiresAt) { closeRelay(token); return null; }
  return relay;
}

function relayPageFor(relay) {
  return renderRelayPage(relay.state === 'sent' || relay.state === 'claimed' ? 'sent' : 'pending');
}

async function handleRelayRequest(relay, req, res) {
  let url;
  try { url = new URL(req.url || '/', 'http://relay.local'); } catch { return sendJson(res, 400, { error: 'bad request' }); }
  const path = url.pathname;
  const pagePath = `/r/${relay.token}`;

  if (req.method === 'GET' && (path === pagePath || path === `${pagePath}/`)) {
    if (Date.now() > relay.expiresAt) return sendHtml(res, 410, renderRelayPage('expired'));
    return sendHtml(res, 200, relayPageFor(relay));
  }
  if (req.method === 'GET' && path === '/favicon.ico') {
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    return res.end();
  }
  if (req.method === 'POST' && path === `${pagePath}/photo`) {
    if (Date.now() > relay.expiresAt) return sendJson(res, 410, { error: '二维码已过期，请在电脑上重新生成。' });
    if (relay.state !== 'pending') return sendJson(res, 409, { error: '这张照片已经发送过了，请回到电脑上重新生成二维码。' });
    let raw;
    try { raw = await readBody(req, MAX_BODY); }
    catch (e) {
      if (e?.code === 'too_large') return sendJson(res, 413, { error: '照片太大了，请换一张小一点的照片。' });
      return sendJson(res, 400, { error: '照片没有传完整，请再试一次。' });
    }
    let body;
    try { body = JSON.parse(raw.toString('utf8')); } catch { return sendJson(res, 400, { error: '照片内容格式不对，请再试一次。' }); }
    const image = body?.imageDataUrl;
    if (typeof image !== 'string' || !IMAGE_RE.test(image)) return sendJson(res, 400, { error: '缺少图片，或图片格式不支持。' });
    if (image.length > MAX_PHOTO) return sendJson(res, 413, { error: '照片太大了，请换一张小一点的照片。' });
    if (!validImageDataUrl(image)) return sendJson(res, 400, { error: '这张照片的内容损坏了，请重新拍一张。' });
    relay.photo = image;
    relay.state = 'sent';
    relay.sentAt = Date.now();
    sendJson(res, 200, { ok: true });
    finishUpload(relay);
    return;
  }
  return sendJson(res, 404, { error: 'not found' });
}

/**
 * Start a one-time relay. Only one pairing is active at a time; opening a new QR
 * closes the previous phone page. `advertiseHost` is for tests/embedded setups.
 */
export async function createRelay({ advertiseHost } = {}) {
  closeAllRelays();
  const token = crypto.randomBytes(18).toString('base64url');
  const relay = {
    token, createdAt: Date.now(), expiresAt: Date.now() + TTL,
    state: 'pending', photo: null, sentAt: null, server: null, timer: null,
    url: '', origin: '', urls: [], qr: '',
  };
  const server = http.createServer((req, res) => {
    handleRelayRequest(relay, req, res).catch(() => { try { sendJson(res, 500, { error: 'relay error' }); } catch { /* closed */ } });
  });
  await new Promise((resolve, reject) => {
    const onError = (err) => { server.removeListener('listening', onListening); reject(err); };
    const onListening = () => { server.removeListener('error', onError); resolve(); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(0, '0.0.0.0');
  });
  try {
    server.unref?.();
    const port = server.address().port;
    const urls = advertiseHost
      ? [{ kind: 'test', name: 'test', url: `http://${advertiseHost}:${port}` }]
      : accessUrls(port);
    if (!urls.length) {
      const err = new Error('no LAN address');
      err.code = 'no_lan';
      throw err;
    }
    relay.server = server;
    relay.origin = urls[0].url;
    relay.urls = urls.map((u) => u.url);
    relay.url = `${relay.origin}/r/${token}`;
    relay.qr = await QRCode.toDataURL(relay.url, {
      errorCorrectionLevel: 'M', margin: 1, width: 480,
      color: { dark: '#1f2937', light: '#ffffff' },
    });
    relay.timer = setTimeout(() => closeRelay(token), TTL);
    relay.timer.unref?.();
    relays.set(token, relay);
    return { token, url: relay.url, origin: relay.origin, urls: relay.urls, qr: relay.qr, expiresAt: relay.expiresAt };
  } catch (e) {
    stopServer({ server }, true);
    try { server.close(); } catch { /* closed */ }
    throw e;
  }
}
