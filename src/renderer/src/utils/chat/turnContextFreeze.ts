import { renderTurnContextBlock } from '@velaros-ai/agent/chat'
import type {
  ChatMessageTurnContext,
  ContextDeltaReceipt,
  TurnContextDelta,
  TurnContextSourceId,
} from '@velaros-ai/agent/protocol'
import { isConversationTurnInputMessage } from '@velaros-ai/agent/protocol'
import { isEmpty, isPresent } from '@velaros-ai/core'

import type { TurnContextPeekSnapshot } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { TurnContextAnchorHeartbeatUserTurns } from '@shared/capabilities/DesktopTurnContextPolicy'
import type { ProductConversationMessage as ChatMessage } from '@shared/conversation/ProductConversation'

import { groupTurnContextChips } from './turnContextChipGroups.utils'

interface TurnContextFreezeResult {
  /** 追加进 serialized.textBlocks 的冻结块；无内容为 null（0 字符护栏）。 */
  textBlock: Nullable<string>
  /** 挂上 ChatMessage 的 receipt + 气泡 chips；main 在 accept 后据 receipt 提交 cursor。 */
  turnContext: ChatMessageTurnContext
}

interface FreezeTurnContextInput {
  snapshot: Nullable<TurnContextPeekSnapshot>
  dismissedDeltaIds: readonly string[]
  space: WorkspaceSpaceKind
  contextViewId: Nullable<string>
  /** 会话已有消息（不含本条），用于找上次 receipt 与心跳计数。 */
  history: readonly ChatMessage[]
  /** 本条 user 消息 id（anchors 重发时成为新的载体）。 */
  messageId: string
}

/**
 * 发送时冻结环境回合上下文（纯函数、零 IO；快照来自内存缓存）。
 *
 * anchors 重发条件（任一）：会话首个 receipt / space 或 contextView.viewId 变化（并入
 * anchorGeneration）/ anchors 内容变化 / source generation 变化（重启）/ 载体消息距今
 * ≥ 心跳轮数（防旧 user 轮被注意力路由摘要化后 anchors 失联）。
 *
 * 返回 null 表示本条消息完全不附加（无 delta、无 anchors 重发、无 dismissed 需推进）。
 */
export function freezeTurnContextForSend(
  input: FreezeTurnContextInput
): Nullable<TurnContextFreezeResult> {
  const { snapshot, space, contextViewId, history, messageId } = input
  if (!snapshot || snapshot.space !== space) return null

  const lastReceipt = findLastReceipt(history)
  const dismissedSet = new Set(input.dismissedDeltaIds)
  const fresh = snapshot.deltas.filter((delta) => !isAlreadyObserved(lastReceipt, snapshot, delta))
  const included = fresh.filter((delta) => !dismissedSet.has(delta.id))
  const dismissedDeltaIds = fresh
    .filter((delta) => dismissedSet.has(delta.id))
    .map((delta) => delta.id)

  const anchorGeneration = `${space}|${contextViewId ?? 'raw'}|${snapshot.anchorsHash}`
  const resendAnchors =
    !isEmpty(snapshot.anchors) &&
    (!lastReceipt ||
      lastReceipt.anchorGeneration !== anchorGeneration ||
      hasSourceGenerationChanged(lastReceipt, snapshot) ||
      countUserTurnsSinceCarrier(history, lastReceipt.anchorCarrierMessageId) >=
        TurnContextAnchorHeartbeatUserTurns)

  if (
    isEmpty(included) &&
    isEmpty(snapshot.overflowNotes) &&
    !resendAnchors &&
    isEmpty(dismissedDeltaIds)
  )
    return null

  const textBlock = renderTurnContextBlock({
    anchors: resendAnchors ? snapshot.anchors : [],
    overflowNotes: snapshot.overflowNotes,
    deltas: included,
  })

  const receipt: ContextDeltaReceipt = {
    observedThrough: snapshot.observedThrough,
    includedDeltaIds: included.map((delta) => delta.id),
    dismissedDeltaIds,
    anchorGeneration,
    anchorCarrierMessageId: resendAnchors
      ? messageId
      : (lastReceipt?.anchorCarrierMessageId ?? messageId),
  }

  return {
    textBlock,
    turnContext: {
      receipt,
      chips: groupTurnContextChips(included).map((group) => ({
        sourceId: group.sourceId,
        label: group.label,
      })),
    },
  }
}

/** 把冻结结果应用到刚构建的 user 消息（不可变更新）。 */
export function applyTurnContextFreezeToMessage(
  message: ChatMessage,
  freeze: Nullable<TurnContextFreezeResult>
): ChatMessage {
  if (!freeze) return message

  const serialized =
    freeze.textBlock && message.serialized
      ? {
          ...message.serialized,
          textBlocks: [...message.serialized.textBlocks, freeze.textBlock],
        }
      : message.serialized

  return { ...message, serialized, turnContext: freeze.turnContext }
}

/**
 * 第二道幂等门：上一条消息的 receipt 已经覆盖到的 delta 一律不再冻。
 *
 * 「恰好一次」原本只有 cursor 一道门，而 cursor 的前进与 renderer 快照之间隔着一次 IPC 往返，
 * 天然有窗口——快照一陈旧，同一批 delta 就会被连续几条消息反复冻进历史（审计 U13）。这道门是
 * 纯函数、零 IO、零新状态：receipt 里本来就有 observedThrough，比一比 seq 即可。
 * 与 main 侧「commit 也广播失效」互为独立两道门，任一失效另一道仍在。
 */
function isAlreadyObserved(
  lastReceipt: Nullable<ContextDeltaReceipt>,
  snapshot: TurnContextPeekSnapshot,
  delta: TurnContextDelta
): boolean {
  const observed = lastReceipt?.observedThrough[delta.sourceId]
  const current = snapshot.observedThrough[delta.sourceId]
  if (!observed || !current) return false

  // 代次不同 = 账本重建过，旧 seq 与新 seq 不可比，一律当没见过（宁可重发也不静默吞）。
  return observed.generation === current.generation && delta.seq <= observed.seq
}

function findLastReceipt(history: readonly ChatMessage[]): Nullable<ContextDeltaReceipt> {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index]
    if (message && isConversationTurnInputMessage(message) && message.turnContext?.receipt)
      return message.turnContext.receipt
  }
  return null
}

function hasSourceGenerationChanged(
  lastReceipt: ContextDeltaReceipt,
  snapshot: TurnContextPeekSnapshot
): boolean {
  return (
    Object.entries(snapshot.observedThrough) as Array<
      [TurnContextSourceId, { generation: string; seq: number }]
    >
  ).some(([sourceId, cursor]) => {
    const previous = lastReceipt.observedThrough[sourceId]
    return isPresent(previous) && previous.generation !== cursor.generation
  })
}

/** 载体消息之后的 user 轮数；载体已被裁剪找不到时视为超限（强制重发）。 */
function countUserTurnsSinceCarrier(
  history: readonly ChatMessage[],
  carrierMessageId: string
): number {
  let count = 0
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index]
    if (message?.id === carrierMessageId) return count
    if (message && isConversationTurnInputMessage(message)) count += 1
  }
  return TurnContextAnchorHeartbeatUserTurns
}
