import type {
  BrowserUserActivityEvent,
  BrowserUserActivityItem,
  BrowserUserActivitySummary,
} from '@velaros/core/types'
import { TimerScope } from '@velaros/core/utils/TimerScope'

type BrowserUserActivityWaitState = 'waiting' | 'idle'

interface BrowserActivityCoordinatorOptions {
  idleWindowMs?: number
  maxSummaryItems?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  onWaitStateChange?: (sessionId: string, state: BrowserUserActivityWaitState) => void
}

interface BrowserUserActivityWaitResult {
  waited: boolean
  waitedMs: number
}

interface BrowserActivitySessionState {
  lastUserActivityAt: Nullable<number>
  summaryItems: BrowserUserActivityItem[]
  modelActionDepth: number
}

const DefaultIdleWindowMs = 1_200
const DefaultMaxSummaryItems = 20

class BrowserActivityCoordinator {
  private readonly idleWindowMs: number
  private readonly maxSummaryItems: number
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly onWaitStateChange?: BrowserActivityCoordinatorOptions['onWaitStateChange']
  private readonly sessions = new Map<string, BrowserActivitySessionState>()

  constructor(options: BrowserActivityCoordinatorOptions = {}) {
    this.idleWindowMs = options.idleWindowMs ?? DefaultIdleWindowMs
    this.maxSummaryItems = options.maxSummaryItems ?? DefaultMaxSummaryItems
    this.now = options.now ?? (() => Date.now())
    this.sleep = options.sleep ?? ((ms) => TimerScope.sleep(ms))
    this.onWaitStateChange = options.onWaitStateChange
  }

  public recordUserActivity(input: BrowserUserActivityEvent): void {
    const sessionId = input.sessionId.trim()
    if (!sessionId) return

    const state = this.ensureSession(sessionId)
    if (state.modelActionDepth > 0) return

    const occurredAt = input.occurredAt ?? this.now()
    state.lastUserActivityAt = occurredAt
    state.summaryItems.push({
      kind: input.kind,
      url: toNullable(input.url),
      occurredAt,
      detail: toOptional(input.detail),
    })
  }

  public async waitForUserIdle(
    sessionId: string,
    abortSignal?: AbortSignal,
    onWaitStateChange?: BrowserActivityCoordinatorOptions['onWaitStateChange']
  ): Promise<BrowserUserActivityWaitResult> {
    const startedAt = this.now()
    let waited = false
    let emittedWaiting = false

    while (true) {
      abortSignal?.throwIfAborted()
      const state = this.sessions.get(sessionId)
      const lastUserActivityAt = state?.lastUserActivityAt
      if (!isNumber(lastUserActivityAt)) break

      const idleForMs = this.now() - lastUserActivityAt
      const remainingMs = this.idleWindowMs - idleForMs
      if (remainingMs <= 0) break

      if (!emittedWaiting) {
        emittedWaiting = true
        this.emitWaitState(sessionId, 'waiting', onWaitStateChange)
      }
      waited = true
      await this.sleep(Math.max(1, remainingMs))
    }

    if (emittedWaiting) {
      this.emitWaitState(sessionId, 'idle', onWaitStateChange)
    }

    return {
      waited,
      waitedMs: Math.max(0, this.now() - startedAt),
    }
  }

  public async withModelAction<T>(sessionId: string, action: () => Promise<T>): Promise<T> {
    const state = this.ensureSession(sessionId)
    state.modelActionDepth += 1

    try {
      return await action()
    } finally {
      state.modelActionDepth = Math.max(0, state.modelActionDepth - 1)
    }
  }

  public consumeActivitySummary(sessionId: string): Nullable<BrowserUserActivitySummary> {
    const state = this.sessions.get(sessionId)
    if (!state || state.summaryItems.length === 0) return null

    const items = state.summaryItems
    state.summaryItems = []

    const selectedItems = this.selectSummaryItems(items)
    return {
      startedAt: items[0]!.occurredAt,
      endedAt: items[items.length - 1]!.occurredAt,
      itemCount: items.length,
      items: selectedItems,
      text: selectedItems.map((item) => this.formatSummaryItem(item)).join('\n'),
    }
  }

  public clearSession(sessionId: string): void {
    this.sessions.delete(sessionId)
  }

  private ensureSession(sessionId: string): BrowserActivitySessionState {
    const existing = this.sessions.get(sessionId)
    if (existing) return existing

    const state: BrowserActivitySessionState = {
      lastUserActivityAt: null,
      summaryItems: [],
      modelActionDepth: 0,
    }
    this.sessions.set(sessionId, state)
    return state
  }

  private selectSummaryItems(items: BrowserUserActivityItem[]): BrowserUserActivityItem[] {
    if (items.length <= this.maxSummaryItems) return [...items]
    if (this.maxSummaryItems <= 1) return [items[items.length - 1]!]

    const headCount = Math.max(1, Math.floor(this.maxSummaryItems / 2))
    const tailCount = this.maxSummaryItems - headCount
    return [...items.slice(0, headCount), ...items.slice(items.length - tailCount)]
  }

  private formatSummaryItem(item: BrowserUserActivityItem): string {
    const suffix = item.url ? `（${item.url}）` : ''
    const detail = item.detail ? `：${item.detail}` : ''

    switch (item.kind) {
      case 'click':
        return `- 用户在浏览器中点击页面${suffix}${detail}。`
      case 'keyboard':
        return `- 用户在浏览器中使用键盘${suffix}${detail}。`
      case 'scroll':
        return `- 用户在浏览器中滚动页面${suffix}${detail}。`
      case 'input':
        return `- 用户在浏览器中输入内容，文本未记录${suffix}${detail}。`
      case 'navigation':
        return `- 用户在浏览器中导航到 ${item.url ?? '新页面'}${detail}。`
      case 'dialog':
        return `- 用户触发或处理了浏览器弹窗${suffix}${detail}。`
      case 'download':
        return `- 用户触发或处理了浏览器下载${suffix}${detail}。`
      case 'permission':
        return `- 用户触发或处理了浏览器权限请求${suffix}${detail}。`
      case 'focus':
        return `- 用户聚焦了浏览器页面${suffix}${detail}。`
      case 'unknown':
        return `- 用户操作了浏览器页面${suffix}${detail}。`
    }
  }

  private emitWaitState(
    sessionId: string,
    state: BrowserUserActivityWaitState,
    onWaitStateChange?: BrowserActivityCoordinatorOptions['onWaitStateChange']
  ): void {
    this.onWaitStateChange?.(sessionId, state)
    onWaitStateChange?.(sessionId, state)
  }
}

export { BrowserActivityCoordinator }
export type {
  BrowserActivityCoordinatorOptions,
  BrowserUserActivityWaitResult,
  BrowserUserActivityWaitState,
}
