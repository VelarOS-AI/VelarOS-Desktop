import {
  isArray,
  isFiniteNumber,
  isPlainObject,
  isString,
  isUndefined,
} from '@velaros-ai/velaros/core'

import type { ChatAttachmentMeta, ContentBlock, SerializedImageAttachment } from './index'

// ─── 渲染层消息（含 UI 状态，不跨 IPC） ───────────────────────────────────────

/** 用户输入、运行内引导、交互回答与宿主通知各有明确语义；助手输出由 role 标识。 */
export type ChatMessageConversationKind =
  | 'turn-input'
  | 'run-guidance'
  | 'interaction-reply'
  | 'system-notice'
  | 'assistant-output'

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  /** 用户消息创建时必须标注产品语义；助手消息可省略，由 role 标识。 */
  conversationKind?: ChatMessageConversationKind
  /** 一次用户提交触发的完整运行边界；用于上下文压缩识别最后一轮。 */
  runId?: string
  /** 当前聊天轮次边界；初始与 runId 相同，后续可细分多 turn 运行。 */
  turnId?: string
  /** 结构化内容块列表；纯文本时 blocks 只有一个 TextBlock */
  blocks: ContentBlock[]
  attachments?: ChatAttachmentMeta[]
  serialized?: SerializedMessage
  /** 用户在运行中补充给下一轮的引导消息状态。 */
  guidanceStatus?: 'awaiting-decision' | 'pending' | 'sent' | 'accepted' | 'applied' | 'paused'
  /** 毫秒时间戳，由客户端本地生成 */
  timestamp: number
}

interface ChatMessageConversationSemanticInput {
  readonly role?: unknown
  readonly conversationKind?: unknown
}

const ChatMessageConversationKinds = new Set(
  Object.keys({
    'turn-input': true,
    'run-guidance': true,
    'interaction-reply': true,
    'system-notice': true,
    'assistant-output': true,
  } satisfies Record<ChatMessageConversationKind, true>)
)

export function isChatMessageConversationKind(
  value: unknown
): value is ChatMessageConversationKind {
  return isString(value) && ChatMessageConversationKinds.has(value)
}

export function isConversationTurnInputMessage(
  message: ChatMessageConversationSemanticInput
): boolean {
  return message.role === 'user' && message.conversationKind === 'turn-input'
}

export function isRunGuidanceMessage(message: ChatMessageConversationSemanticInput): boolean {
  return message.role === 'user' && message.conversationKind === 'run-guidance'
}

// ─── 本次输入与独立载荷 ─────────────────────────────────────────────────────

/**
 * 本次输入和独立持久载荷使用的纯数据格式；会话历史由 Platform 持有。
 */
export interface SerializedMessage {
  /** 来源 ChatMessage id，作为运行时接纳输入的稳定身份。 */
  messageId?: string
  /** 来源 ChatMessage runId。 */
  runId?: string
  /** 来源 ChatMessage turnId。 */
  turnId?: string
  /** 来源 ChatMessage timestamp。 */
  timestamp?: number
  role: 'user' | 'assistant'
  /** 纯文本块 */
  textBlocks: string[]
  /** 用户消息中附带的图片输入，会按 image part 发送给模型 */
  imageAttachments?: SerializedImageAttachment[]
  /** 已完成的 tool call，用于重建多轮上下文 */
  toolCalls: Array<{
    toolCallId: string
    toolName: string
    /** 发送给模型前裁剪过的工具参数，避免生成文件等大输入被跨轮回放 */
    args: Record<string, unknown>
    /** 发送给模型前裁剪过的工具结果，避免跨次请求时上下文膨胀 */
    serializedResult?: string
  }>
}

/** 当前输入与持久载荷共用完整合同，不从缺失字段推断旧消息形状。 */
export function isSerializedMessage(value: unknown): value is SerializedMessage {
  return (
    isPlainObject(value) &&
    (value.role === 'user' || value.role === 'assistant') &&
    ['messageId', 'runId', 'turnId'].every(
      (key) => isUndefined(value[key]) || isString(value[key])
    ) &&
    (isUndefined(value.timestamp) || isFiniteNumber(value.timestamp)) &&
    isArray(value.textBlocks) &&
    value.textBlocks.every(isString) &&
    isArray(value.toolCalls) &&
    value.toolCalls.every(isSerializedToolCall) &&
    (isUndefined(value.imageAttachments) ||
      (isArray(value.imageAttachments) &&
        value.imageAttachments.every(isSerializedImageAttachment)))
  )
}

function isSerializedToolCall(value: unknown): value is SerializedMessage['toolCalls'][number] {
  return (
    isPlainObject(value) &&
    isString(value.toolCallId) &&
    isString(value.toolName) &&
    isPlainObject(value.args) &&
    (isUndefined(value.serializedResult) || isString(value.serializedResult))
  )
}

function isSerializedImageAttachment(value: unknown): value is SerializedImageAttachment {
  return (
    isPlainObject(value) &&
    value.kind === 'image' &&
    ['id', 'filename', 'mediaType', 'data'].every((key) => isString(value[key])) &&
    (isUndefined(value.preview) ||
      (isPlainObject(value.preview) &&
        isString(value.preview.data) &&
        isString(value.preview.mediaType))) &&
    isFiniteNumber(value.size) &&
    value.size >= 0
  )
}
