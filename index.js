import path from 'node:path';
import os from 'node:os';
import { setDshLlm } from './app/server/llm.mjs';

export const name = 'dsh-kaiqiao';
export const inject = ['llm', 'agentDefaultModel'];

export async function apply(ctx) {
  process.env.KAIQIAO_DATA_DIR = process.env.KAIQIAO_DATA_DIR || path.join(os.homedir(), '.dsh', 'kaiqiao');

  const selection = ctx.agentDefaultModel.currentSelection();
  setDshLlm(ctx.llm, selection);

  const { handler } = await import('./app/server/app.mjs');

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
