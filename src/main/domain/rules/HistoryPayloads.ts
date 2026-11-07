import { createHash } from 'node:crypto'
import { join } from 'node:path'

import type {
  ChatSessionPayloadSnapshot,
  ChatSessionToolResultPayload,
  SerializedMessage,
} from '@velaros/ipc/protocol'

import { isArray, isBlank, isEmpty, isPlainObject, isString } from '@velaros-ai/velaros/core'

import { userFacingError } from '@shared/UserFacingError'

import type { StoredMessagePayloadBlob, StoredToolPayloadBlob } from '../types/HistoryTypes'

/** 隐藏系统工作区下 payload 根目录名。 */
export const PayloadRootDirectoryName = 'payloads'

/** user 侧 serialized message blob 子目录。 */
export const UserMessagePayloadDirectoryName = 'messages/user'

/** assistant 侧 serialized message blob 子目录。 */
export const AssistantMessagePayloadDirectoryName = 'messages/assistant'

/** 工具结果 blob 子目录。 */
export const ToolPayloadDirectoryName = 'tools'

/** 单个 blob JSON 文件的 schema 版本。 */
export const PayloadBlobVersion = 1
/** blob 文件路径：dir + sha256(key).json。 */
export function getBlobPath(dir: string, key: string): string {
  return join(dir, `${hashKey(key)}.json`)
}

/** Record 键（messageId / toolCallId）→ 文件名 stem。 */
export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

/** 三表均为空时视为 empty snapshot，save 会 rm 整个 payloads 目录。 */
export function isEmptySnapshot(snapshot: ChatSessionPayloadSnapshot): boolean {
  return (
    isEmpty(Object.keys(snapshot.userMessages)) &&
    isEmpty(Object.keys(snapshot.assistantMessages)) &&
    isEmpty(Object.keys(snapshot.toolResults))
  )
}

/** 空 sessionId 时的默认 snapshot 结构。 */
export function emptySnapshot(sessionId: string): ChatSessionPayloadSnapshot {
  return {
    sessionId,
    userMessages: {},
    assistantMessages: {},
    toolResults: {},
  }
}

/** trim sessionId 并校验三表字段形状。 */
export function normalizeSnapshot(
  snapshot: ChatSessionPayloadSnapshot
): ChatSessionPayloadSnapshot {
  return {
    sessionId: snapshot.sessionId.trim(),
    userMessages: normalizeSerializedMessages(snapshot.userMessages, 'user'),
    assistantMessages: normalizeSerializedMessages(snapshot.assistantMessages, 'assistant'),
    toolResults: normalizeToolResults(snapshot.toolResults),
  }
}

/** 过滤非法 SerializedMessage 条目，强制 role 与目录一致。 */
function normalizeSerializedMessages(
  messages: LooseOptional<Record<string, SerializedMessage>>,
  expectedRole: SerializedMessage['role']
): Record<string, SerializedMessage> {
  if (!isPlainObject(messages)) return {}

  return Object.fromEntries(
    Object.entries(messages).filter(
      ([messageId, message]) =>
        !!messageId.trim() &&
        isPlainObject(message) &&
        message.role === expectedRole &&
        isArray(message.textBlocks) &&
        isArray(message.toolCalls)
    )
  )
}

/** 解析单条消息 blob；语法错误留给读取方记录。 */
export function parseMessagePayloadBlob(
  raw: string,
  expectedRole: SerializedMessage['role']
): Nullable<[string, SerializedMessage]> {
  const parsed = JSON.parse(raw) as Partial<StoredMessagePayloadBlob>
  if (
    parsed.version !== PayloadBlobVersion ||
    !isString(parsed.key) ||
    !isPlainObject(parsed.message)
  )
    return null
  const message = normalizeSerializedMessages({ [parsed.key]: parsed.message }, expectedRole)[
    parsed.key
  ]
  return message ? [parsed.key, message] : null
}

/** 解析单条工具结果 blob。 */
export function parseToolPayloadBlob(
  raw: string
): Nullable<[string, ChatSessionToolResultPayload]> {
  const parsed = JSON.parse(raw) as Partial<StoredToolPayloadBlob>
  if (
    parsed.version !== PayloadBlobVersion ||
    !isString(parsed.key) ||
    !isPlainObject(parsed.payload)
  )
    return null
  const payload = normalizeToolResultPayload(parsed.payload)
  return payload ? [parsed.key, payload] : null
}

/** 批量 normalize toolResults Record。 */
function normalizeToolResults(
  toolResults: LooseOptional<Record<string, unknown>>
): Record<string, ChatSessionToolResultPayload> {
  if (!isPlainObject(toolResults)) return {}

  return Object.fromEntries(
    Object.entries(toolResults).flatMap(([toolCallId, payload]) => {
      if (!toolCallId.trim()) return []

      const normalizedPayload = normalizeToolResultPayload(payload)
      return normalizedPayload ? [[toolCallId, normalizedPayload] as const] : []
    })
  )
}

/** 单条 tool payload 校验：serializedResult + displayResult 必填，可选 hash/payloadRef。 */
function normalizeToolResultPayload(payload: unknown): Nullable<ChatSessionToolResultPayload> {
  if (!isPlainObject(payload)) return null

  const serializedResult = payload.serializedResult
  const displayResult = payload.displayResult
  if (
    !isString(serializedResult) ||
    isBlank(serializedResult) ||
    Object.is(displayResult, undefined)
  )
    return null

  const normalized: ChatSessionToolResultPayload = {
    serializedResult,
    displayResult,
  }
  const toolCallId = optionalTrimmedString(payload.toolCallId)
  const toolName = optionalTrimmedString(payload.toolName)
  const payloadRef = optionalTrimmedString(payload.payloadRef)
  const hash = optionalTrimmedString(payload.hash)

  if (toolCallId) normalized.toolCallId = toolCallId
  if (toolName) normalized.toolName = toolName
  if (payloadRef) normalized.payloadRef = payloadRef
  if (hash) normalized.hash = hash
  return normalized
}

/** 非空 trim 字符串，否则 undefined。 */
function optionalTrimmedString(value: unknown): string | undefined {
  return isString(value) && !isBlank(value) ? value.trim() : undefined
}

/** 载荷文件不可读时交付可展示的存储错误，保持原文件供恢复。 */
export function payloadReadError(path: string, cause: unknown): Error {
  return userFacingError(
    'STORAGE_READ_FAILED',
    '无法读取会话载荷文件。',
    {
      key: 'errors.storage.payloadUnavailable',
    },
    { cause, context: { path } }
  )
}
