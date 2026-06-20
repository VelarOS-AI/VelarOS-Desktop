/**
 * 聊天流式起搏器：单个会话只保留一条动画帧链，统一驱动可见文本与结构事件。
 *
 * - 可见文本按字符预算逐帧吐出，保持稳定打字节奏。
 * - 思考、工具、通知、调试和状态等结构事件固定逐帧应用一个，避免多个块同帧更新。
 * - 文本与结构事件都带序号；每帧优先处理序号更小的一侧，保持真实输出顺序。
 * - 文本积压越大，单帧字符预算越大；超过上限时只排空文本，结构事件仍逐帧应用。
 * - 终止和交互类事件立即排空并应用，保持原有的立即收尾语义。
 */
import type { ChatStreamEvent } from '@velaros/core/types'
import type { TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import { resolveStreamPaceBudget, type StreamPaceTuning } from './streamPaceBudget'

const ImmediateStreamStateKinds = new Set([
  'done',
  'aborted',
  'awaiting-confirmation',
  'awaiting-input',
  'error',
  'retrying-turn',
])

/** 需要绕过起搏、立即排空并应用的终止/交互类事件。 */
export function shouldApplyStreamEventImmediately(event: ChatStreamEvent): boolean {
  switch (event.type) {
    case 'end':
    case 'error':
      return true
    case 'debug':
      return event.payload.kind === 'turn-context'
    case 'state':
      return ImmediateStreamStateKinds.has(event.payload.kind)
    case 'notice':
      return event.kind === 'user-action-card'
    default:
      return false
  }
}

interface PacerQueuedEvent {
  sequence: number
  event: ChatStreamEvent
}

interface PacerSessionState {
  events: PacerQueuedEvent[]
  frame: Nullable<TimerLease>
  /** 当前未吐完文本 run 的起始 sequence；无 pending 文本时为 null。 */
  textHeadSequence: Nullable<number>
}

interface ChatStreamPacerOptions {
  timers: TimerScope
  tuning?: StreamPaceTuning
  /** 当前 pending 文本（含 markdown buffer）的字符数。 */
  pendingTextLength: (sessionId: string) => number
  /** 吐出至多 maxChars 个 pending 文本字符并应用到 session，返回剩余字符数。 */
  emitPacedText: (sessionId: string, maxChars: number) => number
  /** 立即排空全部 pending 文本。 */
  flushPendingTextImmediate: (sessionId: string) => void
  applyDeferredLiveEvent: (sessionId: string, event: ChatStreamEvent) => void
  applyImmediateLiveEvent: (sessionId: string, event: ChatStreamEvent) => void
  applyCachedEvent: (sessionId: string, event: ChatStreamEvent) => void
  isSessionStreaming: (sessionId: string) => boolean
}

export class ChatStreamPacer {
  private readonly sessions = new Map<string, PacerSessionState>()

  constructor(private readonly options: ChatStreamPacerOptions) {}

  /** live 结构事件入队（终止类立即应用）。 */
  public enqueueLiveEvent(sessionId: string, sequence: number, event: ChatStreamEvent): void {
    if (shouldApplyStreamEventImmediately(event)) {
      this.applyImmediateEvent(sessionId, event)
      return
    }

    const state = this.getSessionState(sessionId)
    state.events.push({ sequence, event })
    this.scheduleSession(sessionId, state)
  }

  /** live 文本增量已写入 pendingTextDelta 后，通知起搏器开始/继续吐字。 */
  public notifyPendingText(sessionId: string, sequence: number): void {
    const state = this.getSessionState(sessionId)
    if (!isPresent(state.textHeadSequence)) state.textHeadSequence = sequence
    this.scheduleSession(sessionId, state)
  }

  public clearSession(sessionId: string): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    state.frame?.cancel()
    this.sessions.delete(sessionId)
  }

  private applyImmediateEvent(sessionId: string, event: ChatStreamEvent): void {
    const state = this.sessions.get(sessionId)
    state?.frame?.cancel()
    if (state) state.frame = null

    this.options.flushPendingTextImmediate(sessionId)
    this.drainAllEvents(sessionId)
    this.options.applyImmediateLiveEvent(sessionId, event)
    this.clearSession(sessionId)
  }

  private drainAllEvents(sessionId: string, options: { useCachedFallback?: boolean } = {}): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    while (!state.events.isEmpty) {
      const queued = state.events.shift()
      if (!queued) continue

      if (options.useCachedFallback && !this.options.isSessionStreaming(sessionId)) {
        this.options.applyCachedEvent(sessionId, queued.event)
        continue
      }

      this.options.applyDeferredLiveEvent(sessionId, queued.event)
    }
  }

  private flushSession(sessionId: string): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    state.frame = null

    if (!this.options.isSessionStreaming(sessionId)) {
      this.options.flushPendingTextImmediate(sessionId)
      this.drainAllEvents(sessionId, { useCachedFallback: true })
      this.clearSession(sessionId)
      return
    }

    const backlogChars = this.options.pendingTextLength(sessionId)
    if (backlogChars === 0) state.textHeadSequence = null

    const budget = resolveStreamPaceBudget(
      { backlogChars, backlogEvents: state.events.length },
      this.options.tuning
    )

    if (budget.forceDrain) {
      this.options.flushPendingTextImmediate(sessionId)
      state.textHeadSequence = null
      this.rescheduleIfPending(sessionId, state)
      return
    }

    // 按 sequence 决定本 tick 先处理文本还是事件，保持真实先后顺序。
    const nextEventSequence = state.events[0]?.sequence
    const textFirst =
      backlogChars > 0 &&
      (!isPresent(nextEventSequence) ||
        !isPresent(state.textHeadSequence) ||
        state.textHeadSequence <= nextEventSequence)

    if (textFirst) {
      const remaining = this.options.emitPacedText(sessionId, budget.charBudget)
      if (remaining === 0) state.textHeadSequence = null
      // 文本 run 未吐完则不碰事件（块级串行：当前文本块吐完才轮到后续事件）。
    } else {
      let applied = 0
      while (applied < budget.eventBudget && !state.events.isEmpty) {
        const headSequence = state.events[0]?.sequence
        // 若文本 run 起始更早，停止应用事件，下一 tick 先吐文本。
        if (
          backlogChars > 0 &&
          isPresent(state.textHeadSequence) &&
          isPresent(headSequence) &&
          state.textHeadSequence < headSequence
        ) {
          break
        }

        const queued = state.events.shift()
        if (queued) {
          this.options.applyDeferredLiveEvent(sessionId, queued.event)
          applied += 1
        }
      }
    }

    this.rescheduleIfPending(sessionId, state)
  }

  private rescheduleIfPending(sessionId: string, state: PacerSessionState): void {
    if (state.events.isEmpty && this.options.pendingTextLength(sessionId) === 0) {
      this.sessions.delete(sessionId)
      return
    }

    this.scheduleSession(sessionId, state)
  }

  private getSessionState(sessionId: string): PacerSessionState {
    let state = this.sessions.get(sessionId)
    if (!state) {
      state = { events: [], frame: null, textHeadSequence: null }
      this.sessions.set(sessionId, state)
    }
    return state
  }

  private scheduleSession(sessionId: string, state: PacerSessionState): void {
    if (isPresent(state.frame)) return

    state.frame = this.options.timers.nextFrame(() => this.flushSession(sessionId), {
      label: `stream.pace.flush:${sessionId}`,
    })
  }
}
