/**
 * chatCardResolutionStore — 卡片结算的**唯一写入口**：把 resolution 落进会话消息里对应的 block。
 *
 * ## 为什么不再有 localStorage / useState
 * 「这张卡我处理过了」以前有三个权威源：`velaros:user-action-card-{completed,consumed,timeout}:`
 * 三个 localStorage 前缀（只写不清理、无上限增长）、`AssistantMessageSegments` 里一个 `useState`
 * （messageId 一变就清空）、以及主进程 SQLite。没有一份跟着会话存档走——换台机器或清一次浏览器
 * 存储，历史动作卡全部复活成可点状态，历史定时任务提案卡还能**二次创建**。
 *
 * 现在结算就是会话事实：写进 block 的 `resolution`，随存档持久化，渲染层只读。
 *
 * ## 立刻写盘的理由
 * 结构化持久化指纹只看时间线结构（消息条数 / 末条 id 等），改一个块内字段不会触发即时写盘；
 * 用户点完卡就关窗口，结算会丢。所以这里走 `persistChatSessionToDiskNow` 显式落盘——与调试
 * trace、思考翻译同一条"局部更新后显式写盘"的既有路径。
 */
import type { ConversationCardResolution } from '@velaros-ai/ui/conversation/contracts'

import type { ProductConversationContentBlock } from '@shared/conversation/ProductConversation'
import { persistChatSessionToDiskNow } from '@hooks/chat/runtime/hooks/useChatPersistence'
import { getChatState, updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'

/** 结算目标：一张用户动作卡，或一张定时任务提案卡。 */
type ChatCardResolutionTarget =
  | { kind: 'user-action-card'; cardId: string }
  | { kind: 'scheduled-task-proposal'; proposalId: string }

function blockMatchesTarget(
  block: ProductConversationContentBlock,
  target: ChatCardResolutionTarget
): boolean {
  if (target.kind === 'user-action-card')
    return block.type === 'user-action-card' && block.card.id === target.cardId

  return block.type === 'scheduled-task-proposal' && block.proposal.id === target.proposalId
}

function applyResolutionToSession(
  session: ChatSession,
  target: ChatCardResolutionTarget,
  resolution: ConversationCardResolution
): ChatSession {
  let changed = false
  const messages = session.messages.map((message) => {
    let messageChanged = false
    const blocks = message.blocks.map((block) => {
      if (!blockMatchesTarget(block, target)) return block

      messageChanged = true
      return { ...block, resolution }
    })

    if (!messageChanged) return message

    changed = true
    return { ...message, blocks }
  })

  return changed ? { ...session, messages } : session
}

/**
 * 记录一次卡片结算。
 *
 * 目标块不在当前已加载的消息窗口里（分页出去了、或者是坞位上的渲染层自有卡）时是 no-op：
 * 那类卡没有存档载体，其生命周期由布防方自己收（例如转交卡在坞位上直接移除）。
 */
export function recordChatCardResolution(input: {
  sessionId: string
  target: ChatCardResolutionTarget
  resolution: ConversationCardResolution
}): void {
  let didChange = false
  updateChatSession(input.sessionId, (session) => {
    const next = applyResolutionToSession(session, input.target, input.resolution)
    didChange = next !== session
    return next
  })
  if (!didChange) return

  const session = getChatState().sessions.find((entry) => entry.id === input.sessionId)
  if (session) persistChatSessionToDiskNow(session)
}

/** 组装一条结算记录（统一打 settledAt 时戳）。 */
export function buildChatCardResolution(
  input: Omit<ConversationCardResolution, 'settledAt'> & { settledAt?: number }
): ConversationCardResolution {
  return { ...input, settledAt: input.settledAt ?? Date.now() }
}
