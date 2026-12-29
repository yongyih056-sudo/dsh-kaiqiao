// Client-side photo sanity check. A wall / pocket / blurry blank photo is rejected in ~100ms
// instead of waiting a minute for a vision model to say "没看到题目".

export async function checkImageQuality(dataUrl) {
  try {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const scale = Math.min(1, 480 / Math.max(img.width, img.height));
    const W = Math.max(1, Math.round(img.width * scale));
    const H = Math.max(1, Math.round(img.height * scale));
    if (W < 48 || H < 48) return { ok: false, reason: '图片太小了，看不清题目。请靠近一点重拍。' };
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;
    const g = new Float32Array(W * H);
    let sum = 0;
    for (let i = 0; i < W * H; i++) {
      const v = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
      g[i] = v; sum += v;
    }
    const mean = sum / (W * H);
    let sd = 0;
    for (let i = 0; i < g.length; i++) sd += (g[i] - mean) ** 2;
    sd = Math.sqrt(sd / g.length);
    let maxGrad = 0; let strong = 0; let n = 0;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        const gx = Math.abs(g[i + 1] - g[i - 1]);
        const gy = Math.abs(g[i + W] - g[i - W]);
        const m = Math.hypot(gx, gy);
        if (m > maxGrad) maxGrad = m;
        if (m > 30) strong++;
        n++;
      }
    }
    if (mean < 14) return { ok: false, reason: '照片太暗了，几乎看不清内容。开一下灯或换个亮一点的地方重拍。' };
    if (maxGrad < 18 || strong / Math.max(1, n) < 0.0005) {
      return { ok: false, reason: '这张照片里几乎全是同一种颜色，看不出题目。请对准题目或作业页重拍一张。' };
    }
    return { ok: true };
  } catch {
    // A browser that cannot decode the photo cannot show it either; fail closed with a clear reason.
    return { ok: false, reason: '这张照片读不出来，请换一张 JPG 或 PNG 照片。' };
  }
}
