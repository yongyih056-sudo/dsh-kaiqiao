// Wrap an AI-generated demo fragment in a locked-down document. The iframe uses
// sandbox="allow-scripts" (opaque origin) and this CSP blocks network/navigation;
// the only parent message is a small runtime-error report.

// CSP policy copied from WeduBoard's AGPL-3.0 demo vendor (see THIRD-PARTY-NOTICES.md).
export const DEMO_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'; frame-src 'none'";

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

const BASE_STYLE = 'html,body{margin:0;min-height:100%;}*,*::before,*::after{box-sizing:border-box;}';

const ERROR_BRIDGE = '<script>(function(){function send(m){try{parent.postMessage({type:"kq-demo-error",message:String(m||"").slice(0,300)},"*")}catch(e){}}window.addEventListener("error",function(e){send(e.message||"脚本运行出错")});window.addEventListener("unhandledrejection",function(e){send((e.reason&&e.reason.message)||"异步操作出错")});})();</script>';

export function buildDemoSrcDoc(html) {
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="'
    + DEMO_POLICY + '"><style>' + BASE_STYLE + '</style></head><body>' + ERROR_BRIDGE + String(html || '') + '</body></html>';
}

export function buildStandaloneDemo(html, title) {
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="'
    + DEMO_POLICY + '"><title>' + escapeHtml(title || '互动演示') + '</title><style>' + BASE_STYLE + '</style></head><body>'
    + String(html || '') + '</body></html>';
}
