// No-model regression tests for passing KaiQiao photos through the DSH model service.
// Run with: node tests/dsh-image-messages.mjs
//
// The bug this guards against: prompts used OpenAI-style image_url parts, but the DSH
// adapter only kept each part's text and silently dropped the photo. A clear problem
// photo therefore reached the model as "(见图片)" and was judged "not a question".

import assert from 'node:assert/strict';
import { setDshLlm, chat, chatStream, MODELS } from '../app/server/llm.mjs';
import { triageMessages, homeworkMessages, plannerMessages } from '../app/server/prompts.mjs';

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const pngDataUrl = `data:image/png;base64,${Buffer.from(PNG_BYTES).toString('base64')}`;

let captured = null;
let saved = [];
const attachments = {
  async saveImage(input) {
    saved.push(input);
    return {
      attachmentId: `att-${saved.length}`,
      mediaType: input.mediaType,
      bytes: input.data.length,
      width: 913,
      height: 565,
    };
  },
};

let effortIds = ['off', 'low', 'high', 'max'];
let finishKinds = [];
const llm = {
  async resolveModelInfo() {
    return { reasoning: { efforts: effortIds.map((id) => ({ id, name: id })) } };
  },
  stream(options) {
    captured = options;
    const finishKind = finishKinds.shift() || 'stop';
    return (async function* () {
      yield { type: 'text-delta', index: 0, text: '{"kind":"lesson"}' };
      yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 4 } };
      yield { type: 'finish', reason: { kind: finishKind } };
    })();
  },
};

setDshLlm(llm, { provider: 'mock-provider', model: 'mock-vision' }, attachments);

async function run(messages) {
  captured = null;
  const out = await chat({ model: MODELS.vision, messages, maxTokens: 100 });
  return { out, request: captured };
}

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.error(`FAIL ${name} — ${e.message}`);
  }
}

// 1. Every image-bearing prompt becomes a real DSH image block, not just text.
for (const [name, build] of [
  ['triage', () => triageMessages({ input: '', imageDataUrl: pngDataUrl })],
  ['planner', () => plannerMessages({ input: '', imageDataUrl: pngDataUrl })],
  ['homework', () => homeworkMessages({ input: '', imageDataUrl: pngDataUrl, questions: [{ id: '1', text: 'x' }] })],
]) {
  const { out, request } = await run(build());
  check(`${name}: image reaches the DSH request as an ImageBlock`, () => {
    assert.equal(out.content, '{"kind":"lesson"}');
    const user = request.messages.find((m) => m.role === 'user');
    assert.ok(user, 'user message missing');
    const image = user.content.find((b) => b.type === 'image');
    assert.ok(image, 'image block missing — photo was dropped');
    assert.equal(image.attachment.attachmentId, 'att-1');
    assert.equal(image.attachment.mediaType, 'image/png');
    assert.deepEqual([...saved[0].data], [...PNG_BYTES], 'decoded bytes changed');
    assert.equal(saved[0].mediaType, 'image/png');
    assert.equal(user.content[0].type, 'text');
  });
}

// 2. Repeating the same photo reuses the durable attachment reference.
const savedBefore = saved.length;
await run(plannerMessages({ input: '', imageDataUrl: pngDataUrl }));
check('same photo is persisted once (cache hit)', () => {
  assert.equal(saved.length, savedBefore);
});

// 3. Text-only prompts keep working and do not create attachments.
const textOnly = await run(plannerMessages({ input: '二次函数怎么求最值？' }));
check('text-only prompt still has no image block', () => {
  const user = textOnly.request.messages.find((m) => m.role === 'user');
  assert.equal(user.content.some((b) => b.type === 'image'), false);
  assert.ok(user.content.some((b) => b.type === 'text' && b.text.includes('二次函数')));
  assert.equal(saved.length, savedBefore);
});

// 4. Planner retry history keeps the original image and adds a text-only follow-up.
const retryMessages = [
  ...triageMessages({ input: '', imageDataUrl: pngDataUrl }),
  { role: 'assistant', content: '{"kind":"none"}' },
  { role: 'user', content: '上面的 JSON 有以下问题，请修正后重新输出完整 JSON。' },
];
const retry = await run(retryMessages);
check('retry history keeps image on the first user turn only', () => {
  const users = retry.request.messages.filter((m) => m.role === 'user');
  assert.equal(users.length, 2);
  assert.equal(users[0].content.some((b) => b.type === 'image'), true);
  assert.equal(users[1].content.some((b) => b.type === 'image'), false);
  assert.equal(retry.request.messages.find((m) => m.role === 'assistant').content[0].text, '{"kind":"none"}');
});

// 5. Attachment admission failures surface as a typed error instead of a silent drop.
const failingAttachments = {
  async saveImage() {
    const e = new Error('too large');
    e.code = 'IMAGE_TOO_LARGE';
    throw e;
  },
};
setDshLlm(llm, { provider: 'mock-provider', model: 'mock-vision' }, failingAttachments);
const uniqueDataUrl = `data:image/jpeg;base64,${Buffer.from([1, 2, 3, 4, 5]).toString('base64')}`;
await assert.rejects(
  () => chat({ model: MODELS.vision, messages: triageMessages({ input: '', imageDataUrl: uniqueDataUrl }), maxTokens: 100 }),
  (e) => e?.status === 413,
);
check('oversized image is reported, not silently ignored', () => true);

// 6. Missing attachment service is also a loud failure.
setDshLlm(llm, { provider: 'mock-provider', model: 'mock-vision' }, null);
await assert.rejects(
  () => chat({ model: MODELS.vision, messages: triageMessages({ input: '', imageDataUrl: uniqueDataUrl }), maxTokens: 100 }),
  (e) => e?.status === 500,
);
check('missing attachment service is reported, not silently ignored', () => true);

// 7. The planner/tutor ask for "none"; DSH names that effort "off". Honouring the
// request is what keeps a complex lesson from spending 6000 tokens on hidden reasoning.
setDshLlm(llm, { provider: 'mock-provider', model: 'mock-vision' }, attachments);
const plannerNoThink = plannerMessages({ input: '一道二次函数综合题', imageDataUrl: undefined });
const effortProbe = await run(plannerNoThink);
check('no explicit effort keeps the selected default', () => {
  assert.equal(effortProbe.request.reasoningEffort, undefined);
});

const requestedNone = await chat({
  model: MODELS.architect,
  messages: plannerNoThink,
  maxTokens: 6000,
  extra: { reasoning_effort: 'none' },
});
check('planner reasoning_effort "none" maps to DSH "off"', () => {
  assert.equal(captured.reasoningEffort, 'off');
  assert.equal(requestedNone.content, '{"kind":"lesson"}');
});

const streamedNone = await chatStream({
  model: MODELS.tutor,
  messages: [{ role: 'user', content: '为什么？' }],
  maxTokens: 2500,
  extra: { reasoning_effort: 'none' },
  onDelta: () => {},
});
check('tutor streaming also forwards reasoning_effort', () => {
  assert.equal(captured.reasoningEffort, 'off');
  assert.equal(streamedNone.content, '{"kind":"lesson"}');
});

setDshLlm(llm, { provider: 'mock-provider', model: 'mock-vision', reasoningEffort: 'high' }, attachments);
const selectedHigh = await run(plannerNoThink);
check('selected reasoning effort is still used when nothing is requested', () => {
  assert.equal(selectedHigh.request.reasoningEffort, 'high');
});

effortIds = ['low', 'high'];
const fallbackLow = await chat({
  model: MODELS.architect,
  messages: plannerNoThink,
  maxTokens: 6000,
  extra: { reasoning_effort: 'none' },
});
check('model without "off" falls back to its lowest effort', () => {
  assert.equal(captured.reasoningEffort, 'low');
  assert.equal(fallbackLow.content, '{"kind":"lesson"}');
});

// 8. A max-tokens finish gets a larger budget instead of handing a truncated lesson to JSON parsing.
finishKinds = ['max-tokens', 'stop'];
const retried = await chat({ model: MODELS.architect, messages: plannerNoThink, maxTokens: 100 });
check('max-tokens finish retries with a larger budget', () => {
  assert.equal(retried.content, '{"kind":"lesson"}');
  assert.equal(captured.maxTokens, 300);
});

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
