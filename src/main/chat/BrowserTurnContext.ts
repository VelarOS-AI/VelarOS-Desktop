import type { BrowserTurnContextSnapshot, SerializedMessage } from '@velaros/core/types'

interface BrowserTurnContextDeps {
  /** 会话当前是否处于浏览器网站工作区。 */
  isBrowserModeActive: (sessionId: string) => boolean
  /** 读取事件驱动缓存态快照；不可做页面往返。 */
  getSnapshot: (sessionId: string) => Nullable<BrowserTurnContextSnapshot>
}

/** 单会话最多保留的历史消息块数；超出后按插入顺序淘汰最旧的。 */
const MaxStoredBlocksPerSession = 400
/** 最多保留的会话数；超出后淘汰最旧会话。 */
const MaxTrackedSessions = 64

const BlockOpenTag = '<browser-workspace-context>'
const BlockCloseTag = '</browser-workspace-context>'

/**
 * 浏览器工作区每回合附加上下文块。
 *
 * 用户每次发消息时，把浏览器实时状态（地址、标题、加载状态、待处理事件、近期错误）
 * 作为附加文本块挂到最新用户消息之后，替代模型开局的仪式性侦察调用
 * （browser_get_page_state 等）。
 *
 * 缓存一致性约束：块一旦附加到某条 user 消息，就按 messageId 记住原文；后续
 * 请求重建历史时原样重放，保证消息前缀逐字节稳定，不打破 provider 前缀缓存。
 * 应用重启会丢失记忆表，历史消息退回无块形态——只造成一次性缓存失效，可接受。
 */
class BrowserTurnContextAttacher {
  /** sessionId -> (messageId -> 已附加块文本)。Map 迭代序即插入序，用于 LRU 淘汰。 */
  private readonly blocksBySession = new Map<string, Map<string, string>>()

  constructor(private readonly deps: BrowserTurnContextDeps) {}

  /**
   * 为一次执行请求的消息列表附加浏览器上下文块。
   *
   * - 历史 user 消息：命中记忆表则重放已存块。
   * - 最新 user 消息：浏览器模式激活时生成新快照块并记忆。
   * - 无任何块可附加时原样返回入参数组。
   */
  public attach(sessionId: string, messages: SerializedMessage[]): SerializedMessage[] {
    const stored = this.blocksBySession.get(sessionId)
    const latestUserIndex = messages.findLastIndex((message) => message.role === 'user')

    let changed = false
    const next = messages.map((message, index) => {
      if (message.role !== 'user' || !message.messageId) return message

      const block =
        index === latestUserIndex
          ? this.resolveLatestBlock(sessionId, message.messageId)
          : stored?.get(message.messageId)
      if (!block) return message

      changed = true
      return { ...message, textBlocks: [...message.textBlocks, block] }
    })

    return changed ? next : messages
  }

  /** 会话销毁时释放记忆表。 */
  public clearSession(sessionId: string): void {
    this.blocksBySession.delete(sessionId)
  }

  private resolveLatestBlock(sessionId: string, messageId: string): Nullable<string> {
    // 同一条消息重试/重放（如失败重发）时优先重放已存块，保持前缀稳定。
    const existing = this.blocksBySession.get(sessionId)?.get(messageId)
    if (existing) return existing

    if (!this.deps.isBrowserModeActive(sessionId)) return null

    const snapshot = this.deps.getSnapshot(sessionId)
    if (!snapshot) return null

    const block = renderBrowserTurnContextBlock(snapshot)
    this.storeBlock(sessionId, messageId, block)
    return block
  }

  private storeBlock(sessionId: string, messageId: string, block: string): void {
    let sessionBlocks = this.blocksBySession.get(sessionId)
    if (!sessionBlocks) {
      sessionBlocks = new Map()
      this.blocksBySession.set(sessionId, sessionBlocks)
      trimOldestEntries(this.blocksBySession, MaxTrackedSessions)
    }

    sessionBlocks.set(messageId, block)
    trimOldestEntries(sessionBlocks, MaxStoredBlocksPerSession)
  }
}

function trimOldestEntries(map: Map<string, unknown>, limit: number): void {
  while (map.size > limit) {
    const oldestKey = map.keys().next().value
    if (!isPresent(oldestKey)) return

    map.delete(oldestKey)
  }
}

/** 把快照渲染为紧凑上下文块；零值行省略，控制 token 开销。 */
function renderBrowserTurnContextBlock(snapshot: BrowserTurnContextSnapshot): string {
  const lines = [
    BlockOpenTag,
    '浏览器工作区实时状态（系统在发送本消息时自动附带，非用户输入；此后页面变化以工具结果为准）：',
    `- 页面：${snapshot.title ?? '未知标题'} | ${snapshot.url ?? '未知地址'}`,
    `- 加载状态：${describeLoadState(snapshot)}${snapshot.visible ? '' : '；页面窗口当前隐藏'}`,
  ]

  const pendingLine = describePendingEvents(snapshot)
  if (pendingLine) {
    lines.push(`- 待处理阻塞事件：${pendingLine}（先 browser_list_pending_events，再 browser_handle_* 处理）`)
  }
  if (snapshot.recentErrorCount > 0) {
    lines.push(`- 近 5 分钟页面 error 级诊断：${snapshot.recentErrorCount} 条（browser_get_page_diagnostics 可查）`)
  }

  lines.push('以上状态已是最新，无需先调用 browser_get_page_state 或 browser_list_page_targets 确认。')
  lines.push(BlockCloseTag)
  return lines.join('\n')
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

function describePendingEvents(snapshot: BrowserTurnContextSnapshot): Nullable<string> {
  const parts = [
    optionalWhen(snapshot.pendingEvents.dialog > 0, `dialog ${snapshot.pendingEvents.dialog}`),
    optionalWhen(snapshot.pendingEvents.download > 0, `download ${snapshot.pendingEvents.download}`),
    optionalWhen(
      snapshot.pendingEvents.permission > 0,
      `permission ${snapshot.pendingEvents.permission}`
    ),
  ].filter(isPresent)

  return parts.isEmpty ? null : parts.join('、')
}

export { BrowserTurnContextAttacher, renderBrowserTurnContextBlock }
export type { BrowserTurnContextDeps }
