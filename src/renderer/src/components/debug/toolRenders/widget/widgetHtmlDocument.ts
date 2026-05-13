import { WIDGET_DESIGN_CSS, WIDGET_SVG_FIT_CSS } from './widgetDesignCss'
import {
  WIDGET_MSG_ERROR,
  WIDGET_MSG_GENERIC,
  WIDGET_MSG_OPEN_LINK,
  WIDGET_MSG_RESIZE,
  WIDGET_MSG_SEND_PROMPT,
} from './widgetToolConstants'

export function getWidgetCodeLanguage(widgetCode: string): string {
  const trimmedCode = widgetCode.trimStart()
  return /^<svg[\s>]/i.test(trimmedCode) ? 'svg' : 'html'
}

/** Inline script injected in widget iframe `<head>`: bridge to host via postMessage. */
function bridgeHeadScript(): string {
  return (
    `window.sendPrompt=function(text){window.parent.postMessage({type:'${WIDGET_MSG_SEND_PROMPT}',prompt:String(text||'')},'*')};` +
    `window.openLink=function(url){window.parent.postMessage({type:'${WIDGET_MSG_OPEN_LINK}',url:String(url||'')},'*')};` +
    `window.widgetBridge={send:function(payload){window.parent.postMessage({type:'${WIDGET_MSG_GENERIC}',payload:payload},'*')}};` +
    `window.addEventListener('error',function(event){window.parent.postMessage({type:'${WIDGET_MSG_ERROR}',message:String(event.message||'Widget error')},'*')});`
  )
}

/** Inline script before `</body>`: ResizeObserver + load/resize callbacks → host height sync. */
function resizeTailScript(): string {
  return (
    `(function(){` +
    `function reportHeight(){` +
    `var h=Math.max(document.body.scrollHeight,document.documentElement.scrollHeight,document.body.offsetHeight,document.documentElement.offsetHeight);` +
    `window.parent.postMessage({type:'${WIDGET_MSG_RESIZE}',height:h},'*');` +
    `}` +
    `if(window.ResizeObserver){new ResizeObserver(reportHeight).observe(document.body);}` +
    `window.addEventListener('resize',reportHeight);` +
    `window.addEventListener('load',function(){setTimeout(reportHeight,120);setTimeout(reportHeight,420);});` +
    `setTimeout(reportHeight,40);` +
    `})();`
  )
}

export function buildWidgetHtml(widgetCode: string): string {
  const isSvg = widgetCode.trimStart().startsWith('<svg')
  const bodyStyle = isSvg
    ? 'margin:0;width:100%;min-height:100%;background:transparent;color:var(--color-text-primary);'
    : 'margin:0;padding:16px;font-family:var(--font-sans);background:transparent;color:var(--color-text-primary);'

  const head =
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<style>' +
    WIDGET_DESIGN_CSS +
    (isSvg ? WIDGET_SVG_FIT_CSS : '') +
    'body{' +
    bodyStyle +
    '}' +
    '</style>' +
    '<script>' +
    bridgeHeadScript() +
    '</script></head><body>'

  const tail = '<script>' + resizeTailScript() + '</script></body></html>'

  return head + widgetCode + tail
}
