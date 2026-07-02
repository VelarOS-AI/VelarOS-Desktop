import type { BrowserUserActivitySummary } from '@velaros/core/types'

/**
 * 把用户浏览器手动活动摘要渲染为注入历史的 user note。
 *
 * 原先该摘要放在 dynamic system 层（runtime.browser-user-activity 段），每轮变化
 * 会打破整段历史的前缀缓存；现改为 solo loop 每轮开头消费后以 user 消息追加，
 * 历史保持 append-only，缓存前缀稳定。
 */
function renderBrowserUserActivityNote(summary: BrowserUserActivitySummary): string {
  return [
    '<system-reminder>',
    '用户在浏览器中手动操作过页面：',
    summary.text,
    '- 这些操作发生在模型上次观察之后；不要基于旧 DOM/截图继续操作。',
    '- 下一步先重新观察当前页面状态，再决定是否点击、输入、滚动或导航。',
    '</system-reminder>',
  ].join('\n')
}

export { renderBrowserUserActivityNote }
