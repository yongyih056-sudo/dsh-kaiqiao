import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: { client: 'src/client/index.jsx' },
  outDir: '.',
  format: 'cjs',
  platform: 'browser',
  dts: false,
  sourcemap: false,
  minify: true,
  clean: false,
  deps: {
    neverBundle: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis'],
    alwaysBundle: ['katex'],
  },
  outputOptions: {
    entryFileNames: 'client.js',
    banner: "window.__ModuleLoader__.load({ id: 'dsh-kaiqiao', factory: (require) => {",
    footer: 'return module.exports; } });',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
  },
});
