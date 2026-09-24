import { userFacingError } from '@shared/errors/UserFacingError'
import { createHash } from 'node:crypto'

import { join } from 'node:path'

import type {
  ChatSessionPayloadSnapshot,
  ChatSessionToolResultPayload,
  ChatSessionWidgetArtifactVersion,
  SerializedMessage,
} from '@velaros-ai/agent/protocol'
import type {
  StoredMessagePayloadBlob,
  StoredToolPayloadBlob,
  StoredWidgetArtifactPayloadBlob,
} from '../types/HistoryTypes'
import {
  isArray,
  isBlank,
  isEmpty,
  isPresent,
  isTrue,
  isNumber,
  isPlainObject,
  isString,
  numberOrNull,
} from '@velaros-ai/core'

/** 隐藏系统工作区下 payload 根目录名。 */
export const PayloadRootDirectoryName = 'payloads'

/** user 侧 serialized message blob 子目录。 */
export const UserMessagePayloadDirectoryName = 'messages/user'

/** assistant 侧 serialized message blob 子目录。 */
export const AssistantMessagePayloadDirectoryName = 'messages/assistant'

/** 工具结果 blob 子目录（含 toolCallId 与 ctx-payload: 键）。 */
export const ToolPayloadDirectoryName = 'tools'

/** Widget artifact 版本 blob 子目录。 */
export const WidgetArtifactPayloadDirectoryName = 'artifacts/widgets'

/** 单个 blob JSON 文件的 schema 版本。 */
export const PayloadBlobVersion = 1
/** blob 文件路径：dir + sha256(key).json。 */
export function getBlobPath(dir: string, key: string): string {
  return join(dir, `${hashKey(key)}.json`)
}

/** Record 键（messageId / toolCallId / ctx-payload ref）→ 文件名 stem。 */
export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

/** 三表均为空时视为 empty snapshot，save 会 rm 整个 payloads 目录。 */
export function isEmptySnapshot(snapshot: ChatSessionPayloadSnapshot): boolean {
  return (
    isEmpty(Object.keys(snapshot.userMessages)) &&
    isEmpty(Object.keys(snapshot.assistantMessages)) &&
    isEmpty(Object.keys(snapshot.toolResults)) &&
    isEmpty(Object.keys(snapshot.widgetArtifacts ?? {}))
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
  snapshot: ChatSessionPayloadSnapshot,
  compactToolResult: (value: unknown) => unknown
): ChatSessionPayloadSnapshot {
  const widgetArtifacts = normalizeWidgetArtifacts(snapshot.widgetArtifacts)
  return {
    sessionId: snapshot.sessionId.trim(),
    userMessages: normalizeSerializedMessages(snapshot.userMessages, 'user'),
    assistantMessages: normalizeSerializedMessages(snapshot.assistantMessages, 'assistant'),
    toolResults: normalizeToolResults(snapshot.toolResults, compactToolResult),
    ...optionalWidgetArtifacts(widgetArtifacts),
  }
}

/** 仅在存在组件产物时加入可选快照字段。 */
export function optionalWidgetArtifacts(
  widgetArtifacts: Record<string, ChatSessionWidgetArtifactVersion>
): Partial<Pick<ChatSessionPayloadSnapshot, 'widgetArtifacts'>> {
  return isEmpty(Object.keys(widgetArtifacts)) ? {} : { widgetArtifacts }
}

/** 过滤非法 SerializedMessage 条目，强制 role 与目录一致。 */
export function normalizeSerializedMessages(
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
  raw: string,
  compactToolResult: (value: unknown) => unknown
): Nullable<[string, ChatSessionToolResultPayload]> {
  const parsed = JSON.parse(raw) as Partial<StoredToolPayloadBlob>
  if (
    parsed.version !== PayloadBlobVersion ||
    !isString(parsed.key) ||
    !isPlainObject(parsed.payload)
  )
    return null
  const payload = normalizeToolResultPayload(parsed.payload, compactToolResult)
  return payload ? [parsed.key, payload] : null
}

/** 解析单条组件产物 blob。 */
export function parseWidgetArtifactPayloadBlob(
  raw: string
): Nullable<[string, ChatSessionWidgetArtifactVersion]> {
  const parsed = JSON.parse(raw) as Partial<StoredWidgetArtifactPayloadBlob>
  if (
    parsed.version !== PayloadBlobVersion ||
    !isString(parsed.key) ||
    !isPlainObject(parsed.artifact)
  )
    return null
  const artifact = normalizeWidgetArtifact(parsed.artifact)
  return artifact ? [parsed.key, artifact] : null
}

/** 批量 normalize toolResults Record。 */
export function normalizeToolResults(
  toolResults: LooseOptional<Record<string, unknown>>,
  compactToolResult: (value: unknown) => unknown
): Record<string, ChatSessionToolResultPayload> {
  if (!isPlainObject(toolResults)) return {}

  return Object.fromEntries(
    Object.entries(toolResults).flatMap(([toolCallId, payload]) => {
      if (!toolCallId.trim()) return []

      const normalizedPayload = normalizeToolResultPayload(payload, compactToolResult)
      return normalizedPayload ? [[toolCallId, normalizedPayload] as const] : []
    })
  )
}

/** 批量 normalize widget artifact 版本 Record。 */
export function normalizeWidgetArtifacts(
  artifacts: LooseOptional<Record<string, unknown>>
): Record<string, ChatSessionWidgetArtifactVersion> {
  if (!isPlainObject(artifacts)) return {}

  return Object.fromEntries(
    Object.entries(artifacts).flatMap(([key, artifact]) => {
      if (!key.trim()) return []

      const normalizedArtifact = normalizeWidgetArtifact(artifact)
      return normalizedArtifact ? [[key, normalizedArtifact] as const] : []
    })
  )
}

/** 单条 tool payload 校验：serializedResult + displayResult 必填，可选 hash/payloadRef。 */
export function normalizeToolResultPayload(
  payload: unknown,
  compactToolResult: (value: unknown) => unknown
): Nullable<ChatSessionToolResultPayload> {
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
    displayResult: compactToolResult(displayResult),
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

/** 单条 widget artifact 版本校验：源码和编译 HTML 均必须可用。 */
export function normalizeWidgetArtifact(
  payload: unknown
): Nullable<ChatSessionWidgetArtifactVersion> {
  if (!isPlainObject(payload)) return null

  const artifactId = optionalTrimmedString(payload.artifactId)
  const versionId = optionalTrimmedString(payload.versionId)
  const title = optionalTrimmedString(payload.title)
  const htmlSource = isString(payload.htmlSource) ? payload.htmlSource : ''
  const compiledHtml = isString(payload.compiledHtml) ? payload.compiledHtml : ''
  const sessionId = optionalTrimmedString(payload.sessionId)
  const createdFromMessageId = optionalTrimmedString(payload.createdFromMessageId)
  const createdFromToolCallId = optionalTrimmedString(payload.createdFromToolCallId)
  const createdAt = numberOrNull(payload.createdAt)

  if (
    !artifactId ||
    !versionId ||
    !title ||
    isBlank(htmlSource) ||
    isBlank(compiledHtml) ||
    !sessionId ||
    !createdFromMessageId ||
    !createdFromToolCallId ||
    !isNumber(createdAt)
  )
    return null

  const normalized: ChatSessionWidgetArtifactVersion = {
    artifactId,
    versionId,
    title,
    htmlSource,
    compiledHtml,
    sessionId,
    createdFromMessageId,
    createdFromToolCallId,
    createdAt,
  }

  return normalized
}

/** 非空 trim 字符串，否则 undefined。 */
export function optionalTrimmedString(value: unknown): string | undefined {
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

/** 旧执行栈的长文本引用前缀。 */
const ContextUserTextPayloadRefPrefix = 'ctx-user-payload:'

const SessionRuntimeArchiveToolNames = new Set([
  '__file_snapshot__',
  '__file_rename__',
  '__file_observation__',
  '__tool_attempt_input__',
  '__tool_attempt_outcome__',
  '__tool_attempt_claim__',
  '__project_edit_target__',
  '__project_file_reference__',
  '__project_change__',
  '__project_list-page__',
])
/** 保留旧执行栈仍引用的工具原文、输入、运行档案与长文本；调用方已处理显式空快照。 */
export function mergeContentAddressedToolResults(
  existing: ChatSessionPayloadSnapshot,
  next: ChatSessionPayloadSnapshot
): ChatSessionPayloadSnapshot {
  const nextHashes = new Set(
    Object.values(next.toolResults).map(
      (payload) => payload.hash ?? hashSerializedToolResult(payload.serializedResult)
    )
  )
  // 输入副本与原调用同生命周期，失败的调用也一样保留。
  const referencedToolInputs = new Set(
    [
      ...Object.keys(next.toolResults),
      ...Object.values(next.toolResults).flatMap((payload) =>
        payload.toolCallId ? [payload.toolCallId] : []
      ),
      ...Object.values(next.assistantMessages).flatMap((message) =>
        message.toolCalls.map((call) => call.toolCallId)
      ),
    ].map((toolCallId) => `input:${toolCallId}`)
  )
  const referencedKeys = collectReferencedContextPayloadKeys(next)
  const preserved = Object.fromEntries(
    Object.entries(existing.toolResults).filter(
      ([key, payload]) =>
        isUserTextContentAddressedPayload(key, payload) ||
        // 运行时档案随会话保留；renderer 的可见转录不携带这些内部引用。
        (SessionRuntimeArchiveToolNames.has(payload.toolName ?? '') &&
          isContentAddressedToolPayload(key, payload)) ||
        (isContentAddressedToolPayload(key, payload) &&
          (nextHashes.has(payload.hash ?? hashSerializedToolResult(payload.serializedResult)) ||
            referencedKeys.has(key) ||
            (payload.toolCallId && referencedToolInputs.has(payload.toolCallId))))
    )
  )
  const preservedUserMessages = Object.fromEntries(
    Object.entries(existing.userMessages).filter(([key]) =>
      key.startsWith(ContextUserTextPayloadRefPrefix)
    )
  )

  if (isEmpty(Object.keys(preserved)) && isEmpty(Object.keys(preservedUserMessages))) return next

  return {
    ...next,
    userMessages: { ...preservedUserMessages, ...next.userMessages },
    toolResults: { ...preserved, ...next.toolResults },
  }
}

/** 扫描 snapshot 各 payload 正文里仍被引用的内容寻址键（折叠信封的 ref/payloadRef）。 */
function collectReferencedContextPayloadKeys(snapshot: ChatSessionPayloadSnapshot): Set<string> {
  const referenced = new Set<string>()
  // 两种前缀都要匹配:'ctx-user-payload:' 里 'ctx-' 后面接的是 'user-',窄正则扫不到它。
  const pattern = /ctx-(?:user-)?payload:[A-Za-z0-9%._-]+:[A-Za-z0-9]+/g

  for (const payload of Object.values(snapshot.toolResults)) {
    const haystacks = [payload.serializedResult]
    if (isPresent(payload.displayResult)) {
      try {
        haystacks.push(JSON.stringify(payload.displayResult))
      } catch {
        // arch-guard:silent-catch-ok displayResult 不可序列化时跳过——引用扫描是尽力而为的保底。
      }
    }
    for (const haystack of haystacks) {
      if (!isString(haystack)) continue
      for (const match of haystack.match(pattern) ?? []) referenced.add(match)
    }
  }

  return referenced
}

/** 判断 tool blob 是否为 Context OS 内容寻址条目（键或 payloadRef 以 ctx-payload: 开头）。 */
function isContentAddressedToolPayload(
  key: string,
  payload: ChatSessionToolResultPayload
): boolean {
  return key.startsWith('ctx-payload:') || isTrue(payload.payloadRef?.startsWith('ctx-payload:'))
}

/** 判断 blob 是否为超大 user 正文的内容寻址条目（`ctx-user-payload:` 键或 payloadRef）。 */
function isUserTextContentAddressedPayload(
  key: string,
  payload: ChatSessionToolResultPayload
): boolean {
  return (
    key.startsWith(ContextUserTextPayloadRefPrefix) ||
    isTrue(payload.payloadRef?.startsWith(ContextUserTextPayloadRefPrefix))
  )
}

/** serializedResult 内容的 SHA256，与 ContextPayloadStore hash 对齐。 */
function hashSerializedToolResult(serializedResult: string): string {
  return createHash('sha256').update(serializedResult).digest('hex')
}
