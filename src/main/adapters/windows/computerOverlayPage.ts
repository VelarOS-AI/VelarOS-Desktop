import type { AppLocale } from '@velaros/ipc/protocol'

import type { PointerFrame } from './pointerFrame'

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
  .viewport { position: fixed; overflow: hidden; contain: paint; animation: clear-pointer .84s ease-in forwards }
  @keyframes clear-pointer { 0%, 76% { opacity: 1 } 100% { opacity: 0; visibility: hidden } }
  .pointer { position: absolute; width: 0; height: 0; transform-origin: 0 0 }
  .glyph { position: absolute; transform-origin: 0 0; animation: settle .18s cubic-bezier(.2,.8,.36,1) }
  .glyph svg { position: absolute; left: -3px; top: -3px; overflow: visible; transform-origin: 3px 3px;
    filter: drop-shadow(0 1px 1px #0003) drop-shadow(0 2px 4px #0002) }
  @keyframes settle { from { transform: scale(.85) } to { transform: none } }
  .click .glyph { animation: tap .21s ease-out var(--count) }
  @keyframes tap { 35% { transform: scale(.82) } 75% { transform: scale(1.03) } }
  .click::before, .drag::before { content: ''; position: absolute; inset: -16px;
    border: 1.5px solid #000a; border-radius: 50%; background: #80808024;
    box-shadow: 0 0 0 1px #fffc }
  .click::before { opacity: 0; animation: ripple .38s ease-out }
  .click.repeat::before { animation: ripple .21s ease-out var(--count) }
  @keyframes ripple {
    0% { opacity: 0; transform: scale(.2) }
    18% { opacity: 1 }
    100% { opacity: 0; transform: scale(1.38) }
  }
  .drag { animation: travel var(--duration) ease-in-out forwards }
  .drag::before { transform: scale(.44) }
  .drag .glyph { animation: hold var(--duration) ease-in-out }
  @keyframes travel { to { transform: translate(var(--dx), var(--dy)) } }
  @keyframes hold { 12%, 85% { transform: scale(.83) } }
  .scroll .glyph { display: none }
  .scroll::before { content: ''; position: absolute; inset: -12px; border: 1px solid #fffc;
    border-radius: 50%; background: black;
    box-shadow: 0 1px 3px #0003, 0 3px 8px #0002 }
  .direction { display: none; position: absolute; inset: -9px; transform: rotate(var(--angle)) }
  .scroll .direction { display: block }
  .direction path { animation: scroll .32s ease-in-out 2 }
  @keyframes scroll { 0%, 100% { transform: translateY(-1px) } 55% { transform: translateY(2px) } }
  .glyph .caret, .text .arrow { display: none }
  .text .caret { display: block; left: -8px; top: -14px }
  .text .glyph { animation: focus .28s ease-out }
  @keyframes focus { from { transform: scaleY(.55) } 70% { transform: scaleY(1.08) } }
  .finished, .paused .viewport { display: none }
  @keyframes glow { from { opacity: .77 } to { opacity: 1 } }
  @media (prefers-reduced-motion: reduce) {
    .viewport { animation-timing-function: step-end }
    .edge, .pointer, .viewport .pointer .glyph, .viewport .pointer::before, .direction path { animation: none }
    .click::before { opacity: 1; transform: scale(.55) }
  }
</style></head><body><div class="edge"></div><div class="viewport" hidden>
<div class="pointer" aria-hidden="true">
<div class="glyph">
<svg class="arrow" width="28" height="28" viewBox="0 0 28 28">
  <path d="M2.15 5.65C1.45 3.36 3.5 1.37 5.77 2.15L23 8.1C25.5 8.97 25.65 12.4 23.23 13.53L16.26 16.77L12.97 24.36C11.95 26.72 8.5 26.54 7.73 24.09Z"
    fill="black" stroke="white" stroke-opacity=".78" stroke-width="1.8" paint-order="stroke"/>
</svg>
<svg class="caret" width="16" height="28" viewBox="0 0 16 28">
  <path d="M3 3H13M8 3V25M3 25H13" fill="none" stroke="white" stroke-opacity=".78" stroke-width="4.6" stroke-linecap="round"/>
  <path d="M3 3H13M8 3V25M3 25H13" fill="none" stroke="black" stroke-width="2.8" stroke-linecap="round"/>
</svg></div>
<svg class="direction" width="18" height="18" viewBox="0 0 18 18">
  <path d="M4.5 4L9 8L13.5 4M4.5 10L9 14L13.5 10" fill="none" stroke="white" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
</svg></div></div>
</body></html>`
}

/** 每个动作都从当前可见区域重新开始。只等待绘制，不把动画时长加入驱动的输入队列。 */
export function computerPointerScript(state: Nullable<PointerFrame>): string {
  return `(async () => {
    const state = ${JSON.stringify(state)}
    const box = document.querySelector('.viewport')
    box.hidden = true
    if (state && !document.body.matches('.paused, .finished')) {
      const { left, top, width, height, x, y, dx, dy, motion } = state
      Object.assign(box.style, { left:left+'px', top:top+'px', width:width+'px', height:height+'px' })
      const cursor = box.querySelector('.pointer')
      cursor.className = 'pointer ' + motion.kind
      Object.assign(cursor.style, { left:x+'px', top:y+'px' })
      const flip = width - x - dx < 28 && x + dx > width / 2
      const up = height - y - dy < 28 && y + dy > height / 2
      cursor.querySelector('.arrow').style.transform = 'scale('+(flip?-1:1)+','+(up?-1:1)+')'
      if (motion.kind === 'drag') {
        cursor.style.setProperty('--dx', dx+'px')
        cursor.style.setProperty('--dy', dy+'px')
        cursor.style.setProperty('--duration', motion.duration+'ms')
      } else if (motion.kind === 'click') {
        cursor.style.setProperty('--count', motion.count)
        cursor.classList.toggle('repeat', motion.count > 1)
      } else if (motion.kind === 'scroll') {
        const angle = {down:0, left:90, up:180, right:270}[motion.direction]
        cursor.style.setProperty('--angle', angle+'deg')
      }
      void box.offsetWidth
      box.hidden = false
    }
    await new Promise(resolve => requestAnimationFrame(() => resolve(true)))
  })()`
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
