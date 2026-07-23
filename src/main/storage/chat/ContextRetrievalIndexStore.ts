import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { isArray, isEmpty,isNumber, isPresent, isString, Log, numberOrNull, toNullable, toOptional } from '@velaros/core'
import type {
  ChatContextEvidenceRecord,
  ChatContextRetrievalIndexDiagnostics,
  ChatContextRetrievalIndexSourceFingerprint,
  ChatMessage,
  SerializedMessage,
} from '@velaros/core/types'
import { writeJsonFileAtomically } from '@velaros/core/utils/FilePersistence'
import { asRecord } from '@velaros/core/utils/unknownJsonRecord'

import { storagePathService } from '../core/PathService'

import { PayloadRootDirectoryName } from './PayloadStore'
import { ChatSessionStateFileName } from './StateStore'

/** 索引 snapshot schema 版本；与 Builder 产出一致。 */
const ChatContextRetrievalIndexVersion = 1
/** 索引文件名（位于成员 archive/ 存档区，模型不可见，无需保留名前缀）。 */
const ChatContextRetrievalIndexFileName = 'context-retrieval-index.json'
const log = Log.tag('ChatContextRetrievalIndexStore')

/**
 * 索引中一条可搜索消息的扁平条目（由 IndexBuilder 预计算 searchableText）。
 */
interface ChatContextRetrievalIndexMessageEntry {
  /** retrieve/search 用 handle，如 `message:3`。 */
  handleId: string
  messageId: string
  messageIndex: number
  role: SerializedMessage['role'] | ChatMessage['role']
  timestamp: number
  /** 可见正文摘要。 */
  text: string
  /** rankContextText 输入面。 */
  searchableText: string
  /** UI 列表用短摘要。 */
  summary: string
  toolNames: string[]
}

/** 工具 payload 引用的磁盘路径（日志/artifact）。 */
interface ChatContextRetrievalIndexReferencedPath {
  path: string
  source: string
}

/**
 * 索引中一条工具 payload 的可搜索条目。
 */
interface ChatContextRetrievalIndexToolPayloadEntry {
  handleId: string
  toolCallId: string
  searchableText: string
  logReferences: ChatContextRetrievalIndexReferencedPath[]
  artifactReferences: ChatContextRetrievalIndexReferencedPath[]
}

/**
 * 完整检索索引快照（落盘 JSON + 内存 rebuild 产物）。
 * 由 {@link ContextRetrievalIndexBuilder.build} 生成。
 */
interface ChatContextRetrievalIndexSnapshot {
  version: typeof ChatContextRetrievalIndexVersion
  sessionId: string
  builtAt: number
  /** 用于判断索引是否 stale；见 {@link ChatContextRetrievalIndexFileStore.readSourceFingerprint}。 */
  sourceFingerprint: ChatContextRetrievalIndexSourceFingerprint
  messages: ChatContextRetrievalIndexMessageEntry[]
  toolPayloads: ChatContextRetrievalIndexToolPayloadEntry[]
  evidence: ChatContextEvidenceRecord[]
}

/**
 * 索引存储抽象；默认实现 {@link ChatContextRetrievalIndexFileStore}。
 */
interface ChatContextRetrievalIndexStore {
  loadFresh(sessionId: string): Promise<Nullable<ChatContextRetrievalIndexSnapshot>>
  save(sessionId: string, snapshot: ChatContextRetrievalIndexSnapshot): Promise<void>
  getDiagnostics?(sessionId: string): Promise<ChatContextRetrievalIndexDiagnostics>
}

function normalizeReferencedPath(value: any): Nullable<ChatContextRetrievalIndexReferencedPath> {
  const record = asRecord(value)
  if (!record || !isString(record.path) || !isString(record.source)) return null

  return {
    path: record.path,
    source: record.source,
  }
}

function normalizeMessageEntry(value: any): Nullable<ChatContextRetrievalIndexMessageEntry> {
  const record = asRecord(value)
  if (
    !record ||!isString(record.handleId) ||!isString(record.messageId) ||!isNumber(record.messageIndex) ||!isString(record.role) ||!isNumber(record.timestamp) ||!isString(record.text) ||!isString(record.searchableText) ||!isString(record.summary)
  ) return null

  return {
    handleId: record.handleId,
    messageId: record.messageId,
    messageIndex: record.messageIndex,
    role: record.role as SerializedMessage['role'] | ChatMessage['role'],
    timestamp: record.timestamp,
    text: record.text,
    searchableText: record.searchableText,
    summary: record.summary,
    toolNames:isArray(record.toolNames)
      ? record.toolNames.filter((item): item is string => isString(item))
      : [],
  }
}

function normalizeToolPayloadEntry(value: any): Nullable<ChatContextRetrievalIndexToolPayloadEntry> {
  const record = asRecord(value)
  if (
    !record ||!isString(record.handleId) ||!isString(record.toolCallId) ||!isString(record.searchableText)
  ) return null

  return {
    handleId: record.handleId,
    toolCallId: record.toolCallId,
    searchableText: record.searchableText,
    logReferences:isArray(record.logReferences)
      ? record.logReferences
          .map(normalizeReferencedPath)
          .filter((item): item is ChatContextRetrievalIndexReferencedPath => !!item)
      : [],
    artifactReferences:isArray(record.artifactReferences)
      ? record.artifactReferences
          .map(normalizeReferencedPath)
          .filter((item): item is ChatContextRetrievalIndexReferencedPath => !!item)
      : [],
  }
}

function normalizeEvidence(value: unknown): Nullable<ChatContextEvidenceRecord> {
  const record = asRecord(value)
  if (
    !record ||
    !isString(record.id) ||
    !isString(record.toolCallId) ||
    !isString(record.toolName) ||
    !isString(record.kind) ||
    !isString(record.importance) ||
    !isString(record.lifecycle) ||
    !isNumber(record.createdAt) ||
    !isString(record.summary)
  ) return null

  const evidence: ChatContextEvidenceRecord = {
    id: record.id,
    toolCallId: record.toolCallId,
    toolName: record.toolName,
    kind: record.kind as ChatContextEvidenceRecord['kind'],
    importance: record.importance as ChatContextEvidenceRecord['importance'],
    lifecycle: record.lifecycle as ChatContextEvidenceRecord['lifecycle'],
    createdAt: record.createdAt,
    summary: record.summary,
    path: toOptional(isString(record.path) ? record.path : null),
    revision: toOptional(isString(record.revision) ? record.revision : null),
    contentHash: toOptional(isString(record.contentHash) ? record.contentHash : null),
    excerpt: toOptional(isString(record.excerpt) ? record.excerpt : null),
    fullPayloadRef: toOptional(isString(record.fullPayloadRef) ? record.fullPayloadRef : null),
    freshness: toOptional(
      isString(record.freshness)
        ? record.freshness as ChatContextEvidenceRecord['freshness']
        : null
    ),
    score: toOptional(numberOrNull(record.score)),
    metadata: toOptional(asRecord(record.metadata)),
  }
  return evidence
}

function normalizeFingerprint(value: any): Nullable<ChatContextRetrievalIndexSourceFingerprint> {
  const record = asRecord(value)
  if (!record) return null

  const stateMtimeMs =numberOrNull(record.stateMtimeMs)
  const payloadMtimeMs =numberOrNull(record.payloadMtimeMs)
  const payloadFingerprint = isString(record.payloadFingerprint) ? record.payloadFingerprint : null
  return { stateMtimeMs, payloadMtimeMs, payloadFingerprint }
}

/**
 * 比较索引内 fingerprint 与当前磁盘 fingerprint 是否一致。
 * 双方任一侧全 null 视为不可比（返回 false，强制 rebuild）。
 */
function fingerprintsEqual(
  left: ChatContextRetrievalIndexSourceFingerprint,
  right: ChatContextRetrievalIndexSourceFingerprint
): boolean {
  if (
    !isPresent(left.stateMtimeMs) &&
    !isPresent(left.payloadMtimeMs) &&
    !isPresent(left.payloadFingerprint)
  ) return false
  if (
    !isPresent(right.stateMtimeMs) &&
    !isPresent(right.payloadMtimeMs) &&
    !isPresent(right.payloadFingerprint)
  ) return false

  return (
    left.stateMtimeMs === right.stateMtimeMs &&
    left.payloadMtimeMs === right.payloadMtimeMs &&
    left.payloadFingerprint === right.payloadFingerprint
  )
}

/**
 * 检索索引的**文件系统实现**。
 *
 * ## 文件位置
 * `{memberArchive}/context-retrieval-index.json`
 *
 * ## 新鲜度（`fresh`）
 * `save`/`load` 时写入 {@link sourceFingerprint}：
 * - `manifest.json` `mtime`
 * - `payloads/` 目录 `mtime`
 * - `payloads/` 下所有文件 `path:size:mtime` 排序后 `SHA256`
 *
 * 任一项变化 → `loadFresh` 返回 `null` → {@link ChatContextRetrievalService} `rebuild`。
 */
class ChatContextRetrievalIndexFileStore implements ChatContextRetrievalIndexStore {
  private readonly sourceFingerprintReads = new Map<
    string,
    Promise<ChatContextRetrievalIndexSourceFingerprint>
  >()

  /** 返回索引文件的存在性、有效性和相对当前会话载荷的新鲜度诊断。 */
  public async getDiagnostics(sessionId: string): Promise<ChatContextRetrievalIndexDiagnostics> {
    const normalizedSessionId = sessionId.trim()
    const indexPath = this.getIndexFilePath(normalizedSessionId)
    const currentFingerprint = await this.readSourceFingerprint(normalizedSessionId)
    const raw = await readFile(indexPath, 'utf-8').catch(() => null)
    if (!raw) return this.buildDiagnostics({
        sessionId: normalizedSessionId,
        indexPath,
        currentFingerprint,
        exists: false,
        snapshot: null,
        staleReason: 'missing-index',
      })

    const snapshot = this.normalizeSnapshot(raw)
    if (!snapshot) return this.buildDiagnostics({
        sessionId: normalizedSessionId,
        indexPath,
        currentFingerprint,
        exists: true,
        snapshot: null,
        staleReason: 'invalid-index',
      })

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
    if (!normalizedSessionId) return null

    const indexPath = this.getIndexFilePath(normalizedSessionId)
    const raw = await readFile(indexPath, 'utf-8').catch(() => null)
    if (!raw) return null

    const currentFingerprint = await this.readSourceFingerprint(normalizedSessionId)
    const snapshot = this.normalizeSnapshot(raw)
    if (!snapshot || snapshot.sessionId !== normalizedSessionId) return null

    return fingerprintsEqual(snapshot.sourceFingerprint, currentFingerprint)
      ? snapshot
      : null
  }

  /** 保存检索索引快照，并在写入前刷新版本号、会话号和源指纹。 */
  public async save(sessionId: string, snapshot: ChatContextRetrievalIndexSnapshot): Promise<void> {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) return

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
      fresh: input.exists && !isPresent(input.staleReason),
      staleReason: input.staleReason,
      builtAt: (toNullable(snapshot?.builtAt)),
      sourceFingerprint: (toNullable(snapshot?.sourceFingerprint)),
      currentFingerprint: input.currentFingerprint,
      messageCount: snapshot?.messages.length ?? 0,
      toolPayloadCount: snapshot?.toolPayloads.length ?? 0,
      evidenceCount: snapshot?.evidence.length ?? 0,
      logReferenceCount,
      artifactReferenceCount,
      lastLoadSource: input.exists
        ? !isPresent(input.staleReason)
          ? 'fresh-index'
          : input.staleReason === 'invalid-index'
            ? 'invalid-index'
            : 'stale-index'
        : 'missing-index',
      lastBuildDurationMs: null,
      lastBuiltAt: (toNullable(snapshot?.builtAt)),
      recentQueries: [],
    }
  }

  private normalizeSnapshot(raw: string): Nullable<ChatContextRetrievalIndexSnapshot> {
    try {
      const parsed = JSON.parse(raw)
      const record = asRecord(parsed)
      const sourceFingerprint = normalizeFingerprint(record?.sourceFingerprint)
      if (
        !record ||
        record.version !== ChatContextRetrievalIndexVersion ||!isString(record.sessionId) ||!isNumber(record.builtAt) ||
        !sourceFingerprint
      ) return null

      return {
        version: ChatContextRetrievalIndexVersion,
        sessionId: record.sessionId,
        builtAt: record.builtAt,
        sourceFingerprint,
        messages:isArray(record.messages)
          ? record.messages
              .map(normalizeMessageEntry)
              .filter((item): item is ChatContextRetrievalIndexMessageEntry => !!item)
          : [],
        toolPayloads:isArray(record.toolPayloads)
          ? record.toolPayloads
              .map(normalizeToolPayloadEntry)
              .filter((item): item is ChatContextRetrievalIndexToolPayloadEntry => !!item)
          : [],
        evidence:isArray(record.evidence)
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
    const sessionDir = storagePathService.getSessionArchivePath(sessionId)
    const pending = this.sourceFingerprintReads.get(sessionDir)
    if (pending) return pending

    const read = this.computeSourceFingerprint(sessionDir).finally(() => {
      this.sourceFingerprintReads.delete(sessionDir)
    })
    this.sourceFingerprintReads.set(sessionDir, read)
    return read
  }

  private async computeSourceFingerprint(
    sessionDir: string
  ): Promise<ChatContextRetrievalIndexSourceFingerprint> {
    const payloadRoot = join(sessionDir, PayloadRootDirectoryName)
    const [stateMtimeMs, payloadMtimeMs, payloadFingerprint] = await Promise.all([
      this.readFileMtimeMs(join(sessionDir, ChatSessionStateFileName)),
      this.readDirectoryMtimeMs(payloadRoot),
      this.readDirectoryFingerprint(payloadRoot),
    ])
    return { stateMtimeMs, payloadMtimeMs, payloadFingerprint }
  }

  private async readFileMtimeMs(path: string): Promise<Nullable<number>> {
    const stats = await stat(path).catch(() => null)
    return stats?.isFile() ? stats.mtimeMs : null
  }

  private async readDirectoryMtimeMs(path: string): Promise<Nullable<number>> {
    const stats = await stat(path).catch(() => null)
    return stats?.isDirectory() ? stats.mtimeMs : null
  }

  private async readDirectoryFingerprint(root: string): Promise<Nullable<string>> {
    const rootStats = await stat(root).catch(() => null)
    if (!rootStats?.isDirectory()) return null

    const entries: string[] = []
    const walk = async (dir: string, prefix = ''): Promise<void> => {
      const dirents = await readdir(dir, { withFileTypes: true }).catch(() => [])
      await Promise.all(
        dirents.map(async (dirent) => {
          const relativePath = prefix ? `${prefix}/${dirent.name}` : dirent.name
          const absolutePath = join(dir, dirent.name)
          if (dirent.isDirectory()) {
            await walk(absolutePath, relativePath)
            return
          }
          if (!dirent.isFile()) return

          const fileStats = await stat(absolutePath).catch(() => null)
          if (fileStats?.isFile()) {
            entries.push(`${relativePath}:${fileStats.size}:${fileStats.mtimeMs}`)
          }
        })
      )
    }

    await walk(root)
    if (isEmpty(entries)) return null

    return createHash('sha256').update(entries.sort().join('\n')).digest('hex')
  }

  private getIndexFilePath(sessionId: string): string {
    return join(
      storagePathService.getSessionArchivePath(sessionId),
      ChatContextRetrievalIndexFileName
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
