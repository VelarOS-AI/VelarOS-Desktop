import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { writeJsonFileAtomically } from '@velaros/core/utils/FilePersistence'

import { WorkspaceInternalEntryNames } from '../../../shared/constants/workspaceVisibility'
import type {
  ChatContextEvidenceRecord,
  ChatContextRetrievalIndexDiagnostics,
  ChatContextRetrievalIndexSourceFingerprint,
  ChatMessage,
  SerializedMessage,
} from '../../../shared/types'
import { storagePathService } from '../core/PathService'

import { ChatSessionStateFileName } from './StateStore'

const ChatContextRetrievalIndexVersion = 1
const log =
  typeof Log === 'undefined'
    ? { debug: (): void => undefined }
    : Log.tag('ChatContextRetrievalIndexStore')

interface ChatContextRetrievalIndexMessageEntry {
  handleId: string
  messageId: string
  messageIndex: number
  role: SerializedMessage['role'] | ChatMessage['role']
  timestamp: number
  text: string
  searchableText: string
  summary: string
  toolNames: string[]
}

interface ChatContextRetrievalIndexReferencedPath {
  path: string
  source: string
}

interface ChatContextRetrievalIndexToolPayloadEntry {
  handleId: string
  toolCallId: string
  searchableText: string
  logReferences: ChatContextRetrievalIndexReferencedPath[]
  artifactReferences: ChatContextRetrievalIndexReferencedPath[]
}

interface ChatContextRetrievalIndexSnapshot {
  version: typeof ChatContextRetrievalIndexVersion
  sessionId: string
  builtAt: number
  sourceFingerprint: ChatContextRetrievalIndexSourceFingerprint
  messages: ChatContextRetrievalIndexMessageEntry[]
  toolPayloads: ChatContextRetrievalIndexToolPayloadEntry[]
  evidence: ChatContextEvidenceRecord[]
}

interface ChatContextRetrievalIndexStore {
  loadFresh(sessionId: string): Promise<Nullable<ChatContextRetrievalIndexSnapshot>>
  save(sessionId: string, snapshot: ChatContextRetrievalIndexSnapshot): Promise<void>
  getDiagnostics?(sessionId: string): Promise<ChatContextRetrievalIndexDiagnostics>
}

function asRecord(value: unknown): Nullable<Record<string, unknown>> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function normalizeReferencedPath(value: unknown): Nullable<ChatContextRetrievalIndexReferencedPath> {
  const record = asRecord(value)
  if (!record || typeof record.path !== 'string' || typeof record.source !== 'string') {
    return null
  }

  return {
    path: record.path,
    source: record.source,
  }
}

function normalizeMessageEntry(value: unknown): Nullable<ChatContextRetrievalIndexMessageEntry> {
  const record = asRecord(value)
  if (
    !record ||
    typeof record.handleId !== 'string' ||
    typeof record.messageId !== 'string' ||
    typeof record.messageIndex !== 'number' ||
    typeof record.role !== 'string' ||
    typeof record.timestamp !== 'number' ||
    typeof record.text !== 'string' ||
    typeof record.searchableText !== 'string' ||
    typeof record.summary !== 'string'
  ) {
    return null
  }

  return {
    handleId: record.handleId,
    messageId: record.messageId,
    messageIndex: record.messageIndex,
    role: record.role as SerializedMessage['role'] | ChatMessage['role'],
    timestamp: record.timestamp,
    text: record.text,
    searchableText: record.searchableText,
    summary: record.summary,
    toolNames: Array.isArray(record.toolNames)
      ? record.toolNames.filter((item): item is string => typeof item === 'string')
      : [],
  }
}

function normalizeToolPayloadEntry(value: unknown): Nullable<ChatContextRetrievalIndexToolPayloadEntry> {
  const record = asRecord(value)
  if (
    !record ||
    typeof record.handleId !== 'string' ||
    typeof record.toolCallId !== 'string' ||
    typeof record.searchableText !== 'string'
  ) {
    return null
  }

  return {
    handleId: record.handleId,
    toolCallId: record.toolCallId,
    searchableText: record.searchableText,
    logReferences: Array.isArray(record.logReferences)
      ? record.logReferences
          .map(normalizeReferencedPath)
          .filter((item): item is ChatContextRetrievalIndexReferencedPath => !!item)
      : [],
    artifactReferences: Array.isArray(record.artifactReferences)
      ? record.artifactReferences
          .map(normalizeReferencedPath)
          .filter((item): item is ChatContextRetrievalIndexReferencedPath => !!item)
      : [],
  }
}

function normalizeEvidence(value: unknown): Nullable<ChatContextEvidenceRecord> {
  const record = asRecord(value)
  return record && typeof record.id === 'string'
    ? record as unknown as ChatContextEvidenceRecord
    : null
}

function normalizeFingerprint(value: unknown): Nullable<ChatContextRetrievalIndexSourceFingerprint> {
  const record = asRecord(value)
  if (!record) {
    return null
  }

  const stateMtimeMs = typeof record.stateMtimeMs === 'number' ? record.stateMtimeMs : null
  const payloadMtimeMs = typeof record.payloadMtimeMs === 'number' ? record.payloadMtimeMs : null
  return { stateMtimeMs, payloadMtimeMs }
}

function fingerprintsEqual(
  left: ChatContextRetrievalIndexSourceFingerprint,
  right: ChatContextRetrievalIndexSourceFingerprint
): boolean {
  if (left.stateMtimeMs == null && left.payloadMtimeMs == null) {
    return false
  }
  if (right.stateMtimeMs == null && right.payloadMtimeMs == null) {
    return false
  }

  return left.stateMtimeMs === right.stateMtimeMs && left.payloadMtimeMs === right.payloadMtimeMs
}

/**
 * 聊天上下文检索索引文件存储。
 *
 * 负责把检索索引快照写入会话工作区，并通过会话状态文件和载荷文件指纹判断索引是否仍然新鲜。
 */
class ChatContextRetrievalIndexFileStore implements ChatContextRetrievalIndexStore {
  /** 返回索引文件的存在性、有效性和相对当前会话载荷的新鲜度诊断。 */
  public async getDiagnostics(sessionId: string): Promise<ChatContextRetrievalIndexDiagnostics> {
    const normalizedSessionId = sessionId.trim()
    const indexPath = this.getIndexFilePath(normalizedSessionId)
    const currentFingerprint = await this.readSourceFingerprint(normalizedSessionId)
    const raw = await readFile(indexPath, 'utf-8').catch(() => null)
    if (!raw) {
      return this.buildDiagnostics({
        sessionId: normalizedSessionId,
        indexPath,
        currentFingerprint,
        exists: false,
        snapshot: null,
        staleReason: 'missing-index',
      })
    }

    const snapshot = this.normalizeSnapshot(raw)
    if (!snapshot) {
      return this.buildDiagnostics({
        sessionId: normalizedSessionId,
        indexPath,
        currentFingerprint,
        exists: true,
        snapshot: null,
        staleReason: 'invalid-index',
      })
    }

    const fresh = fingerprintsEqual(snapshot.sourceFingerprint, currentFingerprint)
    return this.buildDiagnostics({
      sessionId: normalizedSessionId,
      indexPath,
      currentFingerprint,
      exists: true,
      snapshot,
      staleReason: fresh ? null : 'source-fingerprint-mismatch',
    })
  }

  /** 只读取与当前会话消息和载荷指纹匹配的检索索引快照。 */
  public async loadFresh(sessionId: string): Promise<Nullable<ChatContextRetrievalIndexSnapshot>> {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) {
      return null
    }

    const indexPath = this.getIndexFilePath(normalizedSessionId)
    const raw = await readFile(indexPath, 'utf-8').catch(() => null)
    if (!raw) {
      return null
    }

    const currentFingerprint = await this.readSourceFingerprint(normalizedSessionId)
    const snapshot = this.normalizeSnapshot(raw)
    if (!snapshot || snapshot.sessionId !== normalizedSessionId) {
      return null
    }

    return fingerprintsEqual(snapshot.sourceFingerprint, currentFingerprint)
      ? snapshot
      : null
  }

  /** 保存检索索引快照，并在写入前刷新版本号、会话号和源指纹。 */
  public async save(sessionId: string, snapshot: ChatContextRetrievalIndexSnapshot): Promise<void> {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) {
      return
    }

    const indexPath = this.getIndexFilePath(normalizedSessionId)
    const durableSnapshot: ChatContextRetrievalIndexSnapshot = {
      ...snapshot,
      version: ChatContextRetrievalIndexVersion,
      sessionId: normalizedSessionId,
      builtAt: Date.now(),
      sourceFingerprint: await this.readSourceFingerprint(normalizedSessionId),
    }

    await writeJsonFileAtomically(indexPath, durableSnapshot)
  }

  private buildDiagnostics(input: {
    sessionId: string
    indexPath: string
    currentFingerprint: ChatContextRetrievalIndexSourceFingerprint
    exists: boolean
    snapshot: Nullable<ChatContextRetrievalIndexSnapshot>
    staleReason: Nullable<string>
  }): ChatContextRetrievalIndexDiagnostics {
    const snapshot = input.snapshot
    const logReferenceCount = snapshot?.toolPayloads.reduce(
      (total, toolPayload) => total + toolPayload.logReferences.length,
      0
    ) ?? 0
    const artifactReferenceCount = snapshot?.toolPayloads.reduce(
      (total, toolPayload) => total + toolPayload.artifactReferences.length,
      0
    ) ?? 0

    return {
      sessionId: input.sessionId,
      indexPath: input.indexPath,
      exists: input.exists,
      fresh: input.exists && input.staleReason == null,
      staleReason: input.staleReason,
      builtAt: (isPresent(snapshot?.builtAt) ? snapshot?.builtAt : null),
      sourceFingerprint: (isPresent(snapshot?.sourceFingerprint) ? snapshot?.sourceFingerprint : null),
      currentFingerprint: input.currentFingerprint,
      messageCount: snapshot?.messages.length ?? 0,
      toolPayloadCount: snapshot?.toolPayloads.length ?? 0,
      evidenceCount: snapshot?.evidence.length ?? 0,
      logReferenceCount,
      artifactReferenceCount,
      lastLoadSource: input.exists
        ? input.staleReason == null
          ? 'fresh-index'
          : input.staleReason === 'invalid-index'
            ? 'invalid-index'
            : 'stale-index'
        : 'missing-index',
      lastBuildDurationMs: null,
      lastBuiltAt: (isPresent(snapshot?.builtAt) ? snapshot?.builtAt : null),
      recentQueries: [],
    }
  }

  private normalizeSnapshot(raw: string): Nullable<ChatContextRetrievalIndexSnapshot> {
    try {
      const parsed = JSON.parse(raw) as unknown
      const record = asRecord(parsed)
      const sourceFingerprint = normalizeFingerprint(record?.sourceFingerprint)
      if (
        !record ||
        record.version !== ChatContextRetrievalIndexVersion ||
        typeof record.sessionId !== 'string' ||
        typeof record.builtAt !== 'number' ||
        !sourceFingerprint
      ) {
        return null
      }

      return {
        version: ChatContextRetrievalIndexVersion,
        sessionId: record.sessionId,
        builtAt: record.builtAt,
        sourceFingerprint,
        messages: Array.isArray(record.messages)
          ? record.messages
              .map(normalizeMessageEntry)
              .filter((item): item is ChatContextRetrievalIndexMessageEntry => !!item)
          : [],
        toolPayloads: Array.isArray(record.toolPayloads)
          ? record.toolPayloads
              .map(normalizeToolPayloadEntry)
              .filter((item): item is ChatContextRetrievalIndexToolPayloadEntry => !!item)
          : [],
        evidence: Array.isArray(record.evidence)
          ? record.evidence
              .map(normalizeEvidence)
              .filter((item): item is ChatContextEvidenceRecord => !!item)
          : [],
      }
    } catch (error) {
      log.debug('解析聊天上下文检索索引快照失败', { error })
      return null
    }
  }

  private async readSourceFingerprint(
    sessionId: string
  ): Promise<ChatContextRetrievalIndexSourceFingerprint> {
    const sessionDir = storagePathService.getSessionWorkspaceDir(sessionId)
    const [stateMtimeMs, payloadMtimeMs] = await Promise.all([
      this.readFileMtimeMs(join(sessionDir, ChatSessionStateFileName)),
      this.readFileMtimeMs(join(sessionDir, WorkspaceInternalEntryNames.CHAT_SESSION_PAYLOADS)),
    ])
    return { stateMtimeMs, payloadMtimeMs }
  }

  private async readFileMtimeMs(path: string): Promise<Nullable<number>> {
    const stats = await stat(path).catch(() => null)
    return stats?.isFile() ? stats.mtimeMs : null
  }

  private getIndexFilePath(sessionId: string): string {
    return join(
      storagePathService.getSessionWorkspaceDir(sessionId),
      WorkspaceInternalEntryNames.CHAT_RETRIEVAL_INDEX
    )
  }
}

export {
  type ChatContextRetrievalIndexDiagnostics,
  ChatContextRetrievalIndexFileStore,
  type ChatContextRetrievalIndexMessageEntry,
  type ChatContextRetrievalIndexReferencedPath,
  type ChatContextRetrievalIndexSnapshot,
  type ChatContextRetrievalIndexSourceFingerprint,
  type ChatContextRetrievalIndexStore,
  type ChatContextRetrievalIndexToolPayloadEntry,
  ChatContextRetrievalIndexVersion,
}
