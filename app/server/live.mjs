// Live generation progress for the lesson and demo pipelines.
// Pattern adopted from WeduBoard's creation panel (AGPL-3.0, see THIRD-PARTY-NOTICES.md):
// show what the model is writing right now — the tail of its answer, how many characters
// arrived, the average speed and which request attempt this is — so a slow model is
// visibly working instead of an endless ticking clock.

const THINK_RE = /<(think(?:ing)?|reasoning)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const PREVIEW_CHARS = 900;
const DEMO_PREVIEW_CHARS = 2000;

// Fields a learner can actually read while the lesson JSON is still being written.
const PROSE_KEYS = new Set([
  'title', 'subject', 'summary', 'caption', 'bigIdea', 'whyHard', 'body', 'answer',
  'opening', 'text', 'label', 'note', 'notes', 'question', 'misconception',
]);

/** Drop <think>…</think> blocks (closed or still open) some gateways put in the answer. */
export function stripThinking(raw) {
  return String(raw || '').replace(THINK_RE, '').trimStart();
}

function decodeEscapes(s) {
  return s.replace(/\\(["\\nrt])/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '  ' : c === 'r' ? '' : c));
}

/** Readable tail of a partially streamed model answer. */
export function livePreview(raw, kind = 'lesson') {
  const text = stripThinking(raw);
  if (!text) return '';
  if (kind === 'demo') {
    const m = /"html"\s*:\s*"/.exec(text);
    if (!m) return '';
    return decodeEscapes(text.slice(m.index + m[0].length)).slice(-DEMO_PREVIEW_CHARS);
  }
  const parts = [];
  const re = /"([A-Za-z_][A-Za-z0-9_]*)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(text))) {
    if (!PROSE_KEYS.has(m[1])) continue;
    const v = decodeEscapes(m[2]).trim();
    if (v) parts.push(v);
  }
  // The value currently being written has no closing quote yet.
  const open = /"([A-Za-z_][A-Za-z0-9_]*)"\s*:\s*"([^"]*)$/.exec(text);
  if (open && PROSE_KEYS.has(open[1])) {
    const v = decodeEscapes(open[2]).trim();
    if (v) parts.push(v);
  }
  return parts.join('\n').slice(-PREVIEW_CHARS);
}

/**
 * Throttled progress tracker. `update(full)` is called for every streamed delta;
 * `onLive(snapshot)` receives at most one snapshot per `throttleMs`.
 * A stream that restarts (a retry or a repair call) bumps `attempt`.
 */
export function makeLive({ kind = 'lesson', model = '', throttleMs = 250, onLive = () => {} } = {}) {
  const startedAt = Date.now();
  let lastEmit = 0;
  let attempt = 1;
  let prevLen = 0;
  let raw = '';
  let snap = { chars: 0, preview: '', speed: null, attempt: 1, model };

  const snapshot = () => ({ ...snap, elapsedMs: Date.now() - startedAt });

  return {
    snapshot,
    /** Record a streamed chunk. `full` is the whole answer of the current request. */
    update(full) {
      const text = String(full || '');
      if (text.length < prevLen) attempt += 1; // a new request started
      prevLen = text.length;
      raw = text;
      const now = Date.now();
      if (now - lastEmit < throttleMs) return;
      lastEmit = now;
      const clean = stripThinking(raw);
      const sec = Math.max(0.5, (now - startedAt) / 1000);
      snap = {
        chars: clean.length,
        preview: livePreview(raw, kind),
        speed: clean.length ? Math.round(clean.length / sec) : null,
        attempt,
        model,
      };
      onLive(snapshot());
    },
    /** Emit the current state immediately (used when a stage changes). */
    flush() {
      lastEmit = Date.now();
      onLive(snapshot());
    },
  };
}
