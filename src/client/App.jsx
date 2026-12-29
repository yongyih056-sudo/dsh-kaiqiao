import React, { useCallback, useEffect, useRef, useState } from 'react';
import HomeView from './components/HomeView.jsx';
import LessonView from './components/LessonView.jsx';
import HomeworkView from './components/HomeworkView.jsx';
import GenerationView from './components/GenerationView.jsx';
import QuizOverlay from './components/QuizOverlay.jsx';
import { BrandMark } from './components/Icons.jsx';
import {
  askStream, deleteSession, fileToDataUrl, getLibrary, getSession,
  grade, listSessions, resetQuiz, startLesson,
} from './api.js';
import { checkImageQuality } from './lib/image-quality.js';

const IS_MOBILE = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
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
  const [library, setLibrary] = useState([]);
  const [libraryError, setLibraryError] = useState(null);

  const [text, setText] = useState('');
  const [image, setImage] = useState(null);
  const fileRef = useRef(null);
  const camRef = useRef(null);
  const [visualize, setVisualizeState] = useState(() => { try { return localStorage.getItem('kq_visualize') !== '0'; } catch { return true; } });
  const setVisualize = (v) => { setVisualizeState(v); try { localStorage.setItem('kq_visualize', v ? '1' : '0'); } catch { /* ignore */ } };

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
  const libraryReqRef = useRef(0);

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

  const loadLibrary = useCallback(async () => {
    const req = ++libraryReqRef.current;
    try {
      const r = await getLibrary();
      if (req !== libraryReqRef.current) return;
      setLibrary(r.items || []);
      setLibraryError(null);
    } catch (e) {
      if (req !== libraryReqRef.current) return;
      setLibraryError(e?.message || '暂时读不到示例');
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
    if (s && s.kind !== 'homework' && s.spec && !graded) {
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
      const n = { tone: 'error', title: '打不开这节课', message: e.message || '它可能已经被删除了。' };
      if (sessionRef.current) flash(n.message); else setNotice(n);
    } finally {
      if (req === openReqRef.current) setLoadingSession(false);
    }
  }, [applySession, flash]);

  useEffect(() => {
    refreshSessions();
    loadLibrary();
  }, [refreshSessions, loadLibrary]);

  useEffect(() => () => {
    abortRef.current?.abort();
    askCtlRef.current?.abort();
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  useEffect(() => {
    const s = session;
    if (!s || !s.spec || s.kind === 'homework') return;
    if (s.assessment?.graded) { clearDraft(s.id); return; }
    saveDraft(s.id, answers, reasonings);
  }, [session, answers, reasonings]);

  const start = useCallback(async ({ input, imageDataUrl }) => {
    const txt = String(input || '').trim();
    if (abortRef.current || (!txt && !imageDataUrl)) return;
    openReqRef.current += 1;
    const req = ++startReqRef.current;
    const ctl = new AbortController();
    abortRef.current = ctl;
    setNotice(null);
    setGenerating({ input: txt, image: imageDataUrl || null, stage: 'read', detail: '正在准备…', startedAt: Date.now() });
    const fail = (n) => {
      if (sessionRef.current) flash([n.title, n.message].filter(Boolean).join('：'));
      else setNotice(n);
    };
    try {
      const final = await startLesson({ input: txt, imageDataUrl: imageDataUrl || undefined, visualize, signal: ctl.signal }, (evt) => {
        if (req !== startReqRef.current) return;
        setGenerating((g) => (g ? { ...g, stage: evt.stage || g.stage, detail: evt.detail || g.detail } : g));
      });
      if (req !== startReqRef.current) return;
      setGenerating(null); abortRef.current = null;
      if (final.kind === 'none') {
        fail({ tone: 'info', title: '这好像不是一道题', message: final.message || '没看到可以学习的题目。换个说法，或者直接写下题目。' });
        return;
      }
      if (final.session) {
        applySession(final.session);
        upsertSession(final.session);
        setText(''); setImage(null);
        refreshSessions();
        if (final.instant) flash(final.cached ? '已打开你之前学过的这节课' : '现成的互动课，直接开始');
      }
    } catch (e) {
      if (req !== startReqRef.current) return;
      setGenerating(null); abortRef.current = null;
      if (e?.name === 'AbortError') {
        fail({ tone: 'info', title: '已取消', message: '刚才写的问题和图片都还留着，想好了随时再开始。' });
        return;
      }
      fail({ tone: 'error', title: '这次没有成功', message: e?.message || '再试一次吧。', hint: e?.hint || '', retry: true });
    }
  }, [visualize, applySession, upsertSession, refreshSessions, flash]);

  const cancelGeneration = () => {
    const ctl = abortRef.current;
    if (!ctl) return;
    startReqRef.current += 1;
    abortRef.current = null;
    ctl.abort();
    setGenerating(null);
    const n = { tone: 'info', title: '已取消', message: '刚才写的问题和图片都还留着，想好了随时再开始。' };
    if (sessionRef.current) flash(n.message); else setNotice(n);
  };

  const onPickFile = async (file) => {
    if (!file || !file.type.startsWith('image/')) return;
    if (file.size > 20 * 1024 * 1024) {
      setNotice({ tone: 'warn', title: '图片太大了', message: '请选一张 20MB 以内的照片，或者直接把题目写下来。' });
      return;
    }
    setNotice(null);
    const req = ++pickReqRef.current;
    try {
      const dataUrl = await fileToDataUrl(file);
      const q = await checkImageQuality(dataUrl);
      if (req !== pickReqRef.current) return;
      if (!q.ok) {
        setImage(null);
        setNotice({ tone: 'warn', title: '这张照片看不出题目', message: q.reason, retryPhoto: true });
        return;
      }
      setImage(dataUrl);
      if (IS_MOBILE) { setText(''); start({ input: '', imageDataUrl: dataUrl }); }
    } catch {
      setNotice({ tone: 'error', title: '图片没有读进来', message: '换一张 JPG 或 PNG 试试，或者直接把题目写下来。' });
    }
  };

  const goHome = () => {
    openReqRef.current += 1;
    startReqRef.current += 1;
    pickReqRef.current += 1;
    if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; setGenerating(null); }
    askCtlRef.current?.abort(); askCtlRef.current = null; askReqRef.current += 1;
    applySession(null);
    setNotice(null); setText(''); setImage(null); setLoadingSession(false);
  };

  const openCourse = (c) => {
    if (c._type === 'library' || c.question) { setText(c.question); start({ input: c.question }); }
    else openSession(c.id);
  };

  const deleteCourse = async (id) => {
    try {
      await deleteSession(id);
      openReqRef.current += 1;
      setSessions((prev) => prev.filter((s) => s.id !== id));
      if (sessionRef.current?.id === id) applySession(null);
      await refreshSessions();
      flash('已删除');
    } catch (e) { flash(e?.message || '删除没有成功'); }
  };

  const spec = session?.spec;
  const isLesson = Boolean(spec) && session?.kind !== 'homework';
  const graded = Boolean(session?.assessment?.graded);
  const hasQuiz = Boolean(spec && (spec.assessment || []).some((q) => q.type === 'mcq' && Array.isArray(q.options) && q.options.length >= 2));

  const onVars = useCallback((v) => { if (v && typeof v === 'object') varsRef.current = v; }, []);
  const applyActions = useCallback((actions) => {
    if (!Array.isArray(actions)) return;
    for (const a of actions) {
      if (!a || !a.op) continue;
      if (a.op === 'setVar') apiRef.current?.call('setVar', a.id, a.value);
      else if (a.op === 'setVars' && a.values) { for (const [k, v] of Object.entries(a.values)) apiRef.current?.call('setVar', k, v); }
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
      setGradeError({ message: e?.message || '批改没有完成，请再试一次。', code: e?.code });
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

  const mode = generating ? 'gen' : session?.kind === 'homework' ? 'homework' : isLesson ? 'lesson' : 'home';

  return (
    <div className="app">
      <header className={`topbar mode-${mode}`}>
        <div className="topbar-inner">
          <div className="brand">
            <BrandMark />
            <span className="brand-text">
              <span className="brand-name">开窍</span>
              <span className="brand-sub">具体题目的形象化辅导</span>
            </span>
          </div>
        </div>
      </header>

      <div className="app-body">
        <div className="app-main">
          {generating ? (
            <GenerationView job={generating} onCancel={cancelGeneration} />
          ) : loadingSession && !session ? (
            <div className="page-loading"><div className="spinner" /><span>正在打开…</span></div>
          ) : session?.kind === 'homework' && session.homework ? (
            <HomeworkView hw={session.homework} onLesson={(q) => start({ input: q })} onHome={goHome} />
          ) : isLesson ? (
            <LessonView
              session={session} spec={spec} graded={graded} hasQuiz={hasQuiz}
              onOpenQuiz={openQuiz}
              chat={chat} asking={asking} onSend={send} followups={followups}
              apiRef={apiRef} onVars={onVars} onHome={goHome}
            />
          ) : (
            <HomeView
              text={text}
              onText={(v) => { setText(v); if (notice && notice.tone !== 'info') setNotice(null); }}
              image={image}
              onRemoveImage={() => { pickReqRef.current += 1; setImage(null); }}
              onSubmit={() => start({ input: text, imageDataUrl: image })}
              onPickFileClick={() => fileRef.current?.click()}
              onPasteFile={(f) => onPickFile(f)}
              onCamera={() => camRef.current?.click()}
              visualize={visualize} onVisualize={setVisualize}
              isMobile={IS_MOBILE}
              notice={notice} onDismissNotice={() => setNotice(null)}
              onRetryPhoto={() => (IS_MOBILE ? camRef.current?.click() : fileRef.current?.click())}
              loading={loadingSession}
              sessions={sessions}
              sessionsLoaded={sessionsLoaded}
              sessionsError={sessionsError}
              onRetrySessions={refreshSessions}
              library={library}
              libraryError={libraryError}
              onRetryLibrary={loadLibrary}
              onOpenCourse={openCourse}
              onDeleteCourse={deleteCourse}
            />
          )}
        </div>
      </div>

      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { onPickFile(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { onPickFile(e.target.files?.[0]); e.target.value = ''; }} />

      {quizOpen && spec && (
        <QuizOverlay
          key={`quiz-${session.id}-${quizEpoch}`}
          spec={spec} answers={answers} onAnswer={onAnswer}
          onClose={() => setQuizOpen(false)} onSubmit={submitQuiz} grading={grading} results={results} summary={summary}
          graded={graded} onRetake={retakeQuiz}
        />
      )}
      {toast && <div className="toast" key={toast.id} role="status">{toast.text}</div>}
    </div>
  );
}
