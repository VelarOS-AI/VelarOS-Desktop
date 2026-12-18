import type { AppLocale } from '@velaros/ipc/protocol'

/** 边缘与虚拟光标由始终穿透的全屏窗口绘制。 */
export function computerOverlayPage(locale: AppLocale): string {
  return `<!doctype html><html lang="${locale}"><head>
<meta charset="utf-8"><title>VelarOS Computer Overlay</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
  * { box-sizing: border-box; pointer-events: none; user-select: none }
  body { margin: 0; overflow: hidden; background: transparent; color: white;
    font: 500 14px/1.4 -apple-system, BlinkMacSystemFont, system-ui, sans-serif }
  .edge, .edge::before, .edge::after { position: fixed; inset: 0; border-radius: 16px }
  .edge { box-shadow: inset 0 0 17px 2px #677aff8c; animation: glow 3.4s ease-in-out infinite alternate }
  .edge::before, .edge::after { content: ''; padding: 3px;
    background: conic-gradient(from 30deg, #76efff, #639aff, #ad83ff, #69deff, #7c81ff, #b78aff, #76efff);
    mask: linear-gradient(black 0 0) content-box, linear-gradient(black 0 0); mask-composite: exclude }
  .edge::after { padding: 9px; opacity: .85; filter: blur(9px); mask: none;
    background: linear-gradient(90deg, #59ddff80, transparent 18px, transparent calc(100% - 18px), #bb70ff80),
      linear-gradient(#a586ff80, transparent 18px, transparent calc(100% - 18px), #62d7ff80) }
  .viewport { position: fixed; overflow: hidden; contain: paint; animation: clear-pointer .28s step-end forwards }
  @keyframes clear-pointer { to { visibility: hidden } }
  .pointer { position: absolute; top: 0; left: 0; width: 0; height: 0 }
  .pointer svg { position: absolute; left: -2.625px; top: -2.625px; transform-origin: 2.625px 2.625px;
    filter: drop-shadow(0 1px 1px #11183199) drop-shadow(0 3px 4px #4138ae44) }
  .pointer.pressed::before { content: ''; position: absolute; top: -18px; left: -18px; width: 36px; height: 36px;
    border: 2px solid #7a78ff; border-radius: 50%; box-shadow: 0 0 0 1px #fff9; opacity: 0;
    animation: click .26s ease-out }
  @keyframes click { from { opacity: .98; transform: scale(.2) } to { opacity: 0; transform: scale(1.35) } }
  .finished, .paused .viewport { display: none }
  @keyframes glow { from { opacity: .77 } to { opacity: 1 } }
  @media (prefers-reduced-motion: reduce) { .pointer.pressed::before, .edge { animation: none } }
</style></head><body><div class="edge"></div><div class="viewport" hidden>
<div class="pointer" aria-hidden="true">
<svg width="28" height="28" viewBox="0 0 32 32" style="overflow:visible">
  <defs><linearGradient id="blue" x1="0" y1="0" x2=".7" y2="1"><stop stop-color="#60b7ff"/><stop offset="1" stop-color="#2874eb"/></linearGradient></defs>
  <path d="M3.3 3.3 Q4.6 2 7 2.9 L27 10.3 C30.6 11.7 30 16 26.4 16.7 L20.4 17.8 Q18.2 18.2 17.8 20.4 L16.7 26.4 C16 30 11.7 30.6 10.3 27 L2.9 7 Q2 4.6 3.3 3.3Z" fill="url(#blue)" stroke="#f4fbff" stroke-width="2.1" stroke-linejoin="round"/>
</svg></div></div>
</body></html>`
}

/** 独立紧凑窗口：按钮以外由系统处理拖动，不监听全局鼠标或接收键盘焦点。 */
export function computerStatusPage(locale: AppLocale): string {
  const zh = locale === 'zh-CN'
  return `<!doctype html><html lang="${locale}"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
  * { box-sizing: border-box; user-select: none }
  body { margin: 0; overflow: hidden; background: transparent; color: #182234;
    font: 500 14px/1.4 -apple-system, BlinkMacSystemFont, system-ui, sans-serif }
  header { width: max-content; max-width: 100vw; margin: auto; padding: 6px 16px 6px 17px;
    display: flex; align-items: center; gap: 12px; border-radius: 24px; -webkit-app-region: drag;
    background: #fff; border: 1px solid #dce1ea; animation: enter .2s ease-out }
  header > * { pointer-events: none }
  header span { display: grid; min-width: 0; white-space: nowrap }
  header span > * { grid-area: 1/1; overflow: hidden; text-overflow: ellipsis; font-weight: 550 }
  .paused .label, .paused-label { visibility: hidden }
  .paused .paused-label { visibility: visible }
  .signal { width: 8px; height: 8px; flex: none; border-radius: 50%; background: #12ae75;
    box-shadow: 0 0 0 4px #e0f7ee; animation: breathe 2.4s ease-in-out infinite }
  @keyframes breathe { 50% { box-shadow: 0 0 0 3px #c6f1df } }
  small { flex: none; display: flex; align-items: center; gap: 5px; white-space: nowrap; font-size: 12px;
    font-weight: 400; color: #626d80; padding-left: 12px; border-left: 1px solid #e3e7ee }
  kbd { font: 500 12px/18px -apple-system, system-ui, sans-serif; color: #455166; background: #f8f9fb;
    border: 1px solid #dce1e9; box-shadow: 0 1px #dce1e9; border-radius: 5px; padding: 0 5px }
  button { -webkit-app-region: no-drag; pointer-events: auto; cursor: pointer; flex: none;
    border: 0; border-radius: 16px; color: #c22e39; background: #ffedef;
    padding: 6px 11px; font: 550 13px/18px system-ui; min-width: ${zh ? 66 : 92}px }
  button:hover { background: #ffdee2 }
  button:active { background: #ffcdd3 }
  .paused button { color: #087344; background: #e0f7eb }
  .paused button:hover { background: #caf1dc }
  .paused button:active { background: #b6e9ce }
  button div { display: flex; align-items: center; justify-content: center; gap: 5px }
  button div::before { content: ''; width: 10px; height: 10px; background: currentColor }
  .pause::before { border-radius: 1px; background: linear-gradient(to right, currentColor 32%, transparent 32% 68%, currentColor 68%) }
  .resume::before { clip-path: polygon(10% 0, 100% 50%, 10% 100%) }
  .paused .signal { animation: none; background: #e44954; box-shadow: 0 0 0 4px #ffedef }
  .paused .pause, .resume, em, .finished :is(span, small, button) { display: none }
  .paused .resume { display: flex }
  .finished em { display: block; font-style: normal }
  .finished .signal { animation: none }
  .finished header { animation: leave .2s ease-in .65s forwards }
  @keyframes enter { from { opacity: .65 } }
  @keyframes leave { to { opacity: 0; transform: translateY(-6px) } }
  @media (prefers-reduced-motion: reduce) { header, .signal, .finished header { animation: none } }
</style></head><body>
<header role="status"><i class="signal" aria-hidden="true"></i>
<span><b class="label"></b><b class="paused-label">${zh ? 'VelarOS 已暂停操作' : 'VelarOS paused'}</b></span>
<button type="button"><div class="pause">${zh ? '暂停' : 'Pause'}</div><div class="resume">${zh ? '继续' : 'Resume'}</div></button>
<small>${zh ? '按' : 'Press'} <kbd>Esc</kbd> ${zh ? '退出' : 'to exit'}</small>
<em>${zh ? 'VelarOS 已停止操控' : 'VelarOS has stopped controlling your computer'}</em></header>
</body></html>`
}

// 未能取得进程名时也要区分后台应用与真实键鼠。
export function computerStatusText(locale: AppLocale, apps: readonly string[]): string {
  const zh = locale.toLowerCase().startsWith('zh')
  if (!apps.length) return zh ? 'VelarOS 正在操作电脑' : 'VelarOS is controlling your computer'
  const names = apps.map(
    (name) => name.replace(/[\p{Cc}\p{Cf}]/gu, '').trim() || (zh ? '目标应用' : 'the target app')
  )
  return zh ? 'VelarOS 正在操作 ' + names.join('、') : 'VelarOS is controlling ' + names.join(', ')
}
