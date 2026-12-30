import path from 'node:path';
import os from 'node:os';
import { setDshLlm } from './app/server/llm.mjs';
import { publicErrorForCode } from './app/server/errors.mjs';

export const name = 'dsh-kaiqiao';
export const inject = ['llm', 'agentDefaultModel', 'attachments', 'tools'];

function abortError() {
  const e = new Error('The operation was aborted');
  e.name = 'AbortError';
  return e;
}
function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError();
}

export async function apply(ctx) {
  process.env.KAIQIAO_DATA_DIR = process.env.KAIQIAO_DATA_DIR || path.join(os.homedir(), '.dsh', 'kaiqiao');

  // Pass live getters: the default model can change in DSH settings at any time and
  // must not be snapshotted when the plugin loads.
  setDshLlm(ctx.llm, () => ctx.agentDefaultModel.currentSelection(), () => ctx.attachments);

  const { handler } = await import('./app/server/app.mjs');
  const { closeAllRelays } = await import('./app/server/relay.mjs');
  const { planLesson } = await import('./app/server/pipeline/planner.mjs');
  const { generateDemo } = await import('./app/server/pipeline/demo.mjs');
  const { checkHomework } = await import('./app/server/pipeline/triage.mjs');
  const { createSession } = await import('./app/server/store.mjs');
  ctx.effect(() => () => { closeAllRelays(); });

  const tool = {
    name: 'kaiqiao_lesson',
    description: 'Generate an interactive KaiQiao lesson for one specific problem or concept. Use when the user asks to visualize or explain a single problem, a single concept, or one photo of a problem. Do not use for whole-course planning or multi-topic teaching (dsh-Grind covers that). Returns a session id; tell the user to open the KaiQiao panel and find it under 最近的问题.',
    parameters: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'The specific problem or concept to explain.' },
        imageDataUrl: { type: 'string', description: 'Optional image data URL of the problem.' },
        visualize: { type: 'boolean', description: 'Whether to use an interactive visual (default true).' },
      },
      required: [],
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    presentCall: (args) => {
      // Never surface the (multi-megabyte) photo data URL in the call card.
      const { imageDataUrl, ...rest } = args && typeof args === 'object' ? args : {};
      return {
        card: 'generic',
        title: 'KaiQiao lesson',
        kind: 'other',
        rawInput: rest,
      };
    },
    execute: async (raw, exec) => {
      if (raw?.input !== undefined && raw?.input !== null && typeof raw.input !== 'string') {
        throw new Error('input must be a string.');
      }
      if (raw?.imageDataUrl !== undefined && raw?.imageDataUrl !== null && typeof raw.imageDataUrl !== 'string') {
        throw new Error('imageDataUrl must be a string.');
      }
      const input = String(raw?.input || '').trim();
      const imageDataUrl = typeof raw?.imageDataUrl === 'string' ? raw.imageDataUrl : undefined;
      if (!input && !imageDataUrl) throw new Error('Provide input or imageDataUrl.');
      if (input.length > 20000) throw new Error('The problem description is too long; please keep it under 20,000 characters.');
      if (imageDataUrl !== undefined) {
        if (!/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(imageDataUrl)) throw new Error('imageDataUrl must be a base64 image data URL (PNG, JPEG, WebP or GIF).');
        if (imageDataUrl.length > 12 * 1024 * 1024) throw new Error('The image is too large; please provide a smaller photo.');
      }
      const visualize = raw?.visualize !== false;
      const signal = exec?.signal;
      throwIfAborted(signal);
      const planned = await planLesson({ input, imageDataUrl, visualize, signal });
      throwIfAborted(signal);
      if (planned.kind === 'none') {
        return { ok: true, kind: 'none', message: planned.note || 'No problem found.' };
      }
      if (planned.kind === 'homework') {
        const homework = await checkHomework({ input, imageDataUrl, questions: planned.questions, signal });
        throwIfAborted(signal);
        const session = createSession({
          kind: 'homework', title: homework.title || '作业检查', subject: homework.subject || '', input,
          hasImage: Boolean(imageDataUrl), learnerId: 'default', homework, messages: [],
        });
        return { ok: true, kind: 'homework', sessionId: session.id, title: session.title };
      }
      if (planned.kind !== 'lesson' || !planned.spec) throw new Error(planned.errorCode || 'generation failed');
      throwIfAborted(signal);
      const session = createSession({
        kind: 'lesson', title: planned.spec.meta?.title || '互动课', input, visualize,
        hasImage: Boolean(imageDataUrl), learnerId: 'default', spec: planned.spec, verification: planned.verification, messages: [],
      });
      return {
        ok: true, kind: 'lesson', sessionId: session.id, title: session.title,
        tool: session.spec?.experience?.visual?.tool || null,
        verification: session.verification?.status || null,
      };
    },
  };

  const tools = ctx.get('tools');
  if (tools) {
    const demoTool = {
      name: 'kaiqiao_demo',
      description: 'Generate an interactive HTML demo (a hands-on presentation) for one specific problem or concept. Use when the user asks for an interactive presentation/demo or a WeduBoard-style courseware. Returns a session id; tell the user to open the KaiQiao panel and find it under 最近的问题. For regular interactive lessons use kaiqiao_lesson.',
      parameters: {
        type: 'object',
        properties: {
          input: { type: 'string', description: 'The specific problem or concept to turn into an interactive demo.' },
          imageDataUrl: { type: 'string', description: 'Optional image data URL of the problem.' },
          request: { type: 'string', description: 'Optional extra request, e.g. what to emphasize or change.' },
        },
        required: [],
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      presentCall: (args) => {
        const { imageDataUrl, ...rest } = args && typeof args === 'object' ? args : {};
        return { card: 'generic', title: 'KaiQiao interactive demo', kind: 'other', rawInput: rest };
      },
      execute: async (raw, exec) => {
        if (raw?.input !== undefined && raw?.input !== null && typeof raw.input !== 'string') throw new Error('input must be a string.');
        if (raw?.imageDataUrl !== undefined && raw?.imageDataUrl !== null && typeof raw.imageDataUrl !== 'string') throw new Error('imageDataUrl must be a string.');
        const input = String(raw?.input || '').trim();
        const imageDataUrl = typeof raw?.imageDataUrl === 'string' ? raw.imageDataUrl : undefined;
        const request = String(raw?.request || '').trim();
        if (!input && !imageDataUrl) throw new Error('Provide input or imageDataUrl.');
        if (input.length > 20000) throw new Error('The problem description is too long; please keep it under 20,000 characters.');
        if (request.length > 2000) throw new Error('The request is too long; please keep it under 2,000 characters.');
        if (imageDataUrl !== undefined) {
          if (!/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(imageDataUrl)) throw new Error('imageDataUrl must be a base64 image data URL (PNG, JPEG, WebP or GIF).');
          if (imageDataUrl.length > 12 * 1024 * 1024) throw new Error('The image is too large; please provide a smaller photo.');
        }
        const signal = exec?.signal;
        throwIfAborted(signal);
        const out = await generateDemo({ input, imageDataUrl, request, signal });
        throwIfAborted(signal);
        if (out.kind !== 'demo') {
          const err = publicErrorForCode(out.errorCode || 'generation_failed');
          throw new Error(out.errorCode === 'generation_failed' ? '这次没能生成互动演示，请再试一次。' : err.message);
        }
        const d = out.demo;
        const session = createSession({
          kind: 'demo', title: d.title || '互动演示', input: input || d.question || d.title,
          hasImage: Boolean(imageDataUrl), learnerId: 'default',
          spec: {
            meta: { title: d.title, subject: d.subject, summary: d.summary, domain: 'other', question: d.question || input },
            experience: { kind: 'demo', html: d.html, title: d.title },
            contract: { vars: [] }, solution: { answer: '', steps: [] },
            tutor: { opening: '', followups: [] }, assessment: [],
          },
          verification: out.verification, messages: [],
        });
        return { ok: true, kind: 'demo', sessionId: session.id, title: session.title };
      },
    };
    const registry = {
      get: (name) => (name === 'kaiqiao_lesson' ? tool : name === 'kaiqiao_demo' ? demoTool : undefined),
      getAll: () => [tool, demoTool],
    };
    ctx.effect(() => tools.include(registry));
  }

  const registerPrompt = (systemPrompt) => {
    ctx.effect(() => systemPrompt.section({
      name: 'kaiqiao:protocol',
      order: 660,
      interpolate: false,
      text: () => '开窍（KaiQiao）是具体题目的形象化辅导插件，和 dsh-Grind 是姊妹项目：开窍负责一道题/一个概念，dsh-Grind 负责整门课/整个板块。当用户想把一道具体的题、一个卡住的概念或一张题目照片变成可动手的互动讲解时，可以调用 kaiqiao_lesson 工具生成互动课；生成后告诉用户在左侧「开窍」面板的「最近的问题」里打开。如果用户要系统学一整门课或一个板块，不要调用 kaiqiao_lesson，请引导使用 dsh-Grind。',
    }));
  };
  const systemPrompt = ctx.get('systemPrompt');
  if (systemPrompt) registerPrompt(systemPrompt);
  else ctx.inject(['systemPrompt'], (scope) => registerPrompt(scope.get('systemPrompt')));

  const mount = (server) => {
    const dispose = server.register({
      kind: 'prefix',
      path: '/api/kaiqiao',
      auth: 'required',
      handler: (req, res) => handler(req, res),
    });
    ctx.effect(() => dispose);
  };

  const server = ctx.get('webServer');
  if (server) mount(server);
  else ctx.inject(['webServer'], (scope) => mount(scope.get('webServer')));
}
