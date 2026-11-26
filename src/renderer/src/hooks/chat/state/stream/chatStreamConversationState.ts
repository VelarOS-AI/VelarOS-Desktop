import {
  type ChatStreamNoticeEvent,
  type InteractionBlock,
  isContentBlock,
  type WidgetBlock,
} from '@velaros/ipc/protocol'

import { isPlainObject, isString, isUndefined } from '@velaros-ai/velaros/core'

import { ConversationAgentNotice } from '@shared/conversation/ConversationAgent'
import {
  ConversationInteractionNotice,
  isConversationInteractionProjection,
} from '@shared/conversation/ConversationInteraction'
import { ConversationRequestNotice } from '@shared/conversation/ConversationRequest'
import {
  ConversationRunChangesNotice,
  isConversationRunChangesProjection,
} from '@shared/conversation/ConversationRunChanges'
import { ConversationScriptNotice } from '@shared/conversation/ConversationScript'
import { ConversationTextNotice } from '@shared/conversation/ConversationText'
import { ConversationThinkingNotice } from '@shared/conversation/ConversationThinking'
import {
  ConversationWidgetNotice,
  isConversationWidgetProjection,
} from '@shared/conversation/ConversationWidget'
import { type ChatSession } from '@/hooks/chat/runtime/models/chatTypes'

import { applyConversationAgentToSession } from './chatStreamConversationAgentState'
import { applyConversationContentToSession } from './chatStreamConversationContentState'
import { applyConversationRequestToSession } from './chatStreamConversationContext'
import { replaceAt, runSegmentIndexes, updateRunMessage } from './chatStreamConversationMessages'

/**
 * 产品消息写进会话：脚本卡、交互卡、小部件、子 Agent 线程、回合思考与正文、封存请求、本轮改动。
 */
export function applyNoticeToSession(
  session: ChatSession,
  event: ChatStreamNoticeEvent
): ChatSession {
  switch (event.kind) {
    case ConversationScriptNotice:
    case ConversationTextNotice:
    case ConversationThinkingNotice:
      return applyConversationContentToSession(session, event)
    case 'conversation-media': {
      const payload = event.payload
      if (
        !isPlainObject(payload) ||
        !isString(payload.runId) ||
        !isContentBlock(payload.block) ||
        payload.block.type !== 'media-generation'
      )
        return session
      const { runId, block } = payload
      return updateRunMessage(session, runId, (blocks) => {
        const index = blocks.findIndex(
          (item) => item.type === 'media-generation' && item.id === block.id
        )
        return index >= 0 ? replaceAt(blocks, index, block) : [...blocks, block]
      })
    }
    case ConversationAgentNotice:
      return applyConversationAgentToSession(session, event.payload)
    case ConversationWidgetNotice:
      return applyConversationWidgetToSession(session, event.payload)
    case ConversationInteractionNotice:
      return applyConversationInteractionToSession(session, event.payload)

    case ConversationRequestNotice:
      return applyConversationRequestToSession(session, event.payload)
    case ConversationRunChangesNotice:
      return applyConversationRunChangesToSession(session, event.payload)
    default:
      return session
  }
}

/** 小部件：按交来的先后接在运行消息后面，同一个小部件的重放原位替换。 */
function applyConversationWidgetToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationWidgetProjection(payload)) return session
  const block: WidgetBlock = {
    type: 'widget',
    id: payload.id,
    title: payload.title,
    code: payload.code,
    height: payload.height,
  }
  return updateRunMessage(session, payload.runId, (blocks) => {
    const index = blocks.findIndex((item) => item.type === 'widget' && item.id === payload.id)
    return index >= 0 ? replaceAt(blocks, index, block) : [...blocks, block]
  })
}

/** 交互卡：请求到达时接在运行消息后面；回答、跳过或失效时按请求身份原位替换，恢复重放幂等。 */
function applyConversationInteractionToSession(
  session: ChatSession,
  payload: unknown
): ChatSession {
  if (!isConversationInteractionProjection(payload)) return session
  const { runId, ...card } = payload
  const block: InteractionBlock = { ...card, type: 'interaction' }
  return updateRunMessage(session, runId, (blocks) => {
    const index = blocks.findIndex((item) => item.type === 'interaction' && item.id === card.id)
    return index >= 0 ? replaceAt(blocks, index, block) : [...blocks, block]
  })
}

/**
 * 本轮改动：记在这次运行的最后一段上，回答末尾画成改动卡；同一次采集的重放不再改写消息。运行消息不在（这一轮
 * 什么都没画出来）就不记。
 */
function applyConversationRunChangesToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationRunChangesProjection(payload)) return session
  const { runId, ...runChanges } = payload
  const last = runSegmentIndexes(session.messages, runId).at(-1)
  if (isUndefined(last) || session.messages[last]?.runChanges?.capturedAt === runChanges.capturedAt)
    return session
  return {
    ...session,
    messages: session.messages.map((item, index) =>
      index === last ? { ...item, runChanges } : item
    ),
    updatedAt: Date.now(),
  }
}
