import { TurnContextProcessGeneration } from '@velaros-ai/agent'
import type { TurnContextAnchor, TurnContextDeltaSource } from '@velaros-ai/agent/protocol'
import type { BrowserTurnContextSnapshot } from '@velaros-ai/browser/core'
import { isEmpty, isPresent, optionalWhen } from '@velaros-ai/core'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

interface BrowserCurrentPageSourceDeps {
  /** 会话当前是否处于浏览器网站工作区。 */
  isBrowserModeActive: (sessionId: string) => boolean
  /** 读取事件驱动缓存态快照；不可做页面往返。 */
  getSnapshot: (sessionId: string) => Nullable<BrowserTurnContextSnapshot>
}

/**
 * 浏览器当前页面 anchors-only source：URL/标题/加载状态/待处理事件/近期错误。
 * 取代旧 BrowserTurnContextAttacher 的快照块——冻结与重放交给统一协议
 * （renderer 冻结进消息、按消息持久化），main 不再另存正文副本。
 */
export function createBrowserCurrentPageSource(
  deps: BrowserCurrentPageSourceDeps
): TurnContextDeltaSource {
  return {
    id: 'browser.current-page',
    scopes: [WorkspaceSpaceKind.Browser],
    peekCached: (input) => ({
      generation: TurnContextProcessGeneration,
      headSeq: 1,
      tailSeq: 0,
      deltas: [],
      anchors: buildAnchors(deps, input.sessionId),
    }),
  }
}

function buildAnchors(deps: BrowserCurrentPageSourceDeps, sessionId: string): TurnContextAnchor[] {
  if (!deps.isBrowserModeActive(sessionId)) return []
  const snapshot = deps.getSnapshot(sessionId)
  if (!snapshot) return []

  // 措辞只陈述"这条消息发出时"的事实，不作跨时刻断言。
  //
  // 这段文本会被 renderer 冻进 user 消息的 textBlocks 随会话永久落盘，且不带时间戳、事后没有任何
  // 撤销或降级通道；run 内 agent 自己导航到别的页面时 mid-run 也刻意不重发 anchors。原文写的是
  // "状态已是最新，无需先调用 browser:get_page_state 确认"——一句被宿主署名、语气斩钉截铁的
  // 断言，一旦过期就变成假话，还强到足以让模型跳过核实，照着旧页结构对新页发指令（审计 U40）。
  const anchors: TurnContextAnchor[] = [
    {
      sourceId: 'browser.current-page',
      key: 'page',
      text:
        `本条消息发出时的页面：${snapshot.title ?? '未知标题'} | ${snapshot.url ?? '未知地址'}` +
        `（${describeLoadState(snapshot)}${describeViewport(snapshot)}${snapshot.visible ? '' : '；页面窗口当前隐藏'}）。` +
        '此后若发生过导航或页面操作，以 browser:get_page_state 为准。',
    },
  ]

  const pending = describePendingEvents(snapshot)
  if (pending)
    anchors.push({
      sourceId: 'browser.current-page',
      key: 'pending-events',
      text: `待处理阻塞事件：${pending}（先 browser:list_pending_events，再 browser:handle_* 处理）`,
    })

  if (snapshot.recentErrorCount > 0)
    anchors.push({
      sourceId: 'browser.current-page',
      key: 'recent-errors',
      text: `近 5 分钟页面 error 级诊断：${snapshot.recentErrorCount} 条（browser:get_page_diagnostics 可查）`,
    })

  return anchors
}

function describeLoadState(snapshot: BrowserTurnContextSnapshot): string {
  if (snapshot.loadState === 'loaded') return '已加载'
  if (snapshot.loadState === 'error') {
    const error = snapshot.lastNavigationError
    return error
      ? `加载失败（${error.errorDescription}，code ${error.errorCode}，url ${error.url}）`
      : '加载失败'
  }
  return '未知'
}

function describeViewport(snapshot: BrowserTurnContextSnapshot): string {
  return snapshot.viewport
    ? `；CSS viewport ${snapshot.viewport.width}×${snapshot.viewport.height}`
    : ''
}

function describePendingEvents(snapshot: BrowserTurnContextSnapshot): Nullable<string> {
  const parts = [
    optionalWhen(snapshot.pendingEvents.dialog > 0, `dialog ${snapshot.pendingEvents.dialog}`),
    optionalWhen(
      snapshot.pendingEvents.download > 0,
      `download ${snapshot.pendingEvents.download}`
    ),
    optionalWhen(
      snapshot.pendingEvents.permission > 0,
      `permission ${snapshot.pendingEvents.permission}`
    ),
  ].filter(isPresent)

  return isEmpty(parts) ? null : parts.join('、')
}
