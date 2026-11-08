import { createHash } from 'node:crypto'
import { join } from 'node:path'

import type {
  ChatSessionPayloadSnapshot,
  ChatSessionToolResultPayload,
  SerializedMessage,
} from '@velaros/ipc/protocol'
import { isSerializedMessage } from '@velaros/ipc/protocol'
import { z } from 'zod'

import { isEmpty, isNonBlankString, isUndefined } from '@velaros-ai/velaros/core'

import { userFacingError } from '@shared/UserFacingError'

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

const PayloadKeySchema = z.string().refine(isNonBlankString)
const SerializedMessageSchema = z.custom<SerializedMessage>(isSerializedMessage)
const ToolResultSchema = z.looseObject({
  serializedResult: z.string().refine(isNonBlankString),
  displayResult: z.unknown().refine((value) => !isUndefined(value)),
  toolCallId: z.string().optional(),
  toolName: z.string().optional(),
  payloadRef: z.string().optional(),
  hash: z.string().optional(),
})
const PayloadSnapshotSchema = z.object({
  sessionId: z.string().trim().min(1),
  userMessages: z.record(
    PayloadKeySchema,
    SerializedMessageSchema.refine((message) => message.role === 'user')
  ),
  assistantMessages: z.record(
    PayloadKeySchema,
    SerializedMessageSchema.refine((message) => message.role === 'assistant')
  ),
  toolResults: z.record(PayloadKeySchema, ToolResultSchema),
})
const MessagePayloadBlobSchema = z.object({
  version: z.literal(PayloadBlobVersion),
  key: PayloadKeySchema,
  message: SerializedMessageSchema,
})
const ToolPayloadBlobSchema = z.object({
  version: z.literal(PayloadBlobVersion),
  key: PayloadKeySchema,
  payload: ToolResultSchema,
})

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

/** 完整载荷快照必须整体有效；过滤坏条目会把输入错误变成删除磁盘文件的指令。 */
export function parsePayloadSnapshot(input: unknown): ChatSessionPayloadSnapshot {
  const parsed = PayloadSnapshotSchema.safeParse(input)
  if (!parsed.success)
    throw userFacingError(
      'VALIDATION',
      '会话载荷快照格式无效，已拒绝保存。',
      {
        key: 'errors.storage.snapshotInvalid',
      },
      { cause: parsed.error }
    )
  return parsed.data
}

/** 解析单条消息 blob；语法错误留给读取方记录。 */
export function parseMessagePayloadBlob(
  raw: string,
  expectedRole: SerializedMessage['role']
): Nullable<[string, SerializedMessage]> {
  const parsed = MessagePayloadBlobSchema.safeParse(JSON.parse(raw))
  return parsed.success && parsed.data.message.role === expectedRole
    ? [parsed.data.key, parsed.data.message]
    : null
}

/** 解析单条工具结果 blob。 */
export function parseToolPayloadBlob(
  raw: string
): Nullable<[string, ChatSessionToolResultPayload]> {
  const parsed = ToolPayloadBlobSchema.safeParse(JSON.parse(raw))
  return parsed.success ? [parsed.data.key, parsed.data.payload] : null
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
