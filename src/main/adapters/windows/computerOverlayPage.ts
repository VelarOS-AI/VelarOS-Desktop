import type { AppLocale } from '@velaros/ipc/protocol'

/** 边缘与虚拟光标由始终穿透的全屏窗口绘制。 */
export function computerOverlayPage(locale: AppLocale): string {
  return `<!doctype html><html lang="${locale}"><head>
<meta charset="utf-8">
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
  .pointer { position: fixed; top: 0; left: 0; z-index: 2; width: 0; height: 0;
    will-change: transform }
  .trail { position: fixed; left: -3px; top: -3px; width: 6px; height: 6px; border-radius: 50%;
    background: #489eff; box-shadow: 0 0 4px #60b7ff; opacity: 0 }
  .pointer svg { position: absolute; left: -2.625px; top: -2.625px; transform-origin: 2.625px 2.625px;
    filter: drop-shadow(0 1px 1px #11183199) drop-shadow(0 3px 4px #4138ae44) }
  .pointer.resting path { transform-origin: 4px 4px; animation: idle-nod 5.4s ease-in-out 1.05s infinite }
  @keyframes idle-nod {
    0%, 13%, 100% { transform: rotate(0) }
    2.5% { transform: rotate(-13deg) }
    5.3% { transform: rotate(9deg) }
    8% { transform: rotate(-7deg) }
    10.6% { transform: rotate(4deg) }
  }
  .pointer.pressed::before { content: ''; position: absolute; top: -18px; left: -18px; width: 36px; height: 36px;
    border: 2px solid #7a78ff; border-radius: 50%; box-shadow: 0 0 0 1px #fff9; opacity: 0;
    animation: click .38s ease-out }
  @keyframes click { from { opacity: .98; transform: scale(.2) } to { opacity: 0; transform: scale(1.35) } }
  .finished { display: none }
  @keyframes glow { from { opacity: .77 } to { opacity: 1 } }
  @media (prefers-reduced-motion: reduce) { .pointer.pressed::before, .pointer.resting path { animation: none } .edge { animation: none } }
</style></head><body><div class="edge"></div><div class="trail"></div><div class="trail"></div><div class="trail"></div>
<div class="pointer" hidden aria-hidden="true">
<svg width="28" height="28" viewBox="0 0 32 32" style="overflow:visible">
  <defs><linearGradient id="blue" x1="0" y1="0" x2=".7" y2="1"><stop stop-color="#60b7ff"/><stop offset="1" stop-color="#2874eb"/></linearGradient></defs>
  <path d="M3.3 3.3 Q4.6 2 7 2.9 L27 10.3 C30.6 11.7 30 16 26.4 16.7 L20.4 17.8 Q18.2 18.2 17.8 20.4 L16.7 26.4 C16 30 11.7 30.6 10.3 27 L2.9 7 Q2 4.6 3.3 3.3Z" fill="url(#blue)" stroke="#f4fbff" stroke-width="2.1" stroke-linejoin="round"/>
</svg></div>
</body></html>`
}

/** 独立紧凑窗口：整条由系统处理拖动，不监听全局鼠标或接收键盘焦点。 */
export function computerStatusPage(locale: AppLocale): string {
  const zh = locale === 'zh-CN'
  return `<!doctype html><html lang="${locale}"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
  * { box-sizing: border-box; user-select: none }
  body { margin: 0; overflow: hidden; background: transparent; color: white;
    font: 500 14px/1.4 -apple-system, BlinkMacSystemFont, system-ui, sans-serif }
  header { width: max-content; max-width: 100vw; margin: auto; padding: 9px 17px;
    display: flex; align-items: center; gap: 11px; border-radius: 24px; -webkit-app-region: drag;
    background: linear-gradient(115deg, #191c2bf7, #10121df7); border: 1px solid #ffffff35;
    animation: enter .2s ease-out }
  header > * { pointer-events: none }
  .signal { width: 9px; height: 9px; flex: none; border-radius: 50%; background: #50e895;
    box-shadow: 0 0 0 3px #50e89520, 0 0 8px #50e89566;
    animation: breathe 2.4s ease-in-out infinite }
  @keyframes breathe {
    0%, 100% { opacity: .8; transform: scale(.92) }
    50% { opacity: 1; transform: scale(1.06); box-shadow: 0 0 0 5px #50e89526, 0 0 13px #50e895aa }
  }
  small { display: flex; align-items: center; gap: 5px; white-space: nowrap; font-size: 13px;
    font-weight: 400; color: #d4d8e8; padding-left: 12px; border-left: 1px solid #ffffff38 }
  kbd { font: 550 12px/18px -apple-system, system-ui, sans-serif; color: white; background: #ffffff18;
    border: 1px solid #ffffff40; box-shadow: 0 1px #ffffff66; border-radius: 5px; padding: 0 5px }
  em, .finished :is(span, small) { display: none }
  .finished em { display: block; font-style: normal }
  .finished .signal { animation: none; background: #78eac4; box-shadow: 0 0 0 4px #78eac423 }
  .finished header { animation: leave .2s ease-in .65s forwards }
  @keyframes enter { from { opacity: .65 } }
  @keyframes leave { to { opacity: 0; transform: translateY(-6px) } }
  @media (prefers-reduced-motion: reduce) { header, .signal, .finished header { animation: none } }
</style></head><body>
<header role="status"><i class="signal" aria-hidden="true"></i>
<span>${zh ? 'VelarOS 正在操控你的电脑' : 'VelarOS is controlling your computer'}</span>
<small>${zh ? '按' : 'Press'} <kbd>Esc</kbd> ${zh ? '退出' : 'to exit'}</small>
<em>${zh ? 'VelarOS 已停止操控' : 'VelarOS has stopped controlling your computer'}</em></header>
</body></html>`
}
