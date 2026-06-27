/**
 * 聊天流式起搏器：单个会话一条动画帧链 + 块级串行门控。
 *
 * 后端把「思考 / 工具 / 正文」按 token 交错下发（sequence 交错）。起搏器策略：
 *
 *  - **思考（reasoning）不进 FIFO、不独占节流**：去重后立即应用，与正文/工具并行渲染，
 *    不再把思考后面的工具/正文压住到思考吐完（否则思考一长，下面就被藏、收尾时一次性闪现）。
 *  - **正文/工具/结构事件归并成块 FIFO**：每帧只渲染队首块，正文按字符预算逐帧吐、
 *    工具/结构事件逐帧应用一个；队首吐空且后面有更新块时出队。
 *  - 队首块若仍是最后一个块（还在持续接收），就保持直播逐帧吐。
 *  - 文本积压越大单帧字符预算越大；超上限整批排空（有界滞后）。
 *  - **干净收尾（end/done）平滑收尾**：挂起为 pendingTerminal，等 FIFO 积压逐帧吐完后才
 *    finalize，避免正文一次性闪现；其余终止/交互事件（error/aborted/awaiting/…）仍立即排空应用。
 */
import type { ChatStreamEvent } from '@velaros/core/types'
import type { TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import { getReasoningAppendText } from '../../state/stream/chatStreamTextState'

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

interface PacerTextBlock {
  kind: 'text'
  key: string
  /** 块起始 sequence，用于跨通道按全局序插入。 */
  seq: number
  /** 是否已开始渲染（已开始的块不可被后到的更小 seq 块插队到前面）。 */
  started?: boolean
  /** 尚未吐出的文本。 */
  pendingChars: string
}

interface PacerReasoningBlock {
  kind: 'reasoning'
  key: string
  seq: number
  started?: boolean
  reasoningId: string
  /** 已登记的全部原始思考文本（用于增量去重）。 */
  rawText: string
  /** 尚未吐出的思考文本。 */
  pendingChars: string
}

interface PacerEventBlock {
  kind: 'event'
  key: string
  seq: number
  started?: boolean
  events: ChatStreamEvent[]
}

type PacerBlock = PacerTextBlock | PacerReasoningBlock | PacerEventBlock

interface PacerSessionState {
  blocks: PacerBlock[]
  frame: Nullable<TimerLease>
  /** 平滑收尾：挂起的终止事件（end/done）；积压逐帧吐完后才应用（finalize），避免一次性闪现。 */
  pendingTerminal: Nullable<ChatStreamEvent>
  /** reasoning 不进 FIFO、立即应用；这里按 id 记录已登记原文用于增量去重。 */
  reasoningRawText: Map<string, string>
}

/** 干净收尾事件（end / done）——平滑吐完积压后再 finalize，而非立即强排空。 */
function isSmoothDrainTerminalEvent(event: ChatStreamEvent): boolean {
  return event.type === 'end' || (event.type === 'state' && event.payload.kind === 'done')
}

interface ChatStreamPacerOptions {
  timers: TimerScope
  tuning?: StreamPaceTuning
  /** 把一段正文增量应用到 session（htmlArtifact 感知）。 */
  applyTextChunk: (sessionId: string, text: string) => void
  applyDeferredLiveEvent: (sessionId: string, event: ChatStreamEvent) => void
  applyImmediateLiveEvent: (sessionId: string, event: ChatStreamEvent) => void
  applyCachedEvent: (sessionId: string, event: ChatStreamEvent) => void
  isSessionStreaming: (sessionId: string) => boolean
}

function isToolEvent(
  event: ChatStreamEvent
): event is Extract<ChatStreamEvent, { payload: { toolCallId: string } }> {
  return (
    event.type === 'tool-call' ||
    event.type === 'tool-progress' ||
    event.type === 'tool-metadata' ||
    event.type === 'tool-result'
  )
}

function blockPendingCharCount(block: PacerBlock): number {
  return block.kind === 'event' ? 0 : block.pendingChars.length
}

function blockIsDrained(block: PacerBlock): boolean {
  return block.kind === 'event' ? block.events.isEmpty : block.pendingChars.isEmpty
}

export class ChatStreamPacer {
  private readonly sessions = new Map<string, PacerSessionState>()

  constructor(private readonly options: ChatStreamPacerOptions) {}

  /** live 正文增量入块。 */
  public enqueueText(sessionId: string, sequence: number, text: string): void {
    if (!text) return

    const state = this.getSessionState(sessionId)
    const last = state.blocks.at(-1)
    if (last?.kind === 'text') {
      last.pendingChars += text
    } else {
      this.insertBlock(state, { kind: 'text', key: `text:${sequence}`, seq: sequence, pendingChars: text })
    }
    this.scheduleSession(sessionId, state)
  }

  /** live 结构事件入块（终止类平滑收尾 / 立即应用）。 */
  public enqueueLiveEvent(sessionId: string, sequence: number, event: ChatStreamEvent): void {
    // 干净收尾（end/done）：挂起，等队列里积压的 tool/text 逐帧吐完再 finalize，
    // 而非立即强排空导致正文一次性闪现。
    if (isSmoothDrainTerminalEvent(event)) {
      const state = this.getSessionState(sessionId)
      state.pendingTerminal = event
      this.scheduleSession(sessionId, state)
      return
    }

    // error / aborted / awaiting-* / notice / turn-context 仍需立即处理。
    if (shouldApplyStreamEventImmediately(event)) {
      this.applyImmediateEvent(sessionId, event)
      return
    }

    const state = this.getSessionState(sessionId)

    if (event.type === 'reasoning') {
      // reasoning 不进 FIFO、不独占节流：去重后立即应用，与 FIFO 里的 tool/text 真实并行渲染，
      // 不再把思考后面的工具/正文压住到思考吐完。
      const previousRaw = state.reasoningRawText.get(event.payload.id) ?? ''
      const appendText = getReasoningAppendText(previousRaw, event.payload.text)
      if (appendText) {
        state.reasoningRawText.set(event.payload.id, previousRaw + appendText)
        this.options.applyDeferredLiveEvent(sessionId, {
          type: 'reasoning',
          payload: { id: event.payload.id, text: appendText },
        })
      }
      return
    }

    if (isToolEvent(event)) {
      const toolKey = `tool:${event.payload.toolCallId}`
      const last = state.blocks.at(-1)
      if (last?.kind === 'event' && last.key === toolKey) {
        last.events.push(event)
      } else {
        this.insertBlock(state, { kind: 'event', key: toolKey, seq: sequence, events: [event] })
      }
      this.scheduleSession(sessionId, state)
      return
    }

    // 其它结构事件（worker-thread / notice / debug / 非终止 state）各自成块。
    this.insertBlock(state, { kind: 'event', key: `event:${sequence}`, seq: sequence, events: [event] })
    this.scheduleSession(sessionId, state)
  }

  /**
   * 按全局 sequence 把新块插到正确位置：永不插到正在渲染的队首之前，
   * 在未开始渲染的尾部区间里保持 seq 升序，消除两条 IPC 通道抖动导致的块错序。
   */
  private insertBlock(state: PacerSessionState, block: PacerBlock): void {
    const lowerBound = state.blocks[0]?.started ? 1 : 0
    let index = state.blocks.length
    while (index > lowerBound && state.blocks[index - 1].seq > block.seq) index -= 1
    if (index < lowerBound) index = lowerBound
    state.blocks.splice(index, 0, block)
  }

  public clearSession(sessionId: string): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    state.frame?.cancel()
    this.sessions.delete(sessionId)
  }

  /** 立即按序排空全部块并应用（中断 / 持久化收尾用）。 */
  public flushImmediate(sessionId: string): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    state.frame?.cancel()
    state.frame = null
    this.flushAllBlocks(sessionId, state)
    this.sessions.delete(sessionId)
  }

  private applyImmediateEvent(sessionId: string, event: ChatStreamEvent): void {
    const state = this.sessions.get(sessionId)
    if (state) {
      state.frame?.cancel()
      state.frame = null
      this.flushAllBlocks(sessionId, state)
    }

    this.options.applyImmediateLiveEvent(sessionId, event)
    this.clearSession(sessionId)
  }

  private emitBlockChunk(sessionId: string, block: PacerTextBlock | PacerReasoningBlock, maxChars: number): void {
    const emit = block.pendingChars.slice(0, Math.max(1, maxChars))
    if (!emit) return
    block.pendingChars = block.pendingChars.slice(emit.length)

    if (block.kind === 'text') {
      this.options.applyTextChunk(sessionId, emit)
    } else {
      this.options.applyDeferredLiveEvent(sessionId, {
        type: 'reasoning',
        payload: { id: block.reasoningId, text: emit },
      })
    }
  }

  private flushAllBlocks(sessionId: string, state: PacerSessionState): void {
    const streaming = this.options.isSessionStreaming(sessionId)

    for (const block of state.blocks) {
      if (block.kind === 'text') {
        if (block.pendingChars) this.options.applyTextChunk(sessionId, block.pendingChars)
        block.pendingChars = ''
        continue
      }

      if (block.kind === 'reasoning') {
        if (block.pendingChars) {
          const event: ChatStreamEvent = {
            type: 'reasoning',
            payload: { id: block.reasoningId, text: block.pendingChars },
          }
          if (streaming) this.options.applyDeferredLiveEvent(sessionId, event)
          else this.options.applyCachedEvent(sessionId, event)
        }
        block.pendingChars = ''
        continue
      }

      while (!block.events.isEmpty) {
        const event = block.events.shift()
        if (!event) continue
        if (streaming) this.options.applyDeferredLiveEvent(sessionId, event)
        else this.options.applyCachedEvent(sessionId, event)
      }
    }

    state.blocks = []
  }

  private flushSession(sessionId: string): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    state.frame = null

    if (!this.options.isSessionStreaming(sessionId)) {
      // 会话已被外部收尾（如中断）：排空并丢弃挂起的终止事件（已由别处 finalize）。
      this.flushAllBlocks(sessionId, state)
      this.clearSession(sessionId)
      return
    }

    // 平滑收尾中（已收到 end/done）：连最后一个吐空的块也出队，直至队列排空再 finalize。
    const draining = isPresent(state.pendingTerminal)
    while (state.blocks.length > (draining ? 0 : 1) && blockIsDrained(state.blocks[0])) {
      state.blocks.shift()
    }

    if (state.blocks.isEmpty) {
      // 积压逐帧吐完 → 此刻才应用挂起的终止事件（finalize），正文不再一次性闪现。
      this.applyPendingTerminal(sessionId, state)
      this.sessions.delete(sessionId)
      return
    }

    const backlogChars = state.blocks.reduce((sum, block) => sum + blockPendingCharCount(block), 0)
    const backlogEvents = state.blocks.reduce(
      (sum, block) => sum + (block.kind === 'event' ? block.events.length : 0),
      0
    )
    // 平滑收尾中禁用 hardCap 整批排空：哪怕积压很大也按 maxChars 上限逐帧吐完，正文不再瞬现。
    const budget = resolveStreamPaceBudget(
      { backlogChars, backlogEvents },
      this.options.tuning,
      { smooth: draining }
    )

    if (budget.forceDrain) {
      this.flushAllBlocks(sessionId, state)
      this.applyPendingTerminal(sessionId, state)
      this.sessions.delete(sessionId)
      return
    }

    const front = state.blocks[0]
    front.started = true
    if (front.kind === 'event') {
      let applied = 0
      while (applied < budget.eventBudget && !front.events.isEmpty) {
        const event = front.events.shift()
        if (event) {
          this.options.applyDeferredLiveEvent(sessionId, event)
          applied += 1
        }
      }
    } else {
      this.emitBlockChunk(sessionId, front, budget.charBudget)
    }

    // 队首已收尾且吐空则出队。
    if (state.blocks.length > 1 && blockIsDrained(state.blocks[0])) {
      state.blocks.shift()
    }

    this.rescheduleIfPending(sessionId, state)
  }

  private rescheduleIfPending(sessionId: string, state: PacerSessionState): void {
    const hasPending = state.blocks.some(
      (block) => blockPendingCharCount(block) > 0 || (block.kind === 'event' && !block.events.isEmpty)
    )
    // 平滑收尾中即使队首已吐空也要继续排帧，下一帧出队收尾块并应用终止事件。
    if (hasPending || isPresent(state.pendingTerminal)) {
      this.scheduleSession(sessionId, state)
      return
    }

    // 仍有一个直播中的空队首块时保留 state（供后续增量并入），但不空转排帧。
    if (state.blocks.isEmpty) this.sessions.delete(sessionId)
  }

  private getSessionState(sessionId: string): PacerSessionState {
    let state = this.sessions.get(sessionId)
    if (!state) {
      state = { blocks: [], frame: null, pendingTerminal: null, reasoningRawText: new Map() }
      this.sessions.set(sessionId, state)
    }
    return state
  }

  private applyPendingTerminal(sessionId: string, state: PacerSessionState): void {
    if (!state.pendingTerminal) return
    const terminal = state.pendingTerminal
    state.pendingTerminal = null
    this.options.applyImmediateLiveEvent(sessionId, terminal)
  }

  private scheduleSession(sessionId: string, state: PacerSessionState): void {
    if (isPresent(state.frame)) return

    state.frame = this.options.timers.nextFrame(() => this.flushSession(sessionId), {
      label: `stream.pace.flush:${sessionId}`,
    })
  }
}
