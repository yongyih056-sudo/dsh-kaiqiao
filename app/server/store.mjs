// Session store: one JSON file per learning session under data/sessions/.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.KAIQIAO_DATA_DIR
  ? path.resolve(process.env.KAIQIAO_DATA_DIR)
  : path.resolve(__dirname, '..', 'data');
const SESSIONS_DIR = path.join(DATA_DIR, 'sessions');

fs.mkdirSync(SESSIONS_DIR, { recursive: true });

const cache = new Map();
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
// Deleted ids stay tombstoned briefly so a late in-flight request cannot recreate a
// session (or its file) after the user deleted it. Pruned lazily; memory stays tiny.
const TOMBSTONE_TTL_MS = 10 * 60 * 1000;
const deletedIds = new Map();

function pruneTombstones() {
  const now = Date.now();
  for (const [id, at] of deletedIds) if (now - at > TOMBSTONE_TTL_MS) deletedIds.delete(id);
}
export function isSessionDeleted(id) {
  pruneTombstones();
  return deletedIds.has(String(id || ''));
}
export function markSessionDeleted(id) {
  const key = String(id || '');
  if (!ID_RE.test(key)) return;
  pruneTombstones();
  deletedIds.set(key, Date.now());
}

function sessionFile(id) {
  const key = String(id || '');
  if (!ID_RE.test(key)) return null;
  return path.join(SESSIONS_DIR, `${key}.json`);
}

export function newId() {
  return 's' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
}

/** A lesson without a spec is unusable; homework needs items. */
export function isValidSession(s) {
  if (!s || typeof s !== 'object') return false;
  if (s.kind === 'homework') return Boolean(s.homework && Array.isArray(s.homework.items) && s.homework.items.length);
  const exp = s.spec?.experience;
  return Boolean(s.spec && s.spec.meta && exp && (exp.html || (exp.kind === 'visual' && exp.visual && exp.visual.tool)));
}

/** Remove legacy/broken records so they never show up as "未命名学习". */
export function cleanupInvalidSessions() {
  let removed = 0;
  for (const f of fs.readdirSync(SESSIONS_DIR).filter((x) => x.endsWith('.json'))) {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, f), 'utf8'));
      if (!isValidSession(s)) { fs.unlinkSync(path.join(SESSIONS_DIR, f)); cache.delete(s.id); removed++; }
    } catch { /* leave unreadable files alone */ }
  }
  return removed;
}

export function createSession(data) {
  const id = data.id || newId();
  const now = new Date().toISOString();
  const session = {
    id,
    createdAt: now,
    updatedAt: now,
    title: '',
    input: '',
    imageThumb: null,
    spec: null,
    verification: null,
    messages: [],
    assessment: { answers: {}, results: {}, graded: false },
    report: null,
    learnerId: 'default',
    ...data,
    id,
  };
  saveSession(session);
  return session;
}

export function getSession(id) {
  const file = sessionFile(id);
  if (!file) return null;
  if (isSessionDeleted(id)) return null;
  if (cache.has(id)) return cache.get(id);
  if (!fs.existsSync(file)) return null;
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    cache.set(id, s);
    return s;
  } catch {
    return null;
  }
}

export function saveSession(session) {
  if (isSessionDeleted(session?.id)) throw new Error('Session has been deleted.');
  session.updatedAt = new Date().toISOString();
  cache.set(session.id, session);
  const file = sessionFile(session.id);
  if (!file) throw new Error('Invalid session id.');
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(session, null, 2));
  fs.renameSync(tmp, file);
  return session;
}

export function listSessions(limit = 100) {
  const files = fs.readdirSync(SESSIONS_DIR).filter((f) => f.endsWith('.json'));
  const out = [];
  for (const f of files) {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, f), 'utf8'));
      if (isSessionDeleted(s.id)) continue;
      if (!isValidSession(s)) continue;
      out.push({
        id: s.id,
        kind: s.kind || (s.spec ? 'lesson' : 'homework'),
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        title: s.title || s.spec?.meta?.title || '未命名',
        templateId: s.templateId || null,
        subject: s.spec?.meta?.subject || s.subject || '',
        domain: s.spec?.meta?.domain || '',
        status: s.verification?.status || (s.kind === 'homework' ? 'checked' : ''),
        graded: s.assessment?.graded || false,
        score: s.assessment?.summary?.score ?? null,
        answered: s.assessment?.summary?.answered ?? 0,
        total: s.assessment?.summary?.total ?? null,
        input: (s.input || '').slice(0, 140),
      });
    } catch { /* skip corrupt */ }
  }
  out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return out.slice(0, limit);
}

export function deleteSession(id) {
  cache.delete(id);
  const file = sessionFile(id);
  if (!file) return false;
  markSessionDeleted(id);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  return true;
}
