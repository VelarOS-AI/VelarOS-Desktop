import type { ChatStreamEvent, ChatStreamNoticeEvent } from '@velaros/ipc/protocol'

import {
  ConversationTextNotice,
  type ConversationTextProjection,
  ConversationThinkingNotice,
  type ConversationThinkingProjection,
} from '@velaros-ai/host-runtime/ConversationContracts'
import {
  isConversationTextProjection,
  isConversationThinkingProjection,
} from '@velaros-ai/host-runtime/ConversationGuards'
import { isEmpty } from '@velaros-ai/velaros/core'

/** 能逐字揭示的快照：正文的预览与接纳、思考的更新。撤回照结构事件排。 */
type RevealSnapshot =
  | { kind: typeof ConversationTextNotice; projection: ConversationTextProjection }
  | { kind: typeof ConversationThinkingNotice; projection: ConversationThinkingProjection }

/** 一段待揭示的字：某个快照从 `base` 到末尾这一截，`shown` 是其中已经写进会话的字数。 */
type RevealSegment = RevealSnapshot & {
  sequence: number
  base: number
  shown: number
}

/** 揭示出来的一步：写进会话的整段快照；把某个快照揭示完整的那一步带上它的流序号。 */
interface ChatStreamRevealStep {
  event: ChatStreamNoticeEvent
  completedSequence?: number
}

/** 读某条通知对应的块此刻在会话里的字。 */
export type ChatStreamShownText = (
  sessionId: string,
  event: ChatStreamNoticeEvent
) => LooseOptional<string>

/**
 * 正文与思考的逐字揭示账。主进程按回合节流后发整段快照；这里把每个快照比已经交出去的字长出来的那一截
 * 交给起搏器的正文通道逐帧吐，并按先进先出记住这些字各属于哪个块。起搏器吐出一段，就换回一条条
 * 「到这个位置为止」的整段快照写进会话，重放照样幂等；快照揭示完整时才确认它的流序号。节奏只有
 * 起搏器这一个时钟。
 */
export class ChatStreamRevealLedger {
  private readonly segments = new Map<string, RevealSegment[]>()

  public constructor(private readonly shownText: ChatStreamShownText) {}

  /**
   * 能逐字揭示的快照登记一段，返回要交给起搏器的字。别的事件、撤回、没有多出来的字（接纳时正文和
   * 最后一次预览一样）或和已有的字对不上前缀的快照返回空串，照结构事件排在已登记的字后面。
   */
  public admit(sessionId: string, sequence: number, event: ChatStreamEvent): string {
    if (event.type !== 'notice') return ''
    const snapshot = revealSnapshot(event)
    if (!snapshot) return ''
    const known = this.knownText(sessionId, event, snapshot.projection.id)
    const { text } = snapshot.projection
    if (text.length <= known.length || !text.startsWith(known)) return ''
    const queue = this.segments.get(sessionId) ?? []
    queue.push({ ...snapshot, sequence, base: known.length, shown: 0 })
    this.segments.set(sessionId, queue)
    return text.slice(known.length)
  }

  /** 起搏器吐出了这么多个字：按先进先出换成写进会话的整段快照。 */
  public take(sessionId: string, count: number): ChatStreamRevealStep[] {
    const queue = this.segments.get(sessionId)
    if (!queue) return []
    const steps: ChatStreamRevealStep[] = []
    let remaining = count
    for (let segment = queue[0]; remaining > 0 && segment; segment = queue[0]) {
      const length = segment.projection.text.length
      const step = Math.min(remaining, length - segment.base - segment.shown)
      segment.shown += step
      remaining -= step
      const end = segment.base + segment.shown
      const revealed: ChatStreamRevealStep = { event: revealEvent(segment, end, end >= length) }
      if (end >= length) {
        revealed.completedSequence = segment.sequence
        queue.shift()
      }
      steps.push(revealed)
    }
    if (isEmpty(queue)) this.segments.delete(sessionId)
    return steps
  }

  /** 起搏器丢弃了这个会话的积压（中止、重新开流）：还没吐的字不再有人来换。 */
  public clear(sessionId: string): void {
    this.segments.delete(sessionId)
  }

  /** 这个块已经交出去的字：还有没吐完的段就是最后一段的快照，否则是会话里现在的字。 */
  private knownText(sessionId: string, event: ChatStreamNoticeEvent, id: string): string {
    const pending = this.segments
      .get(sessionId)
      ?.findLast((segment) => segment.projection.id === id)
    return pending?.projection.text ?? this.shownText(sessionId, event) ?? ''
  }
}

function revealSnapshot(event: ChatStreamNoticeEvent): Nullable<RevealSnapshot> {
  if (
    event.kind === ConversationTextNotice &&
    isConversationTextProjection(event.payload) &&
    event.payload.phase !== 'rejected'
  )
    return { kind: ConversationTextNotice, projection: event.payload }
  if (
    event.kind === ConversationThinkingNotice &&
    isConversationThinkingProjection(event.payload) &&
    event.payload.phase === 'update'
  )
    return { kind: ConversationThinkingNotice, projection: event.payload }
  return null
}

/** 揭示到 `end` 为止的整段快照；没揭示完的正文先按预览写，揭示完整才用快照自己的阶段（接纳）。 */
function revealEvent(
  segment: RevealSegment,
  end: number,
  complete: boolean
): ChatStreamNoticeEvent {
  const text = segment.projection.text.slice(0, end)
  if (segment.kind === ConversationThinkingNotice)
    return { type: 'notice', kind: segment.kind, payload: { ...segment.projection, text } }
  const phase = complete ? segment.projection.phase : 'preview'
  return { type: 'notice', kind: segment.kind, payload: { ...segment.projection, text, phase } }
}
