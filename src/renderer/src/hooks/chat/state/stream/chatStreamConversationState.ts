import { isPlainObject, isString, optionalWhen } from '@velaros-ai/core'
import type { ConversationExecutionProjection } from '@shared/conversation/ConversationExecution'
import { isConversationTextProjection } from '@shared/conversation/ConversationText'
import type { ChatSession } from '@hooks/chat'

import { makeTextBlock } from '../session/chatSessionState'
import { appendAssistantMessage, createAssistantMessage } from './chatStreamMessage.shared'

/** 按模型回合更新可撤回预览，只有 accepted 正文使用正式消息身份。 */
export function applyConversationTextToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationTextProjection(payload)) return session
  const previewId = `${payload.id}:preview`
  const preview = session.messages.find((message) => message.id === previewId)
  const accepted = session.messages.find((message) => message.id === payload.id)
  if (payload.phase === 'preview' && accepted) return session
  const messages = session.messages.filter((message) => message.id !== previewId)
  if (payload.phase === 'rejected') return { ...session, messages, updatedAt: Date.now() }
  const text = payload.text
  const id = payload.phase === 'accepted' ? payload.id : previewId
  if (!text) return { ...session, messages, updatedAt: Date.now() }
  const message = {
    ...(preview ?? accepted ?? createAssistantMessage([])),
    id,
    blocks: [makeTextBlock(text)],
  }
  if (accepted)
    return {
      ...session,
      messages: messages.map((item) => (item.id === id ? message : item)),
      updatedAt: Date.now(),
    }
  return appendAssistantMessage({ ...session, messages }, message)
}

/** 同一调用在观察更新及恢复重放时原位替换，未结算记录使用明确的状态文字。 */
export function applyConversationExecutionToSession(
  session: ChatSession,
  payload: unknown
): ChatSession {
  if (!isConversationExecutionProjection(payload)) return session
  const { id, summary: s } = payload
  const existing = session.messages.find((message) => message.id === id)
  const clipped = (text: string, truncated: boolean) =>
    truncated ? `${text}\n（内容已截断）` : text
  const input = clipped(s.input, s.inputTruncated)
  const output = clipped(s.output, s.outputTruncated)
  const effect = {
    none: '无外部变更',
    committed: '已提交变更',
    partial: '部分变更',
    unknown: '效果尚未确认',
  }[s.effect]
  const blocks: ChatSession['messages'][number]['blocks'] =
    s.status === 'pending' || s.status === 'cancelled'
      ? [
          makeTextBlock(
            `执行记录：${s.moduleId}.${s.operation}\n\n${s.status === 'pending' ? '尚无完成回执' : '已取消'} · ${effect}\n\n${input}\n\n${output}`
          ),
        ]
      : [
          {
            type: 'tool-call',
            toolCallId: id,
            toolName: `${s.moduleId}.${s.operation}`,
            args: { input },
            result: { output, effect },
            serializedResult: `${output}\n${effect}`,
            isRunning: false,
            error: optionalWhen(s.status === 'failed', output || '操作失败'),
          },
        ]
  const message = { ...(existing ?? createAssistantMessage([])), id, blocks }
  if (existing)
    return {
      ...session,
      messages: session.messages.map((item) => (item.id === id ? message : item)),
      updatedAt: Date.now(),
    }
  return appendAssistantMessage(session, message)
}

/** 只接受有完整状态和有界正文的执行展示，未知内容不能修改消息。 */
function isConversationExecutionProjection(value: unknown): value is ConversationExecutionProjection {
  if (
    !isPlainObject(value) ||
    !isString(value.id) ||
    !value.id.startsWith('conversation:execution:') ||
    !isPlainObject(value.summary)
  )
    return false
  const s = value.summary
  return (
    isString(s.moduleId) &&
    isString(s.operation) &&
    isString(s.status) &&
    ['pending', 'succeeded', 'failed', 'cancelled'].includes(s.status) &&
    isString(s.effect) &&
    ['none', 'committed', 'partial', 'unknown'].includes(s.effect) &&
    isString(s.input) &&
    s.input.length <= 2000 &&
    isString(s.output) &&
    s.output.length <= 6000 &&
    typeof s.inputTruncated === 'boolean' &&
    typeof s.outputTruncated === 'boolean'
  )
}
