import {
  branchTimelineKey,
  DEFAULT_ACTIVE_BRANCH_ID,
  isChatSessionStateSaveSnapshot,
} from '@velaros/ipc'
import { z } from 'zod'

import { readStringScalar } from '@velaros-ai/velaros/core/utils/unknownJsonRecord'

import { userFacingError } from '@shared/UserFacingError'

import {
  hashJson,
  MessageChunkSize,
  ObjectHashPattern,
  parseHistoryJson,
} from '../../utils/history'
import type {
  MessageChunkRef,
  MessageTimelineRef,
  ParsedSessionSaveInput,
  SessionManifest,
  StoredMessageChunk,
  StoredMessageEnvelope,
  TimelineSaveInput,
  WorkerThreadRef,
} from '../types/HistoryTypes'

import { isStoredMessageEnvelope } from './HistoryPayloads'
import { WorkerThreadRefsSchema } from './HistoryWorkerThreads'

const TimelineRefSchema = z
  .object({
    key: z.string(),
    messageCount: z.number().int().nonnegative(),
    chunks: z.array(
      z.object({
        start: z.number().int().nonnegative(),
        end: z.number().int().positive(),
        hash: z.string().regex(ObjectHashPattern),
        inherited: z
          .object({
            sessionId: z.string().min(1),
            key: z.string().min(1),
            end: z.number().int().positive(),
          })
          .optional(),
      })
    ),
  })
  .refine(
    (timeline) =>
      (timeline.chunks.at(-1)?.end ?? 0) === timeline.messageCount &&
      timeline.chunks.every((chunk, index) => {
        const previous = timeline.chunks[index - 1]
        return (
          chunk.start === (previous?.end ?? 0) &&
          chunk.start < chunk.end &&
          (chunk.inherited
            ? (!previous || Boolean(previous.inherited)) &&
              chunk.end <= chunk.inherited.end &&
              chunk.inherited.end - chunk.start <= MessageChunkSize
            : chunk.end === Math.min(chunk.start + MessageChunkSize, timeline.messageCount))
        )
      })
  )

const SessionManifestSchema = z
  .object({
    version: z.literal(2),
    savedAt: z.number().finite().nonnegative(),
    sessionId: z.string().min(1),
    session: z.record(z.string(), z.unknown()),
    timeline: TimelineRefSchema,
    workerThreads: WorkerThreadRefsSchema,
    fork: z.object({ sessionId: z.string().min(1), messageId: z.string().min(1) }).optional(),
  })
  .refine(
    (manifest) =>
      manifest.timeline.key === branchTimelineKey(resolveActiveBranchId(manifest.session)) &&
      Boolean(manifest.fork) === Boolean(manifest.timeline.chunks[0]?.inherited) &&
      (Boolean(manifest.fork) || manifest.workerThreads.every((thread) => !thread.sourceSessionId))
  )

const MessageChunkSchema = z.object({
  version: z.literal(2),
  sessionId: z.string(),
  timelineKey: z.string(),
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
  messages: z.array(z.custom<StoredMessageEnvelope>(isStoredMessageEnvelope)),
})

/** 全部显式字段先校验；纯输入错误不能撤销先前合法的异步保存。 */
export function parseSessionSaveInput(sessionId: string, input: unknown): ParsedSessionSaveInput {
  if (
    !isChatSessionStateSaveSnapshot(input) ||
    input.timeline.key !== branchTimelineKey(resolveActiveBranchId(input.session)) ||
    new Set(input.workerThreads.map((thread) => thread.threadId)).size !==
      input.workerThreads.length
  )
    throw historySnapshotError()
  const messages = [
    ...input.timeline.messages,
    ...input.workerThreads.flatMap((thread) => thread.messages),
  ]
  if (
    messages.some(
      (message) => Object.hasOwn(message, 'payloadRef') || Object.hasOwn(message, 'serialized')
    )
  )
    throw historySnapshotError()
  const messageIds = new Set(messages.map((message) => message.id))
  if (Object.keys(input.payloads).some((id) => !messageIds.has(id))) throw historySnapshotError()
  const {
    messages: _messages,
    messagePaging: _paging,
    workerThreads: _workers,
    ...metadata
  } = input.session
  return {
    session: { ...metadata, id: sessionId },
    timeline: input.timeline,
    workerThreads: input.workerThreads,
    payloads: new Map(Object.entries(input.payloads)),
  }
}

/** 每段正文包含完整身份，其实际 JSON 字节决定不可变路径。 */
export function createMessageChunk(
  sessionId: string,
  timelineKey: string,
  start: number,
  messages: StoredMessageEnvelope[]
): StoredMessageChunk {
  return { version: 2, sessionId, timelineKey, start, end: start + messages.length, messages }
}

/** 一条主线与全部子线程摘要只发布在同一根中。 */
export function buildSessionManifest(
  session: Record<string, unknown>,
  key: string,
  messages: StoredMessageEnvelope[],
  workerThreads: WorkerThreadRef[],
  savedAt: number,
  existing: Nullable<SessionManifest>
): SessionManifest {
  const sessionId = readStringScalar(session.id) ?? ''
  const chunks = existing?.timeline.chunks.filter((chunk) => chunk.inherited) ?? []
  for (let start = chunks.at(-1)?.end ?? 0; start < messages.length; start += MessageChunkSize) {
    const chunk = createMessageChunk(
      sessionId,
      key,
      start,
      messages.slice(start, start + MessageChunkSize)
    )
    chunks.push({ start: chunk.start, end: chunk.end, hash: hashJson(chunk) })
  }
  return {
    version: 2,
    savedAt,
    sessionId,
    session,
    timeline: { key, messageCount: messages.length, chunks },
    workerThreads,
    ...(existing?.fork && { fork: existing.fork }),
  }
}

export function parseSessionManifest(raw: Uint8Array): SessionManifest {
  return SessionManifestSchema.parse(parseHistoryJson(raw))
}

/** 文件原始字节、会话、主线和区间都必须命中唯一根引用。 */
export function parseMessageChunk(
  raw: Uint8Array,
  sessionId: string,
  timelineKey: string,
  ref: MessageChunkRef
): StoredMessageChunk {
  const chunk = MessageChunkSchema.parse(parseHistoryJson(raw, ref.hash))
  if (
    chunk.sessionId !== sessionId ||
    chunk.timelineKey !== timelineKey ||
    chunk.start !== ref.start ||
    chunk.end !== ref.end ||
    chunk.messages.length !== ref.end - ref.start
  )
    throw userFacingError('STORAGE_READ_FAILED', '消息分片与会话索引不一致。', {
      key: 'errors.storage.historyUnavailable',
    })
  return chunk
}

/** 局部窗口只替换已加载区间，不拥有删除未加载后缀的权限。 */
export function mergeLoadedMessages(
  existing: StoredMessageEnvelope[],
  loaded: StoredMessageEnvelope[],
  loadedStart: number
): StoredMessageEnvelope[] {
  const next = [...existing]
  loaded.forEach((message, index) => {
    next[loadedStart + index] = message
  })
  return next
}

export function shouldIgnoreDestructiveEmptySave(
  input: TimelineSaveInput,
  existing: Nullable<SessionManifest>
): boolean {
  return (existing?.timeline.messageCount ?? 0) > 0 && input.messages.length === 0
}

/** 不把保存时间算作正文变化；worker 与 payload 的内容身份已在引用中。 */
export function manifestContentFingerprint(manifest: Nullable<SessionManifest>): string {
  if (!manifest) return ''
  return hashJson({
    sessionId: manifest.sessionId,
    session: manifest.session,
    timeline: manifest.timeline,
    workerThreads: manifest.workerThreads,
    fork: manifest.fork,
  })
}

function resolveActiveBranchId(session: Record<string, unknown>): string {
  return readStringScalar(session.activeBranchId) || DEFAULT_ACTIVE_BRANCH_ID
}

export function resolveTimelineRef(
  manifest: SessionManifest,
  branchId?: LooseOptional<string>
): Nullable<MessageTimelineRef> {
  return !branchId?.trim() || manifest.timeline.key === branchTimelineKey(branchId.trim())
    ? manifest.timeline
    : null
}

export function historySnapshotError(cause?: unknown): Error {
  return userFacingError(
    'VALIDATION',
    '会话快照不完整或格式无效，已拒绝保存。',
    { key: 'errors.storage.snapshotInvalid' },
    { cause }
  )
}

export function historyWriteError(path: string, cause?: unknown): Error {
  return userFacingError(
    'STORAGE_READ_FAILED',
    '会话历史不可读，已拒绝覆盖历史。',
    { key: 'errors.storage.historyUnavailable' },
    { cause, context: { path } }
  )
}
