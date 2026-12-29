// Instant lesson library: verified interactive lessons bundled with the app so the most
// common questions open in milliseconds instead of waiting for a model to write a new page.

import fs from 'node:fs';

const FILE = new URL('./instant/lessons.json', import.meta.url);
let DATA = { lessons: [] };
try {
  DATA = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch (e) {
  console.warn('[library] instant lessons not loaded:', e.message);
}

const RULES = {
  meeting: (t) => /(相遇|相向|迎面|对面走来|同时出发)/.test(t) && /(米|千米|公里|速度|分钟|小时)/.test(t),
  trapezoid: (t) => /梯形/.test(t) && /(面积|上底|下底|拼)/.test(t),
  quadratic: (t) => /(二次函数|抛物线)/.test(t) && !/(动点|线段|垂线|最大值|几何|坐标|三角形|直线|交于|经过点)/.test(t) && t.length <= 70,
  photosynthesis: (t) => /(光合作用|叶绿体|光反应|暗反应|卡尔文)/.test(t),
  presentperfect: (t) => /(现在完成时|一般过去时|have\s+(lost|done|been)|has\s+(lost|done|been))/i.test(t),
  chart: (t) => /(统计图|扇形图|条形图|折线图|饼图)/.test(t),
  particles: (t) => /(配平|化学方程式|微观粒子|原子数|分子构成)/.test(t),
  forces: (t) => /(受力分析|受力图|受到的力|受哪些力)/.test(t),
  placevalue: (t) => /(数位|位值|万位|千位|百位)/.test(t),
  vertical: (t) => /(竖式)/.test(t),
};

export function normalizeQuestion(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。．.!！?？、；;：:"'“”‘’（）()【】\[\]《》<>]/g, '');
}

export function listLibrary() {
  return DATA.lessons.map((l) => ({
    id: l.id,
    title: l.title,
    subject: l.subject,
    summary: l.summary,
    question: l.question,
  }));
}

/** Find a bundled lesson for a text question. Returns the lesson record or null. */
export function matchLibrary(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  for (const l of DATA.lessons) {
    if (normalizeQuestion(t) === normalizeQuestion(l.question)) return l;
  }
  for (const l of DATA.lessons) {
    const rule = RULES[l.id];
    if (rule && rule(t)) return l;
  }
  return null;
}

