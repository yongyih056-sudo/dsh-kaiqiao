// Standalone phone page served by the one-time relay server. No build step and no
// external assets: the phone only needs a browser and the token in its URL.

export function renderRelayPage(state = 'pending') {
  const s = state === 'sent' || state === 'claimed' ? state : state === 'expired' ? 'expired' : 'pending';
  const done = s === 'sent' || s === 'claimed';
  const expired = s === 'expired';
  const title = expired ? '二维码已过期' : '拍下题目';
  const status = expired ? '请回到电脑上重新生成二维码' : done ? '已发给电脑' : '拍完自动传回电脑';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#f6f8fc">
<title>${title} · 开窍</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #f5f7fb; --surface: #ffffff; --ink: #0f1115; --muted: #5a6068;
    --line: rgba(15, 23, 42, .1); --primary: #2b58c4; --primary-2: #6a4bd8;
    --soft: #eaf1fe; --shadow: 0 18px 40px -22px rgba(24, 40, 80, .35);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0f1115; --surface: #181c23; --ink: #f2f5fa; --muted: #a6adba;
      --line: rgba(255, 255, 255, .12); --soft: rgba(122, 170, 255, .12);
      --shadow: 0 18px 40px -22px rgba(0, 0, 0, .8);
    }
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body { margin: 0; min-height: 100%; }
  body {
    min-height: 100dvh; display: flex; flex-direction: column;
    background:
      radial-gradient(680px 360px at 88% -10%, color-mix(in srgb, var(--primary) 12%, transparent), transparent 68%),
      var(--bg);
    color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  }
  .page { flex: 1; display: flex; flex-direction: column; width: 100%; max-width: 520px; margin: 0 auto; padding: max(20px, env(safe-area-inset-top)) 22px max(26px, env(safe-area-inset-bottom)); }
  .brand { display: flex; align-items: center; gap: 10px; font-size: 17px; font-weight: 800; letter-spacing: .01em; }
  .avatar {
    position: relative; display: inline-grid; place-items: center; width: 36px; height: 36px; flex: none;
    border-radius: 34%; background: linear-gradient(145deg, #2f63d9, var(--primary-2)); color: #fff;
    font-size: 19px; font-weight: 800; line-height: 1;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, .35), inset 0 0 0 1px rgba(255, 255, 255, .16), 0 5px 12px -5px rgba(43, 88, 196, .6);
  }
  .avatar svg { position: absolute; top: -4px; right: -4px; width: 12px; height: 12px; color: #ffcf5c; filter: drop-shadow(0 1px 1px rgba(0, 0, 0, .18)); }
  .hero { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 28px 0 22px; }
  h1 { margin: 0; font-size: clamp(30px, 8vw, 38px); font-weight: 800; letter-spacing: -.03em; line-height: 1.2; }
  .status { min-height: 24px; margin: 12px 0 0; color: var(--muted); font-size: 15px; line-height: 1.6; }
  .preview { width: 100%; max-width: 320px; margin: 22px 0 2px; aspect-ratio: 4 / 3; border-radius: 20px; overflow: hidden; background: #11151c; box-shadow: var(--shadow); display: grid; place-items: center; }
  .preview[hidden] { display: none; }
  .preview img { display: block; width: 100%; height: 100%; object-fit: contain; }
  .actions { display: flex; flex-direction: column; gap: 12px; margin-top: 8px; }
  .actions[hidden] { display: none; }
  .shoot, .album {
    display: flex; align-items: center; justify-content: center; gap: 10px; min-height: 58px; padding: 0 18px;
    border-radius: 17px; font-size: 17px; font-weight: 700; cursor: pointer; user-select: none;
    transition: transform .12s ease, opacity .15s ease;
  }
  .shoot { background: var(--primary); color: #fff; box-shadow: 0 12px 24px -12px color-mix(in srgb, var(--primary) 80%, transparent); }
  .album { background: var(--surface); color: var(--ink); border: 1px solid var(--line); }
  .shoot:active, .album:active { transform: scale(.985); }
  .shoot.busy, .album.busy { opacity: .55; pointer-events: none; }
  .shoot:focus-within, .album:focus-within { outline: 3px solid color-mix(in srgb, var(--primary) 42%, transparent); outline-offset: 2px; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
  @media (prefers-reduced-motion: reduce) { .shoot, .album { transition: none; } }
</style>
</head>
<body data-state="${s}">
<main class="page">
  <header class="brand">
    <span class="avatar" aria-hidden="true">窍<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 .8l1.4 3.8L11.2 6 7.4 7.4 6 11.2 4.6 7.4.8 6l3.8-1.4z" fill="currentColor"/></svg></span>
    <span>开窍</span>
  </header>
  <section class="hero">
    <h1>${title}</h1>
    <div class="preview" id="preview" hidden><img id="shot" alt="刚拍的照片"></div>
    <p class="status" id="status" role="status" aria-live="polite">${status}</p>
  </section>
  <div class="actions" id="actions"${done || expired ? ' hidden' : ''}>
    <label class="shoot" id="shootLabel">
      <input class="sr-only" id="camera" type="file" accept="image/*" capture="environment">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l1.8-2.6h6.4L17 8h3v11H4z"/><circle cx="12" cy="13.3" r="3.3"/></svg>
      <span>拍照</span>
    </label>
    <label class="album" id="albumLabel">
      <input class="sr-only" id="album" type="file" accept="image/*">
      <span>从相册选</span>
    </label>
  </div>
</main>
<script>
(function () {
  var body = document.body;
  var camera = document.getElementById('camera');
  var album = document.getElementById('album');
  var statusEl = document.getElementById('status');
  var preview = document.getElementById('preview');
  var shot = document.getElementById('shot');
  var actions = document.getElementById('actions');
  var shootLabel = document.getElementById('shootLabel');
  var albumLabel = document.getElementById('albumLabel');
  var busy = false;
  var done = body.dataset.state === 'sent' || body.dataset.state === 'claimed';
  var expired = body.dataset.state === 'expired';
  function setStatus(text) { statusEl.textContent = text; }
  function setBusy(value) {
    busy = value;
    shootLabel.classList.toggle('busy', value);
    albumLabel.classList.toggle('busy', value);
    camera.disabled = value;
    album.disabled = value;
  }
  function showDone() {
    done = true;
    actions.hidden = true;
    body.classList.add('is-sent');
    setStatus('已发给电脑');
  }
  function loadImage(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('load failed')); };
      img.src = url;
    });
  }
  async function prepare(file) {
    if (!file || (file.type && file.type.indexOf('image/') !== 0)) throw new Error('请选择一张照片。');
    var url = URL.createObjectURL(file);
    try {
      var img = await loadImage(url);
      var max = 1800;
      var iw = img.naturalWidth || img.width || 1;
      var ih = img.naturalHeight || img.height || 1;
      var scale = Math.min(1, max / Math.max(iw, ih));
      var w = Math.max(1, Math.round(iw * scale));
      var h = Math.max(1, Math.round(ih * scale));
      var canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no canvas');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      var out = canvas.toDataURL('image/jpeg', 0.86);
      if (!out || out.length > 11.5 * 1024 * 1024) throw new Error('照片太大了，请换一张小一点的照片。');
      return out;
    } catch (e) {
      if (e && e.message && (e.message.indexOf('照片太大') === 0 || e.message === 'no canvas')) throw e;
      throw new Error('这张照片暂时读不了，请换一张，或在相册里导出为 JPG 再试。');
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  async function handle(file) {
    if (!file || busy || done || expired) return;
    setBusy(true);
    setStatus('正在处理照片…');
    try {
      var dataUrl = await prepare(file);
      shot.src = dataUrl;
      preview.hidden = false;
      setStatus('正在发给电脑…');
      var opts = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageDataUrl: dataUrl }),
      };
      var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = 0;
      if (ctl) {
        opts.signal = ctl.signal;
        timer = setTimeout(function () { ctl.abort(); }, 25000);
      }
      var res;
      try {
        res = await fetch(location.pathname.replace(/\\/+$/, '') + '/photo', opts);
      } catch (err) {
        if (err && err.name === 'AbortError') throw new Error('发送超时，请再试一次。');
        throw new Error('发送失败，请检查 Wi-Fi 后再试一次。');
      } finally {
        if (timer) clearTimeout(timer);
      }
      var data = null;
      try { data = await res.json(); } catch (e) { /* ignore */ }
      if (!res.ok) {
        if (res.status === 404 || res.status === 410) {
          setStatus('二维码已过期，请在电脑上重新打开。');
          actions.hidden = true;
          return;
        }
        throw new Error((data && data.error) || '发送失败，请再试一次。');
      }
      showDone();
    } catch (e) {
      setStatus((e && e.message) || '发送失败，请再试一次。');
      setBusy(false);
    }
  }
  camera.addEventListener('change', function () { handle(camera.files && camera.files[0]); camera.value = ''; });
  album.addEventListener('change', function () { handle(album.files && album.files[0]); album.value = ''; });
  if (done) showDone();
})();
</script>
</body>
</html>`;
}
