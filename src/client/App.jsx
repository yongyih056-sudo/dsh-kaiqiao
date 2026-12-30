import React, { useCallback, useEffect, useRef, useState } from 'react';
import HomeView from './components/HomeView.jsx';
import LessonView from './components/LessonView.jsx';
import HomeworkView from './components/HomeworkView.jsx';
import GenerationView from './components/GenerationView.jsx';
import QuizOverlay from './components/QuizOverlay.jsx';
import RelayModal from './components/RelayModal.jsx';
import DemoView from './components/DemoView.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { BrandMark } from './components/Icons.jsx';
import {
  askStream, deleteSession, fileToDataUrl, getSession,
  grade, listSessions, resetQuiz, startLesson, startDemo as requestDemo,
} from './api.js';
import { checkImageQuality } from './lib/image-quality.js';

const IS_MOBILE = typeof navigator !== 'undefined' && (
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  || (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: coarse)').matches && window.matchMedia('(max-width: 900px)').matches)
);
// Formats the server accepts; anything else (e.g. an undecodable HEIC) is caught before generation.
const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
function isImageFile(file) {
  if (file?.type) return file.type.startsWith('image/');
  return /\.(png|jpe?g|webp|gif|heic|heif|avif|bmp)$/i.test(file?.name || '');
}
// Client watchdogs sit a little past the server's own deadline (lesson 240s, demo 240s):
// the server always ends the request first, this only covers a dropped connection.
const LESSON_WATCHDOG_MS = 270 * 1000;
const DEMO_WATCHDOG_MS = 270 * 1000;
const draftKey = (id) => `kq_draft_v3_${id}`;
function loadDraft(id) { try { return JSON.parse(localStorage.getItem(draftKey(id)) || 'null'); } catch { return null; } }
function saveDraft(id, answers, reasonings) { try { localStorage.setItem(draftKey(id), JSON.stringify({ answers, reasonings })); } catch { /* quota */ } }
function clearDraft(id) { try { localStorage.removeItem(draftKey(id)); } catch { /* ignore */ } }
function summaryOf(s) {
  return {
    id: s.id,
    title: s.title || s.spec?.meta?.title || '未命名',
    subject: s.spec?.meta?.subject || s.subject || '',
    kind: s.kind,
    graded: Boolean(s.assessment?.graded),
    score: s.assessment?.summary?.score || 0,
    updatedAt: s.updatedAt || new Date().toISOString(),
  };
}

export default function App() {
  const [sessions, setSessions] = useState([]);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [sessionsError, setSessionsError] = useState(null);

  const [text, setText] = useState('');
  const [image, setImage] = useState(null);
  const [imageBusy, setImageBusy] = useState(false);
  const [relayOpen, setRelayOpen] = useState(false);
  const fileRef = useRef(null);
  const camRef = useRef(null);
  const [visualize, setVisualizeState] = useState(() => { try { return localStorage.getItem('kq_visualize') !== '0'; } catch { return true; } });
  const setVisualize = (v) => { setVisualizeState(v); try { localStorage.setItem('kq_visualize', v ? '1' : '0'); } catch { /* ignore */ } };
  const [genMode, setGenModeState] = useState(() => { try { return localStorage.getItem('kq_mode') === 'demo' ? 'demo' : 'lesson'; } catch { return 'lesson'; } });
  const setGenMode = (m) => {
    const next = m === 'demo' ? 'demo' : 'lesson';
    setGenModeState(next);
    try { localStorage.setItem('kq_mode', next); } catch { /* ignore */ }
  };

  const [generating, setGenerating] = useState(null);
  const abortRef = useRef(null);
  const [notice, setNotice] = useState(null);

  const [session, setSession] = useState(null);
  const sessionRef = useRef(null);
  const [loadingSession, setLoadingSession] = useState(false);

  const [answers, setAnswers] = useState({});
  const [reasonings, setReasonings] = useState({});
  const [quizOpen, setQuizOpen] = useState(false);
  const [quizEpoch, setQuizEpoch] = useState(0);
  const [grading, setGrading] = useState(false);
  const [gradeError, setGradeError] = useState(null);
  const [results, setResults] = useState(null);
  const [summary, setSummary] = useState(null);
  const [chat, setChat] = useState([]);
  const [asking, setAsking] = useState(false);
  const [followups, setFollowups] = useState([]);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  const varsRef = useRef({});
  const apiRef = useRef(null);
  const openReqRef = useRef(0);
  const startReqRef = useRef(0);
  const askReqRef = useRef(0);
  const askCtlRef = useRef(null);
  const quizReqRef = useRef(0);
  const pickReqRef = useRef(0);
  const sessionsReqRef = useRef(0);
  const textRef = useRef('');
  const imageRef = useRef(null);
  const noticeRef = useRef(null);
  const lastAttemptRef = useRef(null);
  const lastPhotoSourceRef = useRef('file');
  const [homeFocusEpoch, setHomeFocusEpoch] = useState(0);

  const flash = useCallback((msg) => {
    setToast({ id: Date.now(), text: msg });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  }, []);

  const refreshSessions = useCallback(async () => {
    const req = ++sessionsReqRef.current;
    try {
      const r = await listSessions();
      if (req !== sessionsReqRef.current) return;
      setSessions(r.sessions || []);
      setSessionsError(null);
    } catch (e) {
      if (req !== sessionsReqRef.current) return;
      setSessionsError(e?.message || '暂时读不到记录');
    } finally {
      if (req === sessionsReqRef.current) setSessionsLoaded(true);
    }
  }, []);

  const applySession = useCallback((s) => {
    askCtlRef.current?.abort();
    askCtlRef.current = null;
    quizReqRef.current += 1;
    sessionRef.current = s;
    setSession(s);
    varsRef.current = {};
    setQuizOpen(false);
    setGradeError(null); setGrading(false); setAsking(false);
    setChat(s?.messages || []);
    setFollowups(s?.spec?.tutor?.followups || []);
    const graded = Boolean(s?.assessment?.graded);
    let ans = s?.assessment?.answers || {};
    let rea = s?.assessment?.reasonings || {};
    if (s && s.kind === 'lesson' && s.spec && !graded) {
      const d = loadDraft(s.id);
      if (d) { ans = { ...ans, ...(d.answers || {}) }; rea = { ...rea, ...(d.reasonings || {}) }; }
    }
    setAnswers(ans);
    setReasonings(rea);
    setResults(graded ? (s.assessment.results || {}) : null);
    setSummary(graded ? s.assessment.summary : null);
  }, []);

  const upsertSession = useCallback((s) => {
    if (!s?.id) return;
    const item = summaryOf(s);
    setSessions((prev) => [item, ...prev.filter((x) => x.id !== item.id)]);
  }, []);

  const openSession = useCallback(async (id) => {
    const req = ++openReqRef.current;
    askCtlRef.current?.abort();
    askCtlRef.current = null;
    askReqRef.current += 1;
    setNotice(null);
    setLoadingSession(true);
    try {
      const { session: s } = await getSession(id);
      if (req !== openReqRef.current) return;
      applySession(s);
    } catch (e) {
      if (req !== openReqRef.current) return;
      // Keep a persistent, actionable notice instead of a 2.8s toast; the card stays clickable too.
      setNotice({
        tone: 'error',
        title: '打不开这节课',
        message: e?.message || '它可能已经被删除了。',
        hint: e?.hint || '',
        retry: 'open',
        sessionId: id,
      });
    } finally {
      if (req === openReqRef.current) setLoadingSession(false);
    }
  }, [applySession]);

  useEffect(() => {
    refreshSessions();
  }, [refreshSessions]);

  useEffect(() => () => {
    abortRef.current?.abort();
    askCtlRef.current?.abort();
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  // Refs mirror the latest composer/notice values so retry handlers never read stale closures.
  useEffect(() => { textRef.current = text; }, [text]);
  useEffect(() => { imageRef.current = image; }, [image]);
  useEffect(() => { noticeRef.current = notice; }, [notice]);

  useEffect(() => {
    const s = session;
    if (!s || !s.spec || s.kind !== 'lesson') return;
    if (s.assessment?.graded) { clearDraft(s.id); return; }
    saveDraft(s.id, answers, reasonings);
  }, [session, answers, reasonings]);

  // A failed or cancelled attempt should never lose what the user wrote. Only fill gaps in the
  // composer so a draft the user already typed (or a previously selected photo) is not overwritten.
  const restoreAttempt = useCallback((attempt) => {
    if (!attempt) return;
    if (attempt.input) setText((prev) => (prev.trim() ? prev : attempt.input));
    if (attempt.imageDataUrl) setImage((prev) => prev || attempt.imageDataUrl);
  }, []);

  const start = useCallback(async ({ input, imageDataUrl }) => {
    const txt = String(input || '').trim();
    if (abortRef.current || imageBusy || (!txt && !imageDataUrl)) return;
    // Starting a lesson supersedes any in-flight "open session" request. Bump its request id and
    // clear the loading flag explicitly so a failed/cancelled start can never leave the UI stuck on
    // “正在打开…” (the home composer is also disabled while loading; this covers stale handlers).
    openReqRef.current += 1;
    setLoadingSession(false);
    const attempt = { input: txt, imageDataUrl: imageDataUrl || null, kind: 'lesson' };
    lastAttemptRef.current = attempt;
    const req = ++startReqRef.current;
    const ctl = new AbortController();
    abortRef.current = ctl;
    setNotice(null);
    setGenerating({ input: txt, image: imageDataUrl || null, stage: 'read', detail: '正在准备…', startedAt: Date.now() });
    const fail = (n) => {
      // Persistent in-view notice (Home / Lesson / Homework) keeps hint + retry visible.
      setNotice(n);
    };
    // The server ends every request at its own deadline; this watchdog is the backstop for a
    // dropped connection or a proxy that never delivers the terminal event.
    let timedOut = false;
    const watchdog = window.setTimeout(() => { timedOut = true; ctl.abort(); }, LESSON_WATCHDOG_MS);
    try {
      const final = await startLesson({ input: txt, imageDataUrl: imageDataUrl || undefined, visualize, signal: ctl.signal }, (evt) => {
        if (req !== startReqRef.current) return;
        setGenerating((g) => (g ? { ...g, stage: evt.stage || g.stage, detail: evt.detail || g.detail, live: evt.live || g.live } : g));
      });
      if (req !== startReqRef.current) return;
      setGenerating(null); abortRef.current = null;
      if (final.kind === 'none') {
        restoreAttempt(attempt);
        fail({ tone: 'info', title: '这好像不是一道题', message: final.message || '没看到可以学习的题目。换个说法，或者直接写下题目。' });
        return;
      }
      if (final.session) {
        applySession(final.session);
        upsertSession(final.session);
        setText(''); setImage(null); setImageBusy(false);
        refreshSessions();
        if (final.instant) flash(final.cached ? '已打开你之前学过的这节课' : '现成的互动课，直接开始');
      }
    } catch (e) {
      if (req !== startReqRef.current) return;
      setGenerating(null); abortRef.current = null;
      restoreAttempt(attempt);
      if (timedOut) {
        fail({ tone: 'error', title: '生成超时了', message: '模型没有在时限内返回完整结果。你的问题还在，再试一次；也可以把题目写得更具体一点。', retry: 'start' });
        return;
      }
      if (e?.name === 'AbortError') {
        fail({ tone: 'info', title: '已取消', message: '刚才写的问题和图片都还留着，想好了随时再开始。', retry: 'start' });
        return;
      }
      fail({ tone: 'error', title: '这次没有成功', message: e?.message || '再试一次吧。', hint: e?.hint || '', retry: 'start' });
    } finally {
      window.clearTimeout(watchdog);
    }
  }, [visualize, imageBusy, restoreAttempt, applySession, upsertSession, refreshSessions, flash]);

  const startDemo = useCallback(async ({ input, imageDataUrl, request = '', previousHtml = null }) => {
    const txt = String(input || '').trim();
    if (abortRef.current || imageBusy || (!txt && !imageDataUrl)) return;
    openReqRef.current += 1;
    setLoadingSession(false);
    const attempt = { input: txt, imageDataUrl: imageDataUrl || null, kind: 'demo', request: request || '', previousHtml: previousHtml || null };
    lastAttemptRef.current = attempt;
    const req = ++startReqRef.current;
    const ctl = new AbortController();
    abortRef.current = ctl;
    setNotice(null);
    setGenerating({ kind: 'demo', input: txt, image: imageDataUrl || null, stage: 'read', detail: '正在准备…', startedAt: Date.now(), request: request || '' });
    const fail = (n) => { setNotice(n); };
    let timedOut = false;
    const watchdog = window.setTimeout(() => { timedOut = true; ctl.abort(); }, DEMO_WATCHDOG_MS);
    try {
      const final = await requestDemo({
        input: txt, imageDataUrl: imageDataUrl || undefined, request: request || undefined,
        previousHtml: previousHtml || undefined, signal: ctl.signal,
      }, (evt) => {
        if (req !== startReqRef.current) return;
        setGenerating((g) => (g ? { ...g, stage: evt.stage || g.stage, detail: evt.detail || g.detail, live: evt.live || g.live } : g));
      });
      if (req !== startReqRef.current) return;
      setGenerating(null); abortRef.current = null;
      if (final.session) {
        applySession(final.session);
        upsertSession(final.session);
        setText(''); setImage(null); setImageBusy(false);
        refreshSessions();
        flash('互动演示已生成');
      }
    } catch (e) {
      if (req !== startReqRef.current) return;
      setGenerating(null); abortRef.current = null;
      restoreAttempt(attempt);
      if (timedOut) {
        fail({ tone: 'error', title: '生成超时了', message: '模型没有在时限内返回完整的互动演示。你的问题还在，再试一次；也可以把题目写得更具体一点。', retry: 'start' });
        return;
      }
      if (e?.name === 'AbortError') {
        fail({ tone: 'info', title: '已取消', message: '刚才写的问题和图片都还留着，想好了随时再开始。', retry: 'start' });
        return;
      }
      fail({ tone: 'error', title: '这次没有成功', message: e?.message || '再试一次吧。', hint: e?.hint || '', retry: 'start' });
    } finally {
      window.clearTimeout(watchdog);
    }
  }, [imageBusy, restoreAttempt, applySession, upsertSession, refreshSessions, flash]);

  const reviseDemo = useCallback((request) => {
    const cur = sessionRef.current;
    const html = cur?.spec?.experience?.html;
    if (!cur || !html || !String(request || '').trim()) return;
    startDemo({ input: cur.spec?.meta?.question || cur.input || cur.title, request: String(request).trim(), previousHtml: html });
  }, [startDemo]);

  const regenerateDemo = useCallback(() => {
    const cur = sessionRef.current;
    if (!cur) return;
    startDemo({ input: cur.spec?.meta?.question || cur.input || cur.title });
  }, [startDemo]);

  const cancelGeneration = () => {
    const ctl = abortRef.current;
    if (!ctl) return;
    startReqRef.current += 1;
    abortRef.current = null;
    ctl.abort();
    setGenerating(null);
    const attempt = lastAttemptRef.current;
    restoreAttempt(attempt);
    setNotice({ tone: 'info', title: '已取消', message: '刚才写的问题和图片都还留着，想好了随时再开始。', retry: attempt ? 'start' : null });
  };

  const onPickFile = async (file, source = 'file') => {
    if (!file) return;
    // Ignore picks that arrive while a session is opening or a generation is already running.
    if (loadingSession || abortRef.current) return;
    lastPhotoSourceRef.current = source;
    if (!isImageFile(file)) {
      setNotice({ tone: 'warn', title: '这个文件不是图片', message: '请选 JPG、PNG、WebP 或 GIF 照片，也可以直接把题目写下来。', retryPhoto: true });
      return;
    }
    if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name || '')) {
      setNotice({ tone: 'warn', title: '不支持 SVG 图片', message: '请换成 JPG、PNG、WebP 或 GIF 照片，或者直接把题目写下来。', retryPhoto: true });
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setNotice({ tone: 'warn', title: '图片太大了', message: '请选一张 20MB 以内的照片，或者直接把题目写下来。', retryPhoto: true });
      return;
    }
    setNotice(null);
    const req = ++pickReqRef.current;
    setImageBusy(true);
    try {
      const dataUrl = await fileToDataUrl(file);
      const mime = /^data:([^;,]+)[;,]/.exec(String(dataUrl || ''))?.[1]?.toLowerCase() || '';
      if (req !== pickReqRef.current) return;
      if (!IMAGE_MIMES.has(mime)) {
        // Keep any previously selected good photo; only report the new one.
        setNotice({ tone: 'warn', title: '这张照片的格式暂时读不了', message: '请换成 JPG、PNG、WebP 或 GIF。iPhone 的 HEIC 照片可以先截图，或在相册里导出为 JPG 再选。', retryPhoto: true });
        return;
      }
      const q = await checkImageQuality(dataUrl);
      if (req !== pickReqRef.current) return;
      if (!q.ok) {
        // New photo rejected: keep the old good image (if any) instead of clearing it.
        setNotice({ tone: 'warn', title: '这张照片看不出题目', message: q.reason || '请靠近一点重拍，或者换一张更清楚的照片。', retryPhoto: true });
        return;
      }
      setImage(dataUrl);
      // Never auto-start on mobile: show the preview first and let the user confirm (and add text).
      flash(IS_MOBILE ? '照片已添加，确认后点「开始」' : '照片已添加，可以补充文字后点「开始」');
    } catch {
      if (req !== pickReqRef.current) return;
      setNotice({ tone: 'error', title: '图片没有读进来', message: '换一张 JPG 或 PNG 试试，或者直接把题目写下来。', retryPhoto: true });
    } finally {
      if (req === pickReqRef.current) setImageBusy(false);
    }
  };

  const openRelay = useCallback(() => setRelayOpen(true), []);
  const closeRelay = useCallback(() => {
    setRelayOpen(false);
    requestAnimationFrame(() => document.getElementById('kq-question')?.focus());
  }, []);
  const handlePhonePhoto = useCallback(async (dataUrl) => {
    setRelayOpen(false);
    requestAnimationFrame(() => document.getElementById('kq-question')?.focus());
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const mime = blob.type || 'image/jpeg';
      const ext = /png/i.test(mime) ? 'png' : /webp/i.test(mime) ? 'webp' : /gif/i.test(mime) ? 'gif' : 'jpg';
      const file = new File([blob], `phone-photo.${ext}`, { type: mime });
      await onPickFile(file, 'phone');
    } catch {
      setNotice({ tone: 'error', title: '照片没有读进来', message: '请回到电脑上重新生成二维码，再拍一次；或者直接选择图片文件。', retryPhoto: true });
    }
  }, [onPickFile]);

  const retryPhoto = useCallback(() => {
    if (lastPhotoSourceRef.current === 'phone') { openRelay(); return; }
    if (IS_MOBILE) camRef.current?.click(); else fileRef.current?.click();
  }, [openRelay]);

  const goHome = () => {
    openReqRef.current += 1;
    startReqRef.current += 1;
    pickReqRef.current += 1;
    if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; setGenerating(null); }
    askCtlRef.current?.abort(); askCtlRef.current = null; askReqRef.current += 1;
    applySession(null);
    // Keep the composer text/image (a recovered attempt or draft); success already clears them.
    setNotice(null); setImageBusy(false); setLoadingSession(false);
    setHomeFocusEpoch((e) => e + 1);
  };

  const openCourse = (c) => {
    if (c?.id) openSession(c.id);
  };

  const deleteCourse = async (id) => {
    try {
      await deleteSession(id);
      openReqRef.current += 1;
      setSessions((prev) => prev.filter((s) => s.id !== id));
      if (sessionRef.current?.id === id) applySession(null);
      await refreshSessions();
      flash('已删除');
      return true;
    } catch (e) { flash(e?.message || '删除没有成功'); return false; }
  };

  // Single retry entry point for the persistent notice in every view.
  const retryNotice = useCallback(() => {
    const n = noticeRef.current;
    if (!n) return;
    if (n.retry === 'open' && n.sessionId) { openSession(n.sessionId); return; }
    if (n.retry === 'start') {
      const attempt = lastAttemptRef.current;
      const cur = { input: textRef.current, imageDataUrl: imageRef.current };
      const run = attempt?.kind === 'demo' ? startDemo : start;
      // Inside a lesson/homework view the composer is hidden, so retry the failed attempt itself.
      if (sessionRef.current) { if (attempt) run(attempt); return; }
      if (String(cur.input || '').trim() || cur.imageDataUrl) run({ ...cur, kind: attempt?.kind === 'demo' ? 'demo' : 'lesson', request: attempt?.request, previousHtml: attempt?.previousHtml });
      else if (attempt) run(attempt);
    }
  }, [openSession, start, startDemo]);

  const spec = session?.spec;
  const isDemo = Boolean(spec) && session?.kind === 'demo';
  const isLesson = Boolean(spec) && !isDemo && session?.kind !== 'homework';
  const graded = Boolean(session?.assessment?.graded);
  const hasQuiz = Boolean(spec && (spec.assessment || []).some((q) => q.type === 'mcq' && Array.isArray(q.options) && q.options.length >= 2));

  const onVars = useCallback((v) => { if (v && typeof v === 'object') varsRef.current = v; }, []);
  const applyActions = useCallback((actions) => {
    if (!Array.isArray(actions)) return;
    // The server only accepts the lesson's own numeric controls. Filter model actions here
    // too, so a hallucinated id/value can never poison varsRef and make the next /ask 400.
    const setVar = (id, value) => {
      const vars = sessionRef.current?.spec?.contract?.vars || [];
      if (!vars.some((v) => v.id === id)) return;
      const n = Number(value);
      if (!Number.isFinite(n)) return;
      apiRef.current?.call('setVar', id, n);
    };
    for (const a of actions) {
      if (!a || !a.op) continue;
      if (a.op === 'setVar') setVar(a.id, a.value);
      else if (a.op === 'setVars' && a.values) { for (const [k, v] of Object.entries(a.values)) setVar(k, v); }
      else if (a.op === 'focus') apiRef.current?.call('focus', Array.isArray(a.ids) ? a.ids : []);
      else if (a.op === 'play') apiRef.current?.call('play');
    }
  }, []);

  const send = async (msgText) => {
    const msg = String(msgText || '').trim();
    const cur = sessionRef.current;
    if (!msg || asking || !cur?.spec) return;
    const req = ++askReqRef.current;
    const sid = cur.id;
    const ctl = new AbortController();
    askCtlRef.current = ctl;
    const current = () => req === askReqRef.current && sessionRef.current?.id === sid;
    setChat((prev) => [...prev, { role: 'user', content: msg }, { role: 'assistant', content: '', streaming: true }]);
    setAsking(true);
    try {
      const res = await askStream(cur.id, msg, varsRef.current, {
        signal: ctl.signal,
        onDelta: (partial) => { if (!current()) return; setChat((prev) => {
          const n = [...prev]; const i = n.length - 1;
          if (n[i]?.role === 'assistant') n[i] = { ...n[i], content: partial, streaming: true };
          return n;
        }); },
        onStage: (evt) => { if (!current()) return; setChat((prev) => {
          const n = [...prev]; const i = n.length - 1;
          if (n[i]?.role === 'assistant') n[i] = { ...n[i], stage: evt.detail || '正在处理…' };
          return n;
        }); },
      });
      if (!current()) return;
      if (res.session) {
        sessionRef.current = res.session;
        if (res.rebuilt) {
          clearDraft(res.session.id);
          setSession(res.session);
          upsertSession(res.session);
          varsRef.current = {};
          setQuizOpen(false); setGradeError(null);
          setAnswers({}); setReasonings({}); setResults(null); setSummary(null);
          setFollowups(res.session.spec?.tutor?.followups || []);
                setChat(res.session.messages || []);
          refreshSessions();
          flash('换了一种新的讲法');
        } else {
          setChat((prev) => {
            const n = [...prev]; const i = n.length - 1;
            if (n[i]?.role === 'assistant') n[i] = { role: 'assistant', content: res.reply || n[i].content || '', actions: res.actions || [] };
            return n;
          });
          if (res.followups?.length) setFollowups(res.followups);
          if (res.rebuildFailed) flash('这次没能换成新讲法，原来的还在');
        }
      } else {
        setChat((prev) => {
          const n = [...prev]; const i = n.length - 1;
          if (n[i]?.role === 'assistant') n[i] = { role: 'assistant', content: res.reply || n[i].content || '', actions: res.actions || [] };
          return n;
        });
        if (res.followups?.length) setFollowups(res.followups);
      }
      applyActions(res.actions || []);
    } catch (e) {
      if (!current()) return;
      if (e?.name === 'AbortError') {
        setChat((prev) => {
          const n = [...prev]; const i = n.length - 1;
          if (n[i]?.role === 'assistant') {
            if (!n[i].content) n.splice(i, 1);
            else n[i] = { ...n[i], streaming: false };
          }
          return n;
        });
        return;
      }
      setChat((prev) => {
        const n = [...prev]; const i = n.length - 1;
        if (n[i]?.role === 'assistant') {
          const had = n[i].content ? `${n[i].content}\n\n` : '';
          n[i] = { role: 'assistant', content: `${had}（老师暂时没回应：${e?.message || '请稍后再问一次'}）`, error: true };
        }
        return n;
      });
    } finally {
      if (req === askReqRef.current) {
        setAsking(false);
        if (askCtlRef.current === ctl) askCtlRef.current = null;
      }
    }
  };

  const openQuiz = () => { setGradeError(null); setQuizEpoch((e) => e + 1); setQuizOpen(true); };
  const onAnswer = (qid, value) => { setGradeError(null); setAnswers((prev) => ({ ...prev, [qid]: value })); };
  const onReasoning = (qid, value) => setReasonings((prev) => ({ ...prev, [qid]: value }));

  const submitQuiz = async () => {
    const cur = sessionRef.current;
    if (grading || !cur?.spec) return;
    const req = ++quizReqRef.current;
    const sid = cur.id;
    const submittedAnswers = answers;
    const submittedReasonings = reasonings;
    setGrading(true); setGradeError(null);
    try {
      const res = await grade(cur.id, submittedAnswers, submittedReasonings);
      if (req !== quizReqRef.current || sessionRef.current?.id !== sid) return;
      setResults(res.results); setSummary(res.summary);
      const ns = { ...cur, assessment: { ...(cur.assessment || {}), answers: submittedAnswers, reasonings: submittedReasonings, results: res.results, summary: res.summary, graded: true, gradedAt: Date.now() } };
      sessionRef.current = ns; setSession(ns); upsertSession(ns);
      clearDraft(cur.id);
      flash('批改完成');
    } catch (e) {
      if (req !== quizReqRef.current || sessionRef.current?.id !== sid) return;
      setGradeError({ message: e?.message || '批改没有完成，请再试一次。', hint: e?.hint || '', code: e?.code });
    } finally {
      if (req === quizReqRef.current) setGrading(false);
    }
  };

  const retakeQuiz = async () => {
    const cur = sessionRef.current;
    if (!cur?.spec) return;
    const req = ++quizReqRef.current;
    const sid = cur.id;
    try {
      const res = await resetQuiz(cur.id);
      if (req !== quizReqRef.current || sessionRef.current?.id !== sid) return;
      const ns = res.session;
      sessionRef.current = ns;
      setSession(ns);
      upsertSession(ns);
      setResults(null); setSummary(null); setGradeError(null);
      setAnswers(ns.assessment?.answers || {}); setReasonings({});
      clearDraft(ns.id);
      setQuizEpoch((e) => e + 1);
      refreshSessions();
      flash('已重置，可以重新测一次');
    } catch (e) {
      if (req === quizReqRef.current) flash(e?.message || '重置没有成功，请再试一次');
    }
  };

  const mode = generating ? 'gen' : session?.kind === 'homework' ? 'homework' : isDemo ? 'demo' : isLesson ? 'lesson' : 'home';
  const noticeBusy = loadingSession || imageBusy;
  const viewKey = `${mode}:${session?.id || 'home'}:${quizOpen ? 'quiz' : 'main'}`;
  const dismissNotice = () => setNotice(null);

  return (
    <ErrorBoundary resetKey={viewKey} onHome={goHome}>
      <div className="app">
        <header className={`topbar mode-${mode}`}>
          <div className="topbar-inner">
            <div className="brand">
              <BrandMark />
              <span className="brand-text">
                <span className="brand-name">开窍</span>
              </span>
            </div>
          </div>
        </header>

        <div className="app-body">
          <div className="app-main">
            {generating ? (
              <GenerationView job={generating} onCancel={cancelGeneration} />
            ) : loadingSession && !session ? (
              <div className="page-loading" role="status" aria-live="polite"><div className="spinner" /><span>正在打开…</span></div>
            ) : session?.kind === 'homework' && session.homework ? (
              <HomeworkView
                hw={session.homework} onLesson={(q) => start({ input: q })} onHome={goHome}
                notice={notice} onDismissNotice={dismissNotice} onRetryNotice={retryNotice} noticeBusy={noticeBusy}
              />
            ) : isDemo ? (
              <DemoView
                session={session} spec={spec} onHome={goHome} onRevise={reviseDemo} onRegenerate={regenerateDemo}
                notice={notice} onDismissNotice={dismissNotice} onRetryNotice={retryNotice} noticeBusy={noticeBusy}
              />
            ) : isLesson ? (
              <LessonView
                session={session} spec={spec} graded={graded} hasQuiz={hasQuiz}
                onOpenQuiz={openQuiz}
                chat={chat} asking={asking} onSend={send} followups={followups}
                apiRef={apiRef} onVars={onVars} onHome={goHome}
                notice={notice} onDismissNotice={dismissNotice} onRetryNotice={retryNotice} noticeBusy={noticeBusy}
              />
            ) : (
              <HomeView
                text={text}
                onText={(v) => { setText(v); if (notice && notice.tone !== 'info') setNotice(null); }}
                image={image}
                imageBusy={imageBusy}
                focusOnMount={homeFocusEpoch > 0}
                onRemoveImage={() => { pickReqRef.current += 1; setImage(null); setImageBusy(false); setNotice((n) => (n?.retryPhoto ? null : n)); }}
                onSubmit={() => (genMode === 'demo' ? startDemo({ input: text, imageDataUrl: image }) : start({ input: text, imageDataUrl: image }))}
                onPickFileClick={() => fileRef.current?.click()}
                onPasteFile={(f) => onPickFile(f)}
                onCamera={() => camRef.current?.click()}
                onPhoneUpload={openRelay}
                visualize={visualize} onVisualize={setVisualize}
                mode={genMode} onMode={setGenMode}
                isMobile={IS_MOBILE}
                notice={notice} onDismissNotice={dismissNotice}
                onRetryNotice={retryNotice}
                onRetryPhoto={retryPhoto}
                loading={loadingSession}
                sessions={sessions}
                sessionsLoaded={sessionsLoaded}
                sessionsError={sessionsError}
                onRetrySessions={refreshSessions}
                onOpenCourse={openCourse}
                onDeleteCourse={deleteCourse}
              />
            )}
          </div>
        </div>

        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { onPickFile(e.target.files?.[0], 'file'); e.target.value = ''; }} />
        <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { onPickFile(e.target.files?.[0], 'camera'); e.target.value = ''; }} />

        {quizOpen && spec && (
          <QuizOverlay
            key={`quiz-${session.id}-${quizEpoch}`}
            spec={spec} answers={answers} onAnswer={onAnswer}
            onClose={() => setQuizOpen(false)} onSubmit={submitQuiz} onRetryGrade={submitQuiz}
            grading={grading} gradeError={gradeError} results={results} summary={summary}
            graded={graded} onRetake={retakeQuiz}
          />
        )}
        {relayOpen && <RelayModal onClose={closeRelay} onPhoto={handlePhonePhoto} />}
        {toast && <div className="toast" key={toast.id} role="status">{toast.text}</div>}
      </div>
    </ErrorBoundary>
  );
}
