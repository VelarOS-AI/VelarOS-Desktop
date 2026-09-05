import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import {
  branchTimelineKey,
  DEFAULT_ACTIVE_BRANCH_ID,
  isConversationTurnInputMessage,
} from '@velaros-ai/agent/protocol'
import { CHAT_STORAGE_SCHEMA_VERSION } from '@velaros-ai/agent/protocol'
import {
  isArray,
  isBlank,
  isEmpty,
  isNumber,
  isObject,
  isPresent,
  isString,
  Log,
  numberOrNull,
  toNullable,
} from '@velaros-ai/core'
import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'
import { asRecord, readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'

import {
  type ChatLoadOlderMessagesResponse,
  type ChatPersistedMessageEnvelope,
  type ChatSessionStateDiskEntry,
  type ChatSessionStateSaveSnapshot,
  type ChatSessionStateTimelineSnapshot,
  type ChatStartupSessionStateResponse,
  isChatPersistedMessageEnvelope,
} from '@velaros/ipc'

import { StoragePaths } from '@shared/constants/storage'

import { deriveSidecarPath } from '../../chat/ledger'
import { storagePathService } from '../core/PathService'
import { SnapshotWriteQueue, type SnapshotWriteBatch } from '../core/SnapshotWriteQueue'
import type { StorageCommitReceipt } from '../core/StorageCommitReceipt'

/**
 * 测试版 v1 会话 manifest，位于成员目录的 archive/ 私有存档区。
 * storage/chat/sessions/<memberId>/ 按 archive/、workspace/、browser/<site>/ 物理分区。
 */
const ChatSessionStateFileName = 'manifest.json'
/** 子 Agent 执行线程独立文件名（位于成员 archive/ 存档区根）。 */
const ChatWorkerThreadsFileName = 'worker-threads-v1.json'
/** 子 Agent 执行线程详情目录名（每个线程一个文件，按需加载）。 */
const WorkerThreadDetailDirectoryName = 'worker-thread-details'
/** manifest schema 版本；与 renderer 保存的 ChatSessionStateSaveSnapshot.version 对齐。 */
const SessionStateSchemaVersion = CHAT_STORAGE_SCHEMA_VERSION
/** 单 chunk 最多消息条数；影响随机读放大与 manifest.chunks 数量。 */
const MessageChunkSize = 64
/** message chunk 文件目录名（相对隐藏系统工作区）。 */
const MessageChunkDirectoryName = 'messages'
/** 单个 message chunk 文件 schema 版本。 */
const MessageChunkSchemaVersion = 1

/**
 * 旁分区文件名后缀全集（按长后缀优先排列——`.prompts.jsonl` 必须先于 `.jsonl` 匹配，
 * 否则 prompt 审计文件会被剥成 `<id>.prompts` 这个不存在的会话，孤儿判定当场失准）。
 */
const SidePartitionFileSuffixes = ['.prompts.jsonl', '.mirror.json', '.jsonl'] as const

/**
 * 一个会话在 chat 根下的两个平行旁分区文件：影子会话账本 + 其身份 sidecar、
 * 执行观测账本 + D3 prompt 审计。三处 sessionId → 路径的推导都走 PathService 单源。
 */
function resolveSessionSidePartitionPaths(sessionId: string): string[] {
  const ledgerPath = storagePathService.getChatLedgerPath(sessionId)
  return [
    ledgerPath,
    deriveSidecarPath(ledgerPath),
    storagePathService.getExecutionSpanLedgerPath(sessionId),
    storagePathService.getPromptAuditLedgerPath(sessionId),
  ]
}

/** 两个旁分区的目录（孤儿扫描按目录逐个枚举）。 */
function resolveSessionSidePartitionDirectories(): string[] {
  return [
    storagePathService.getChatLedgerPartitionPath(),
    storagePathService.getExecutionSpanPartitionPath(),
  ]
}

/** 旁分区文件名 → 会话目录名段；后缀不认识就回 null（别人的文件不碰）。 */
function toSidePartitionSessionSegment(fileName: string): Nullable<string> {
  const suffix = SidePartitionFileSuffixes.find((candidate) => fileName.endsWith(candidate))
  if (!suffix) return null
  const segment = fileName.slice(0, -suffix.length)
  return isBlank(segment) ? null : segment
}

/**
 * manifest 中对一个 chunk 文件的索引条目。
 * hash 为 chunk 内容 SHA256，用于 skip 未变化 chunk 的重复写入。
 */
interface MessageChunkRef {
  /** 文件名 stem，如 `00000000`（start 的 8 位 padding）。 */
  id: string
  /** 该 chunk 在 timeline 中的起始 message 下标（含）。 */
  start: number
  /** 结束下标（不含）。 */
  end: number
  /** 本 chunk 实际消息条数。 */
  count: number
  hash: string
}

/**
 * 一条消息时间线在 manifest 中的引用。
 * 线性主线使用 `branch:{id}` key。
 */
interface MessageTimelineRef {
  key: string
  messageCount: number
  chunks: MessageChunkRef[]
}

/**
 * 磁盘 manifest 根结构（manifest.json）。
 * session 字段不含 messages 数组——消息只在 chunks 里。
 * 扁平「一 session = 一工作区」，不再有内嵌 workspaceContexts。
 */
interface SessionManifest {
  version: typeof SessionStateSchemaVersion
  savedAt: number
  sessionId: string
  /** 当前线性主线对应的 timeline key。 */
  activeTimelineKey: string
  chunkSize: typeof MessageChunkSize
  timelines: MessageTimelineRef[]
  /** StoredChatSession 元数据（title、contextView 等），messages 已 strip。 */
  session: Record<string, any>
}

/** 单个 chunk 文件 on-disk 格式。 */
interface StoredMessageChunk {
  version: typeof MessageChunkSchemaVersion
  sessionId: string
  timelineKey: string
  chunkId: string
  start: number
  end: number
  messages: ChatPersistedMessageEnvelope[]
}

interface StoredWorkerThreadsFile {
  version: 1
  sessionId: string
  workerThreads: unknown[]
}

interface StoredWorkerThreadDetailFile {
  version: 1
  sessionId: string
  threadId: string
  workerThread: Record<string, unknown>
}

/** save 路径上的中间计划：manifest + 各 timeline 完整 messages。 */
interface SessionSavePlan {
  manifest: SessionManifest
  timelines: Map<string, ChatPersistedMessageEnvelope[]>
  workerThreads: Array<Record<string, unknown>>
  workerThreadSummaries: Array<Record<string, unknown>>
}

/** renderer 传入的单条 timeline 窗口（支持 partial + messagePaging 合并）。 */
interface TimelineSaveInput {
  key: string
  messages: ChatPersistedMessageEnvelope[]
  /** partial 模式下已加载窗口的起始 index。 */
  loadedStart: number
  totalCount: Nullable<number>
  /** true 表示只更新了窗口片段，需与磁盘已有 timeline merge。 */
  partial: boolean
  /** 权威总长（仅会话回退填写）：磁盘上超出它的消息一律丢弃。 */
  truncateToTotalCount: Nullable<number>
}

/** load 时 rehydrate 给 renderer 的 messages + 可选 paging。 */
interface TimelineWindow {
  messages: ChatPersistedMessageEnvelope[]
  messagePaging: Nullable<{ loadedFromIndex: number; totalCount: number }>
}

/** parseSessionSaveInput 输出：session 元数据 + 显式 timelines。 */
interface ParsedSessionSaveInput {
  session: Record<string, any>
  timelines: TimelineSaveInput[]
  workerThreads: Array<Record<string, unknown>>
}

/**
 * 会话完整状态磁盘存储。
 *
 * ## 布局（每个隐藏系统/共享工作区）
 * ```
 * manifest.json             ← 轻量元数据 + `timeline`/`chunk` 索引
 * messages/{hash(timelineKey)}/
 *   00000000.json             ← 最多 64 条产品中立消息信封
 *   00000064.json
 * payloads/                   ← 见 `ChatPayloadStore`
 * ```
 *
 * ## 设计要点
 * - **消息与元数据分离**：`manifest.session` 不含 `messages`，避免大 `JSON` 全量重写
 * - **`Chunk` 增量写**：`hash` 不变则 `skip chunk` 文件
 * - **线性 `timeline`**：只保存活动主线与各 workspace context 的活动主线
 * - **`partial save`**：`virtual scroll` 只传窗口时 `merge` 到已有 `timeline`
 * - **防误删**：已有消息时 `ignore` 空 `snapshot save`
 *
 * ## 主要调用方
 * - {@link ChatService} `save`/`load` `session`、`loadOlderMessages`
 * - {@link SessionSearchService.loadAllSessions}
 * - {@link ContextRetrievalIndexBuilder} / {@link ChatContextRetrievalService}
 *
 */
class ChatStateStore {
  private readonly sessionWrites = new SnapshotWriteQueue()

  /**
   * 异步保存会话状态。
   *
   * @param input 当前基线的 {@link ChatSessionStateSaveSnapshot}
   *
   * committed 表示已提交，或盘面已包含同一状态；输入拒绝及被新快照替代不产生提交回执。
   * 无内容变化（manifest fingerprint 相同）时不重写；调用者只能用成功回执确认恢复游标。
   */
  public async saveSession(
    sessionId: string,
    input: ChatSessionStateSaveSnapshot
  ): Promise<StorageCommitReceipt> {
    const committed = await this.sessionWrites.run(sessionId.trim(), (batch) =>
      this.saveSessionNow(sessionId, input, batch)
    )
    return committed ? { status: 'committed' } : { status: 'not-committed', reason: 'not-applied' }
  }

  private async saveSessionNow(
    sessionId: string,
    input: ChatSessionStateSaveSnapshot,
    batch: SnapshotWriteBatch
  ): Promise<boolean> {
    const parsed = this.parseSessionSaveInput(sessionId, input)
    if (!parsed) return false

    const dir = storagePathService.getSessionArchiveDir(sessionId)
    const manifestPath = this.getManifestPathInDir(dir)
    const manifest = await this.loadManifestFromPath(manifestPath)
    const timelineInputs = parsed.timelines
    if (this.shouldIgnoreDestructiveEmptySave(timelineInputs, manifest)) {
      Log.tag('ChatStateStore').warn('ignored empty session snapshot over existing messages', {
        sessionId,
      })
      return false
    }
    const next = await this.buildNextSavePlan({
      existing: manifest,
      session: parsed.session,
      timelineInputs,
      workerThreads: parsed.workerThreads,
    })

    const workerThreadsPath = this.getWorkerThreadsPathInDir(dir)
    const workerThreadSummariesChanged =
      this.hashJson(await this.loadWorkerThreadSummariesFromPath(workerThreadsPath)) !==
      this.hashJson(next.workerThreadSummaries)
    const workerThreadDetailsChanged =
      this.hashJson(await this.loadWorkerThreadDetailsFromDir(dir)) !==
      this.hashJson(next.workerThreads)
    const manifestChanged =
      this.manifestContentFingerprint(manifest) !== this.manifestContentFingerprint(next.manifest)
    if (!manifestChanged && !workerThreadSummariesChanged && !workerThreadDetailsChanged)
      return true

    await mkdir(this.getMessageChunkDir(dir), { recursive: true })
    if (manifestChanged) {
      await this.writeChangedChunks(dir, next, manifest, batch)
      await this.deleteUnreferencedTimelines(dir, next.manifest.timelines, batch)
      await batch.stageJson(manifestPath, next.manifest)
    }
    if (workerThreadSummariesChanged) {
      await this.writeWorkerThreadsFile(
        workerThreadsPath,
        sessionId,
        next.workerThreadSummaries,
        batch
      )
    }
    if (workerThreadDetailsChanged) {
      await this.writeWorkerThreadDetailFiles(dir, sessionId, next.workerThreads, batch)
    }
    return true
  }

  /** beforeunload 同步保存；逻辑同 {@link saveSession}，使用 sync IO。 */
  public saveSessionSync(
    sessionId: string,
    input: ChatSessionStateSaveSnapshot
  ): StorageCommitReceipt {
    const committed = this.sessionWrites.runSync(sessionId.trim(), () =>
      this.saveSessionSyncNow(sessionId, input)
    )
    return committed ? { status: 'committed' } : { status: 'not-committed', reason: 'not-applied' }
  }

  private saveSessionSyncNow(sessionId: string, input: ChatSessionStateSaveSnapshot): boolean {
    const parsed = this.parseSessionSaveInput(sessionId, input)
    if (!parsed) return false

    const dir = storagePathService.getSessionArchiveDir(sessionId)
    const manifestPath = this.getManifestPathInDir(dir)
    const manifest = this.loadManifestFromPathSync(manifestPath)
    const timelineInputs = parsed.timelines
    if (this.shouldIgnoreDestructiveEmptySave(timelineInputs, manifest)) {
      Log.tag('ChatStateStore').warn('ignored empty session snapshot over existing messages', {
        sessionId,
      })
      return false
    }
    const next = this.buildNextSavePlanSync({
      existing: manifest,
      session: parsed.session,
      timelineInputs,
      workerThreads: parsed.workerThreads,
    })

    const workerThreadsPath = this.getWorkerThreadsPathInDir(dir)
    const workerThreadSummariesChanged =
      this.hashJson(this.loadWorkerThreadSummariesFromPathSync(workerThreadsPath)) !==
      this.hashJson(next.workerThreadSummaries)
    const workerThreadDetailsChanged =
      this.hashJson(this.loadWorkerThreadDetailsFromDirSync(dir)) !==
      this.hashJson(next.workerThreads)
    const manifestChanged =
      this.manifestContentFingerprint(manifest) !== this.manifestContentFingerprint(next.manifest)
    if (!manifestChanged && !workerThreadSummariesChanged && !workerThreadDetailsChanged)
      return true

    if (manifestChanged) {
      this.writeChangedChunksSync(dir, next, manifest)
      this.deleteUnreferencedTimelinesSync(dir, next.manifest.timelines)
      writeJsonFileAtomicallySync(manifestPath, next.manifest)
    }
    if (workerThreadSummariesChanged) {
      this.writeWorkerThreadsFileSync(workerThreadsPath, sessionId, next.workerThreadSummaries)
    }
    if (workerThreadDetailsChanged) {
      this.writeWorkerThreadDetailFilesSync(dir, sessionId, next.workerThreads)
    }
    return true
  }

  /**
   * 启动/搜索用：扫描所有隐藏系统工作区，rehydrate 为 StoredChatSession JSON 字符串。
   * 每条 entry：最近窗口 messages（≤80 条全量，否则尾部 60 条 + messagePaging）。
   */
  public async loadAllSessions(): Promise<ChatSessionStateDiskEntry[]> {
    const entries = this.listSessionStateDirectoryNames()
    const sessionsBaseDir = this.getSessionsBaseDir()

    const results: ChatSessionStateDiskEntry[] = []

    await Promise.allSettled(
      entries.map(async (dirName) => {
        const archiveDir = this.getArchiveDirForMemberDirName(sessionsBaseDir, dirName)
        const manifest = await this.loadManifestFromDir(archiveDir)
        if (!manifest) return

        try {
          const session = await this.rehydrateSessionForRenderer(manifest, archiveDir)
          results.push({
            sessionId: manifest.sessionId,
            data: JSON.stringify(session),
          })
        } catch (error) {
          Log.tag('ChatStateStore').error('failed to load session manifest', { error, dirName })
        }
      })
    )

    return results
  }

  /**
   * 启动首屏快速恢复：只挑最近会话，并且只恢复当前 active timeline 的最新窗口。
   * 其它 session 由 loadAllSessions 后台补全。
   */
  public async loadStartupSessionState(
    activeSessionId: Nullable<string>
  ): Promise<ChatStartupSessionStateResponse> {
    const entries = this.listSessionStateDirectoryNames()
    if (isEmpty(entries)) return { activeEntry: null, sessionCount: 0 }
    if (!activeSessionId) return { activeEntry: null, sessionCount: entries.length }

    // PERF GUARD: folders.json 已经给出首屏活跃成员；这里必须按 sessionId 直读。
    // 不要为了定位一个 manifest 对 entries 做 map/loadManifestFromDir，否则会在首屏前解析
    // 全部会话（本地数百份 manifest 时会卡数秒）。全量扫描由后台 loadAllSessions() 承担。
    const manifest = await this.loadManifest(activeSessionId)
    if (!manifest) return { activeEntry: null, sessionCount: entries.length }

    try {
      const session = await this.rehydrateSessionForRenderer(manifest)
      return {
        activeEntry: {
          sessionId: manifest.sessionId,
          data: JSON.stringify(session),
        },
        sessionCount: entries.length,
      }
    } catch (error) {
      Log.tag('ChatStateStore').error('failed to load startup session manifest', {
        error,
        sessionId: activeSessionId,
      })
      return { activeEntry: null, sessionCount: entries.length }
    }
  }

  /**
   * 删除一个会话在盘上的**全部**分区。
   *
   * 成员容器（archive/workspace/browser/engine）只是其中一半：同一个 chat 根下还并排躺着两个
   * 按 sessionId 平铺的**平行分区**——影子会话账本 `ledger/<id>.jsonl` 与其身份 sidecar
   * `<id>.mirror.json`（持**全量**转录，不是尾窗），以及执行观测账本
   * `execution-spans/<id>.jsonl` 与 D3 prompt 审计 `<id>.prompts.jsonl`（每一轮送给模型的
   * 完整上下文全文）。只删成员容器的话，用户删掉一条敏感对话后界面干净、磁盘上原文与 prompt
   * 全文照旧——「删除会话」名不副实，且这两个分区没有任何 GC，永久增长。
   *
   * 删除是不可逆安全边界：宁可多删两条我方自己写的旁账本，也不留半闭环。
   */
  public async deleteSession(sessionId: string): Promise<void> {
    await this.closeSessionWrites(sessionId)
    await rm(storagePathService.getMemberSessionPath(sessionId), { recursive: true, force: true })
    await Promise.all(
      resolveSessionSidePartitionPaths(sessionId).map((path) => rm(path, { force: true }))
    )
  }

  /** 删除协调先封闭各 store；在途准备排空后才允许移除共享的成员目录。 */
  public closeSessionWrites(sessionId: string): Promise<void> {
    return this.sessionWrites.close(sessionId.trim())
  }

  /**
   * 启动时收敛孤儿旁分区：`sessions/` 里已不存在的 sessionId，其影子账本与执行观测账本一并清掉。
   *
   * 存量数据里必然有这种孤儿——影子双跑阶段只接了写没接删；删除中途崩溃也会留残骸。
   * 判据是**成员目录在不在**，而不是「有没有 manifest」：刚建、还没保存过快照的会话没有
   * manifest，拿它当判据会把活会话的账本当孤儿删了。sessions/ 读不动时整体跳过（fail-safe：
   * 读不到成员清单就没有「不存在」这个结论，绝不据此删任何东西）。
   *
   * @returns 实际删除的旁分区文件数（0 = 干净或跳过）。
   */
  public async purgeOrphanSidePartitions(): Promise<number> {
    const sessionsBaseDir = this.getSessionsBaseDir()
    if (!existsSync(sessionsBaseDir)) return 0
    let liveSegments: Set<string>
    try {
      liveSegments = new Set(
        (await readdir(sessionsBaseDir, { withFileTypes: true }))
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
      )
    } catch (error) {
      Log.tag('ChatStateStore').warn('skip orphan side-partition purge: sessions dir unreadable', {
        error,
      })
      return 0
    }

    let removed = 0
    for (const directory of resolveSessionSidePartitionDirectories()) {
      const names = await readdir(directory).catch(() => [] as string[])
      for (const name of names) {
        const segment = toSidePartitionSessionSegment(name)
        if (!segment || liveSegments.has(segment)) continue
        await rm(join(directory, name), { force: true }).then(
          () => {
            removed += 1
          },
          (error: unknown) => {
            Log.tag('ChatStateStore').warn('orphan side-partition removal failed', { error, name })
          }
        )
      }
    }
    if (removed > 0) {
      Log.tag('ChatStateStore').info('purged orphan session side partitions', { removed })
    }
    return removed
  }

  /**
   * 虚拟滚动向上翻页：加载 `[loadedFromIndex, beforeIndex)` 区间的更早消息。
   * 对齐到 user 消息边界，避免截断 assistant/tool 轮次中间。
   */
  public async loadOlderMessages(
    sessionId: string,
    beforeIndex: number,
    count: number,
    branchId?: LooseOptional<string>
  ): Promise<ChatLoadOlderMessagesResponse> {
    const manifest = await this.loadManifest(sessionId)
    const timeline = manifest ? this.resolveTimelineRef(manifest, branchId) : null
    if (!manifest || !timeline || timeline.messageCount <= 0)
      return { messages: [], loadedFromIndex: beforeIndex, hasMore: false }

    const targetEnd = Math.min(beforeIndex, timeline.messageCount)
    if (targetEnd <= 0) return { messages: [], loadedFromIndex: 0, hasMore: false }

    const naiveStart = Math.max(0, targetEnd - count)
    const messages = await this.loadMessageRange(manifest, timeline, naiveStart, targetEnd)
    let alignedOffset = 0
    for (let i = 0; i < messages.length; i += 1) {
      if (messages[i] && isConversationTurnInputMessage(messages[i])) {
        alignedOffset = i
        break
      }
    }

    const loadedFromIndex = naiveStart + alignedOffset
    return {
      messages: messages.slice(alignedOffset),
      loadedFromIndex,
      hasMore: loadedFromIndex > 0,
    }
  }

  /** 按需加载单个子 Agent 执行线程详情；复盘首屏只恢复摘要，点击卡片后调用。 */
  public async loadWorkerThreadDetail(
    sessionId: string,
    threadId: string
  ): Promise<Nullable<Record<string, unknown>>> {
    const normalizedThreadId = threadId.trim()
    if (isBlank(normalizedThreadId)) return null

    const dir = storagePathService.getSessionArchiveDir(sessionId)
    const detail = await this.loadWorkerThreadDetailFromPath(
      this.getWorkerThreadDetailPath(dir, normalizedThreadId)
    )
    if (detail) return detail

    const summary = (
      await this.loadWorkerThreadSummariesFromPath(this.getWorkerThreadsPathInDir(dir))
    ).find((thread) => readStringScalar(thread.threadId) === normalizedThreadId)
    if (summary) return summary

    return null
  }

  /** 加载活跃 timeline 的全部消息（索引构建、payload retrieve 用）。 */
  public async loadSessionMessages(sessionId: string): Promise<ChatPersistedMessageEnvelope[]> {
    const manifest = await this.loadManifest(sessionId)
    const timeline = manifest ? this.resolveTimelineRef(manifest) : null
    return manifest && timeline
      ? this.loadMessageRange(manifest, timeline, 0, timeline.messageCount)
      : []
  }

  /** 按活跃 timeline 全局 message index 读取单条消息，避免 payload retrieve 全量加载长会话。 */
  public async loadSessionMessage(
    sessionId: string,
    index: number
  ): Promise<Nullable<ChatPersistedMessageEnvelope>> {
    if (!Number.isSafeInteger(index) || index < 0) return null

    const manifest = await this.loadManifest(sessionId)
    const timeline = manifest ? this.resolveTimelineRef(manifest) : null
    if (!manifest || !timeline || index >= timeline.messageCount) return null

    const [message] = await this.loadMessageRange(manifest, timeline, index, index + 1)
    return toNullable(message)
  }

  /** 解析当前 save 输入；失败返回 null 并打日志。 */
  private parseSessionSaveInput(
    sessionId: string,
    input: ChatSessionStateSaveSnapshot
  ): Nullable<ParsedSessionSaveInput> {
    if (!input || input.version !== SessionStateSchemaVersion || !isObject(input.session))
      return null
    const session = this.withSessionId(input.session as Record<string, any>, sessionId)

    const timelines = isArray(input.timelines)
      ? input.timelines.flatMap((timeline) => this.normalizeTimelineSaveInput(timeline))
      : []

    return {
      session,
      timelines: this.filterLinearTimelineInputs(session, timelines),
      workerThreads: this.normalizeWorkerThreads(input.workerThreads),
    }
  }

  private filterLinearTimelineInputs(
    session: Record<string, any>,
    timelines: TimelineSaveInput[]
  ): TimelineSaveInput[] {
    // 每个 session 只有一条线性主线 timeline（branch:{activeBranchId}）。
    const allowedTimelineKeys = new Set<string>([
      branchTimelineKey(this.resolveActiveBranchId(session)),
    ])
    return timelines.filter((timeline) => allowedTimelineKeys.has(timeline.key))
  }

  /** 强制 session.id 与 IPC 传入的 sessionId 对齐。 */
  private withSessionId(session: Record<string, any>, sessionId: string): Record<string, any> {
    return {
      ...session,
      id: sessionId,
    }
  }

  /** 将 renderer 单条 timeline snapshot 转为内部 TimelineSaveInput（含 partial 标记）。 */
  private normalizeTimelineSaveInput(value: ChatSessionStateTimelineSnapshot): TimelineSaveInput[] {
    if (!value || !isString(value.key) || isBlank(value.key)) return []
    const paging = this.normalizeMessagePaging(value.messagePaging)
    return [
      {
        key: value.key,
        messages: this.normalizeMessages(value.messages),
        loadedStart: paging?.loadedFromIndex ?? 0,
        totalCount: toNullable(paging?.totalCount),
        partial: !!paging,
        truncateToTotalCount: this.normalizeTruncateTotalCount(value.truncateToTotalCount),
      },
    ]
  }

  /**
   * 异步构建 `save` 计划：`merge partial timeline` → 新 `manifest` + 全量 `messages Map`。
   * 若磁盘已有 `manifest`，会先 `load` 各 `timeline` 完整消息用于 `partial merge`。
   */
  private async buildNextSavePlan(args: {
    existing: Nullable<SessionManifest>
    session: Record<string, any>
    timelineInputs: TimelineSaveInput[]
    workerThreads: Array<Record<string, unknown>>
  }): Promise<SessionSavePlan> {
    const existingTimelines = args.existing
      ? await this.loadTimelineMessagesForPartialInputs(args.existing, args.timelineInputs)
      : new Map<string, ChatPersistedMessageEnvelope[]>()
    const timelines = this.buildNextTimelineMessages(
      args.timelineInputs,
      existingTimelines,
      args.existing
    )
    return {
      manifest: this.buildManifest(args.session, timelines),
      timelines,
      workerThreads: args.workerThreads,
      workerThreadSummaries: this.createWorkerThreadSummaries(args.workerThreads),
    }
  }

  /** {@link buildNextSavePlan} 的同步版本，供 beforeunload 路径使用。 */
  private buildNextSavePlanSync(args: {
    existing: Nullable<SessionManifest>
    session: Record<string, any>
    timelineInputs: TimelineSaveInput[]
    workerThreads: Array<Record<string, unknown>>
  }): SessionSavePlan {
    const existingTimelines = args.existing
      ? this.loadTimelineMessagesForPartialInputsSync(args.existing, args.timelineInputs)
      : new Map<string, ChatPersistedMessageEnvelope[]>()
    const timelines = this.buildNextTimelineMessages(
      args.timelineInputs,
      existingTimelines,
      args.existing
    )
    return {
      manifest: this.buildManifest(args.session, timelines),
      timelines,
      workerThreads: args.workerThreads,
      workerThreadSummaries: this.createWorkerThreadSummaries(args.workerThreads),
    }
  }

  /** 从 session 元数据 + 各 timeline 消息条数生成 manifest 根结构。 */
  private buildManifest(
    session: Record<string, any>,
    timelines: Map<string, ChatPersistedMessageEnvelope[]>
  ): SessionManifest {
    const metadata = this.stripMessagesFromSession(session)
    const sessionId = readStringScalar(session.id) ?? ''
    const activeTimelineKey = branchTimelineKey(this.resolveActiveBranchId(session))
    return {
      version: SessionStateSchemaVersion,
      savedAt: Date.now(),
      sessionId,
      activeTimelineKey,
      chunkSize: MessageChunkSize,
      timelines: Array.from(timelines.entries()).map(([key, messages]) => ({
        key,
        messageCount: messages.length,
        chunks: this.createChunkRefs(sessionId, key, messages),
      })),
      session: metadata,
    }
  }

  /** 按 MessageChunkSize 切分 timeline，为每段计算 chunk id 与内容 hash。 */
  private createChunkRefs(
    sessionId: string,
    timelineKey: string,
    messages: ChatPersistedMessageEnvelope[]
  ): MessageChunkRef[] {
    const refs: MessageChunkRef[] = []
    for (let start = 0; start < messages.length; start += MessageChunkSize) {
      const chunkMessages = messages.slice(start, start + MessageChunkSize)
      const end = start + chunkMessages.length
      refs.push({
        id: this.createChunkId(start),
        start,
        end,
        count: chunkMessages.length,
        hash: this.hashJson({ sessionId, timelineKey, start, messages: chunkMessages }),
      })
    }
    return refs
  }

  /** partial save：把 loaded 窗口按 loadedStart 索引 merge 进已有 timeline 数组。 */
  private mergeLoadedMessages(
    existing: ChatPersistedMessageEnvelope[],
    loaded: ChatPersistedMessageEnvelope[],
    loadedStart: number
  ): ChatPersistedMessageEnvelope[] {
    const next = [...existing]
    loaded.forEach((message, index) => {
      next[loadedStart + index] = message
    })
    return next.filter(isChatPersistedMessageEnvelope)
  }

  /**
   * 合并所有 timeline save 输入。
   * partial 模式保留磁盘已有消息并 patch 窗口；全量模式直接替换。
   */
  private buildNextTimelineMessages(
    inputs: TimelineSaveInput[],
    existing: Map<string, ChatPersistedMessageEnvelope[]>,
    manifest: Nullable<SessionManifest>
  ): Map<string, ChatPersistedMessageEnvelope[]> {
    const timelines = new Map<string, ChatPersistedMessageEnvelope[]>()
    for (const input of inputs) {
      const existingMessages = existing.get(input.key)
      const existingCount =
        manifest?.timelines.find((timeline) => timeline.key === input.key)?.messageCount ?? 0
      const hasPartialGap =
        input.partial && isPresent(existingMessages) && input.loadedStart > existingMessages.length
      if (hasPartialGap) {
        Log.tag('ChatStateStore').warn('ignored partial session snapshot with message index gap', {
          timelineKey: input.key,
          loadedStart: input.loadedStart,
          existingCount: existingMessages.length,
          totalCount: input.totalCount,
        })
        timelines.set(input.key, existingMessages)
        continue
      }

      const canMergePartial = input.partial && existingMessages
      const loadedStart = canMergePartial ? input.loadedStart : 0
      const merged = canMergePartial
        ? this.mergeLoadedMessages(existingMessages, input.messages, loadedStart)
        : input.messages
      // 分页合并平时只增不减：renderer 手上只有尾窗，一份陈旧快照的小 totalCount 不该有权
      // 删掉磁盘上的消息。只有会话回退会显式声明 truncateToTotalCount——那是用户按下的
      // 「这之后的都不要了」，此时它就是权威总长，压过既有数量。
      const totalCount = canMergePartial
        ? (input.truncateToTotalCount ??
          Math.max(input.totalCount ?? 0, existingCount, loadedStart + input.messages.length))
        : input.messages.length

      timelines.set(input.key, merged.slice(0, totalCount))
    }
    return timelines
  }

  /**
   * 防误删：磁盘已有消息但本次 save 所有 timeline 均为空时拒绝写入。
   * 常见于 renderer 尚未 hydrate 就触发 save 的竞态。
   */
  private shouldIgnoreDestructiveEmptySave(
    inputs: TimelineSaveInput[],
    existing: Nullable<SessionManifest>
  ): boolean {
    const existingMessageCount =
      existing?.timelines.reduce((total, timeline) => total + timeline.messageCount, 0) ?? 0
    if (existingMessageCount <= 0) return false

    // 声明了权威总长 = 用户明确要求截断（回退到第一条消息就会得到一个空窗口）。这不是竞态，
    // 不能按「renderer 还没 hydrate」丢弃，否则回退到开头永远存不下去、重启原样复活。
    if (inputs.some((input) => isPresent(input.truncateToTotalCount))) return false

    return !inputs.some((input) => !isEmpty(input.messages))
  }

  /**
   * 写入 manifest 前 strip 内联 messages/messagePaging/executionGraph，
   * 这些字段只存在于 chunk 文件与 rehydrate 后的 renderer 视图。
   */
  private stripMessagesFromSession(session: Record<string, any>): Record<string, any> {
    const {
      messages: _messages,
      messagePaging: _messagePaging,
      executionGraph: _executionGraph,
      workerThreads: _workerThreads,
      ...metadata
    } = session
    return {
      ...metadata,
      branches: [],
      headSnapshot: null,
      messages: [],
      messagePaging: null,
      executionGraph: null,
    }
  }

  /** 归一化回退声明的权威总长；非法（缺席 / 非数字 / 负数）一律视为未声明。 */
  private normalizeTruncateTotalCount(value: unknown): Nullable<number> {
    const total = numberOrNull(value)
    return isPresent(total) && total >= 0 ? Math.floor(total) : null
  }

  /** 校验并归一化 virtual scroll 的 messagePaging；非法则视为全量 timeline。 */
  private normalizeMessagePaging(
    value: unknown
  ): Nullable<{ loadedFromIndex: number; totalCount: number }> {
    const paging = asRecord(value)
    const loadedFromIndex = numberOrNull(paging?.loadedFromIndex)
    const totalCount = numberOrNull(paging?.totalCount)
    if (!isPresent(loadedFromIndex) || !isPresent(totalCount)) return null
    const normalizedLoadedFromIndex = Math.max(0, Math.floor(loadedFromIndex))
    const normalizedTotalCount = Math.max(0, Math.floor(totalCount))
    return normalizedLoadedFromIndex > 0 && normalizedTotalCount >= normalizedLoadedFromIndex
      ? {
          loadedFromIndex: normalizedLoadedFromIndex,
          totalCount: normalizedTotalCount,
        }
      : null
  }

  /** 校验消息稳定外框；块及产品扩展字段保持不透明且不做裁剪。 */
  private normalizeMessages(value: unknown): ChatPersistedMessageEnvelope[] {
    return isArray(value) ? value.filter(isChatPersistedMessageEnvelope) : []
  }

  /** 过滤掉无 threadId 的子 Agent 线程，并保留原始详情形状。 */
  private normalizeWorkerThreads(value: unknown): Array<Record<string, unknown>> {
    if (!isArray(value)) return []

    return value.flatMap((item) => {
      const record = asRecord(item)
      const threadId = readStringScalar(record?.threadId)
      if (!record || !threadId) return []

      return [{ ...record, threadId }]
    })
  }

  /** 摘要文件只保存卡片需要的信息，完整 messages 留到详情文件按需读取。 */
  private createWorkerThreadSummaries(
    workerThreads: Array<Record<string, unknown>>
  ): Array<Record<string, unknown>> {
    return workerThreads.map((thread) => {
      const { messages: _messages, ...summary } = thread
      return {
        ...summary,
        messages: [],
      }
    })
  }

  private async loadWorkerThreadSummariesFromPath(
    path: string
  ): Promise<Array<Record<string, unknown>>> {
    const raw = await readFile(path, 'utf-8').catch(() => null)
    if (!raw) return []

    try {
      const parsed = asRecord(JSON.parse(raw))
      if (!parsed || parsed.version !== 1) return []
      return this.normalizeWorkerThreads(parsed.workerThreads)
    } catch (error) {
      Log.tag('ChatStateStore').warn('failed to parse worker thread summaries', { path, error })
      return []
    }
  }

  private loadWorkerThreadSummariesFromPathSync(path: string): Array<Record<string, unknown>> {
    if (!existsSync(path)) return []

    try {
      const parsed = asRecord(JSON.parse(readFileSync(path, 'utf-8')))
      if (!parsed || parsed.version !== 1) return []
      return this.normalizeWorkerThreads(parsed.workerThreads)
    } catch (error) {
      Log.tag('ChatStateStore').warn('failed to parse worker thread summaries', { path, error })
      return []
    }
  }

  private async loadWorkerThreadDetailFromPath(
    path: string
  ): Promise<Nullable<Record<string, unknown>>> {
    const raw = await readFile(path, 'utf-8').catch(() => null)
    if (!raw) return null
    return this.normalizeWorkerThreadDetailFile(raw, path)
  }

  private loadWorkerThreadDetailFromPathSync(path: string): Nullable<Record<string, unknown>> {
    if (!existsSync(path)) return null
    return this.normalizeWorkerThreadDetailFile(readFileSync(path, 'utf-8'), path)
  }

  private normalizeWorkerThreadDetailFile(
    raw: string,
    path: string
  ): Nullable<Record<string, unknown>> {
    try {
      const parsed = asRecord(JSON.parse(raw))
      if (!parsed || parsed.version !== 1) return null
      return toNullable(this.normalizeWorkerThreads([parsed.workerThread])[0])
    } catch (error) {
      Log.tag('ChatStateStore').warn('failed to parse worker thread detail', { path, error })
      return null
    }
  }

  private async loadWorkerThreadDetailsFromDir(
    sessionDir: string
  ): Promise<Array<Record<string, unknown>>> {
    const summaries = await this.loadWorkerThreadSummariesFromPath(
      this.getWorkerThreadsPathInDir(sessionDir)
    )
    const detailDir = this.getWorkerThreadDetailsDir(sessionDir)
    const names = await readdir(detailDir).catch(() => [])
    const details = await Promise.all(
      names
        .filter((name) => name.endsWith('.json'))
        .sort()
        .map((name) => this.loadWorkerThreadDetailFromPath(join(detailDir, name)))
    )
    return this.mergeWorkerThreadSummariesWithDetails(
      summaries,
      details.filter((thread): thread is Record<string, unknown> => !!thread)
    )
  }

  private loadWorkerThreadDetailsFromDirSync(sessionDir: string): Array<Record<string, unknown>> {
    const summaries = this.loadWorkerThreadSummariesFromPathSync(
      this.getWorkerThreadsPathInDir(sessionDir)
    )
    const detailDir = this.getWorkerThreadDetailsDir(sessionDir)
    if (!existsSync(detailDir)) return summaries

    const details = readdirSync(detailDir)
      .filter((name) => name.endsWith('.json'))
      .sort()
      .map((name) => this.loadWorkerThreadDetailFromPathSync(join(detailDir, name)))
      .filter((thread): thread is Record<string, unknown> => !!thread)

    return this.mergeWorkerThreadSummariesWithDetails(summaries, details)
  }

  private mergeWorkerThreadSummariesWithDetails(
    summaries: Array<Record<string, unknown>>,
    details: Array<Record<string, unknown>>
  ): Array<Record<string, unknown>> {
    const detailsById = new Map(
      details.flatMap((detail) => {
        const threadId = readStringScalar(detail.threadId)
        return threadId ? [[threadId, detail] as const] : []
      })
    )
    if (isEmpty(summaries)) return details

    const ordered = summaries.map((summary) => {
      const threadId = readStringScalar(summary.threadId)
      return (threadId ? detailsById.get(threadId) : null) ?? summary
    })
    const summaryIds = new Set(
      summaries.flatMap((summary) => {
        const threadId = readStringScalar(summary.threadId)
        return threadId ? [threadId] : []
      })
    )
    const extras = details.filter((detail) => {
      const threadId = readStringScalar(detail.threadId)
      return !!threadId && !summaryIds.has(threadId)
    })

    return [...ordered, ...extras]
  }

  private async writeWorkerThreadsFile(
    path: string,
    sessionId: string,
    workerThreads: Array<Record<string, unknown>>,
    batch: SnapshotWriteBatch
  ): Promise<void> {
    await batch.stageJson(
      path,
      {
        version: 1,
        sessionId,
        workerThreads,
      } satisfies StoredWorkerThreadsFile,
      { trailingNewline: true }
    )
  }

  private writeWorkerThreadsFileSync(
    path: string,
    sessionId: string,
    workerThreads: Array<Record<string, unknown>>
  ): void {
    writeJsonFileAtomicallySync(
      path,
      {
        version: 1,
        sessionId,
        workerThreads,
      } satisfies StoredWorkerThreadsFile,
      { trailingNewline: true }
    )
  }

  private async writeWorkerThreadDetailFiles(
    sessionDir: string,
    sessionId: string,
    workerThreads: Array<Record<string, unknown>>,
    batch: SnapshotWriteBatch
  ): Promise<void> {
    const detailDir = this.getWorkerThreadDetailsDir(sessionDir)
    if (isEmpty(workerThreads)) {
      batch.remove(detailDir, true)
      return
    }

    const referenced = new Set<string>()
    await batch.prepareAll(
      workerThreads.map(async (thread) => {
        const threadId = readStringScalar(thread.threadId)
        if (!threadId) return

        referenced.add(this.workerThreadDetailFileName(threadId))
        await batch.stageJson(
          this.getWorkerThreadDetailPath(sessionDir, threadId),
          {
            version: 1,
            sessionId,
            threadId,
            workerThread: thread,
          } satisfies StoredWorkerThreadDetailFile,
          { trailingNewline: true }
        )
      })
    )
    await this.deleteUnreferencedWorkerThreadDetailFiles(detailDir, referenced, batch)
  }

  private writeWorkerThreadDetailFilesSync(
    sessionDir: string,
    sessionId: string,
    workerThreads: Array<Record<string, unknown>>
  ): void {
    const detailDir = this.getWorkerThreadDetailsDir(sessionDir)
    if (isEmpty(workerThreads)) {
      rmSync(detailDir, { recursive: true, force: true })
      return
    }

    const referenced = new Set<string>()
    for (const thread of workerThreads) {
      const threadId = readStringScalar(thread.threadId)
      if (!threadId) continue

      referenced.add(this.workerThreadDetailFileName(threadId))
      writeJsonFileAtomicallySync(
        this.getWorkerThreadDetailPath(sessionDir, threadId),
        {
          version: 1,
          sessionId,
          threadId,
          workerThread: thread,
        } satisfies StoredWorkerThreadDetailFile,
        { trailingNewline: true }
      )
    }
    this.deleteUnreferencedWorkerThreadDetailFilesSync(detailDir, referenced)
  }

  private async deleteUnreferencedWorkerThreadDetailFiles(
    detailDir: string,
    referenced: Set<string>,
    batch: SnapshotWriteBatch
  ): Promise<void> {
    const names = await readdir(detailDir).catch(() => [])
    await Promise.all(
      names
        .filter((name) => name.endsWith('.json') && !referenced.has(name))
        .map((name) => batch.remove(join(detailDir, name)))
    )
  }

  private deleteUnreferencedWorkerThreadDetailFilesSync(
    detailDir: string,
    referenced: Set<string>
  ): void {
    if (!existsSync(detailDir)) return
    for (const name of readdirSync(detailDir)) {
      if (name.endsWith('.json') && !referenced.has(name)) {
        rmSync(join(detailDir, name), { force: true })
      }
    }
  }

  /** 增量写 chunk：内容 hash 与旧 manifest 相同则 skip；写完清理 orphan chunk 文件。 */
  private async writeChangedChunks(
    dir: string,
    plan: SessionSavePlan,
    existing: Nullable<SessionManifest>,
    batch: SnapshotWriteBatch
  ): Promise<void> {
    for (const timeline of plan.manifest.timelines) {
      const messagesForTimeline = plan.timelines.get(timeline.key) ?? []
      for (const ref of timeline.chunks) {
        if (this.findExistingChunkRef(existing, timeline.key, ref)?.hash === ref.hash) {
          continue
        }
        const chunkPath = this.getChunkPath(dir, timeline.key, ref.id)
        const messages = messagesForTimeline.slice(ref.start, ref.end)
        await batch.stageJson(chunkPath, {
          version: MessageChunkSchemaVersion,
          sessionId: plan.manifest.sessionId,
          timelineKey: timeline.key,
          chunkId: ref.id,
          start: ref.start,
          end: ref.end,
          messages,
        } satisfies StoredMessageChunk)
      }
      await this.deleteUnreferencedChunks(dir, timeline, batch)
    }
  }

  /** {@link writeChangedChunks} 同步版。 */
  private writeChangedChunksSync(
    dir: string,
    plan: SessionSavePlan,
    existing: Nullable<SessionManifest>
  ): void {
    for (const timeline of plan.manifest.timelines) {
      const messagesForTimeline = plan.timelines.get(timeline.key) ?? []
      for (const ref of timeline.chunks) {
        if (this.findExistingChunkRef(existing, timeline.key, ref)?.hash === ref.hash) {
          continue
        }
        const chunkPath = this.getChunkPath(dir, timeline.key, ref.id)
        const messages = messagesForTimeline.slice(ref.start, ref.end)
        writeJsonFileAtomicallySync(chunkPath, {
          version: MessageChunkSchemaVersion,
          sessionId: plan.manifest.sessionId,
          timelineKey: timeline.key,
          chunkId: ref.id,
          start: ref.start,
          end: ref.end,
          messages,
        } satisfies StoredMessageChunk)
      }
      this.deleteUnreferencedChunksSync(dir, timeline)
    }
  }

  private findExistingChunkRef(
    manifest: Nullable<SessionManifest>,
    timelineKey: string,
    ref: MessageChunkRef
  ): Nullable<MessageChunkRef> {
    const timeline = manifest?.timelines.find((entry) => entry.key === timelineKey)
    return toNullable(
      timeline?.chunks.find(
        (chunk) =>
          chunk.id === ref.id &&
          chunk.start === ref.start &&
          chunk.end === ref.end &&
          chunk.count === ref.count
      )
    )
  }

  /**
   * 为 renderer 加载 timeline 尾部窗口：≤80 条全量，否则尾部 60 条 + messagePaging。
   * loadAllSessions / rehydrate 共用此策略。
   */
  private async loadLatestTimelineWindow(
    manifest: SessionManifest,
    timeline: Nullable<MessageTimelineRef>
  ): Promise<TimelineWindow> {
    if (!timeline || timeline.messageCount <= 0) return { messages: [], messagePaging: null }
    const start = timeline.messageCount <= 80 ? 0 : Math.max(0, timeline.messageCount - 60)
    const messages = await this.loadMessageRange(manifest, timeline, start, timeline.messageCount)
    return {
      messages,
      messagePaging:
        start > 0 ? { loadedFromIndex: start, totalCount: timeline.messageCount } : null,
    }
  }

  /** 按全局 message index 区间 [start, end) 跨 chunk 拼接消息。 */
  private async loadMessageRange(
    manifest: SessionManifest,
    timeline: MessageTimelineRef,
    start: number,
    end: number
  ): Promise<ChatPersistedMessageEnvelope[]> {
    const refs = timeline.chunks.filter((chunk) => chunk.end > start && chunk.start < end)
    const chunks = await Promise.all(
      refs.map((ref) => this.loadChunk(manifest.sessionId, timeline.key, ref))
    )
    return chunks
      .flatMap((chunk) =>
        chunk.messages.map((message, offset) => ({
          index: chunk.start + offset,
          message,
        }))
      )
      .filter((entry) => entry.index >= start && entry.index < end)
      .sort((left, right) => left.index - right.index)
      .map((entry) => entry.message)
  }

  /** 只加载本次 partial save 需要合并的 timeline 完整消息。 */
  private async loadTimelineMessagesForPartialInputs(
    manifest: SessionManifest,
    inputs: TimelineSaveInput[]
  ): Promise<Map<string, ChatPersistedMessageEnvelope[]>> {
    const partialKeys = new Set(inputs.filter((input) => input.partial).map((input) => input.key))
    if (partialKeys.size === 0) return new Map()

    const entries = await Promise.all(
      manifest.timelines
        .filter((timeline) => partialKeys.has(timeline.key))
        .map(
          async (timeline) =>
            [
              timeline.key,
              await this.loadMessageRange(manifest, timeline, 0, timeline.messageCount),
            ] as const
        )
    )
    return new Map(entries)
  }

  /** {@link loadTimelineMessagesForPartialInputs} 同步版。 */
  private loadTimelineMessagesForPartialInputsSync(
    manifest: SessionManifest,
    inputs: TimelineSaveInput[]
  ): Map<string, ChatPersistedMessageEnvelope[]> {
    const partialKeys = new Set(inputs.filter((input) => input.partial).map((input) => input.key))
    if (partialKeys.size === 0) return new Map()

    return new Map(
      manifest.timelines
        .filter((timeline) => partialKeys.has(timeline.key))
        .map((timeline) => [
          timeline.key,
          timeline.chunks
            .flatMap((ref) =>
              this.loadChunkSync(manifest.sessionId, timeline.key, ref).messages.map(
                (message, offset) => ({
                  index: ref.start + offset,
                  message,
                })
              )
            )
            .sort((left, right) => left.index - right.index)
            .map((entry) => entry.message),
        ])
    )
  }

  /**
   * 将 manifest 还原为 renderer 可用的扁平 StoredChatSession 形状（含活跃 timeline 窗口）。
   * 一 session = 一工作区，单条线性主线 + 一组 worker threads。
   * 首屏与全量恢复路径一致（窗口只截到活跃 timeline 的最近一屏）。
   */
  private async rehydrateSessionForRenderer(
    manifest: SessionManifest,
    sessionDir = storagePathService.getSessionArchiveDir(manifest.sessionId)
  ): Promise<Record<string, any>> {
    const activeWindow = await this.loadLatestTimelineWindow(
      manifest,
      this.resolveTimelineRef(manifest)
    )
    const workerThreads = await this.loadWorkerThreadSummariesForManifest(sessionDir)
    return {
      ...manifest.session,
      id: manifest.sessionId,
      branches: [],
      headSnapshot: null,
      messages: activeWindow.messages,
      messagePaging: activeWindow.messagePaging,
      workerThreads,
    }
  }

  private async loadWorkerThreadSummariesForManifest(
    sessionDir: string
  ): Promise<Array<Record<string, unknown>>> {
    const summaries = await this.loadWorkerThreadSummariesFromPath(
      this.getWorkerThreadsPathInDir(sessionDir)
    )
    return summaries
  }

  /** 按 sessionId 异步读取 manifest.json。 */
  private async loadManifest(sessionId: string): Promise<Nullable<SessionManifest>> {
    return this.loadManifestFromPath(this.getManifestPath(sessionId))
  }

  /** 从隐藏系统工作区目录读取 manifest（loadAllSessions 扫描用）。 */
  private async loadManifestFromDir(sessionDir: string): Promise<Nullable<SessionManifest>> {
    return this.loadManifestFromPath(join(sessionDir, ChatSessionStateFileName))
  }

  /** 读文件并 normalize；文件不存在或解析失败返回 null。 */
  private async loadManifestFromPath(path: string): Promise<Nullable<SessionManifest>> {
    const raw = await readFile(path, 'utf-8').catch(() => null)
    return raw ? this.normalizeManifest(raw) : null
  }

  /** {@link loadManifest} 同步版。 */
  private loadManifestSync(sessionId: string): Nullable<SessionManifest> {
    const path = this.getManifestPath(sessionId)
    return this.loadManifestFromPathSync(path)
  }

  private loadManifestFromPathSync(path: string): Nullable<SessionManifest> {
    if (!existsSync(path)) return null
    return this.normalizeManifest(readFileSync(path, 'utf-8'))
  }

  private listSessionStateDirectoryNames(): string[] {
    const sessionsBaseDir = this.getSessionsBaseDir()
    if (!existsSync(sessionsBaseDir)) return []

    try {
      return readdirSync(sessionsBaseDir, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isDirectory() &&
            existsSync(
              join(
                this.getArchiveDirForMemberDirName(sessionsBaseDir, entry.name),
                ChatSessionStateFileName
              )
            )
        )
        .map((entry) => entry.name)
    } catch (error) {
      Log.tag('ChatStateStore').error('failed to read sessions base dir', { error })
      return []
    }
  }

  /** 成员容器目录名 → 其 archive/ 存档区路径（枚举扫描用）。 */
  private getArchiveDirForMemberDirName(sessionsBaseDir: string, dirName: string): string {
    return join(sessionsBaseDir, dirName, StoragePaths.CHAT_SESSION_ARCHIVE_DIR)
  }

  /** 校验 manifest schema version 与必填字段，归一化 timelines 数组。 */
  private normalizeManifest(raw: string): Nullable<SessionManifest> {
    try {
      const parsed = JSON.parse(raw) as Partial<SessionManifest>
      // 只接受当前基线 manifest。
      if (
        parsed.version !== SessionStateSchemaVersion ||
        !isString(parsed.sessionId) ||
        !isString(parsed.activeTimelineKey) ||
        !isArray(parsed.timelines) ||
        !parsed.session ||
        !isObject(parsed.session)
      )
        return null

      return {
        version: SessionStateSchemaVersion,
        savedAt: isNumber(parsed.savedAt) ? parsed.savedAt : 0,
        sessionId: parsed.sessionId,
        activeTimelineKey: parsed.activeTimelineKey,
        chunkSize: MessageChunkSize,
        timelines: parsed.timelines.flatMap((timeline) => this.normalizeTimelineRef(timeline)),
        session: parsed.session as Record<string, any>,
      }
    } catch (error) {
      Log.tag('ChatStateStore').warn('failed to parse session manifest', { error })
      return null
    }
  }

  /** 单条 timeline ref 字段校验。 */
  private normalizeTimelineRef(value: unknown): MessageTimelineRef[] {
    const record = asRecord(value)
    if (
      !record ||
      !isString(record.key) ||
      !isNumber(record.messageCount) ||
      !isArray(record.chunks)
    )
      return []
    return [
      {
        key: record.key,
        messageCount: Math.max(0, Math.floor(record.messageCount)),
        chunks: record.chunks.flatMap((chunk) => this.normalizeChunkRef(chunk)),
      },
    ]
  }

  /** 单条 chunk ref 字段校验。 */
  private normalizeChunkRef(value: unknown): MessageChunkRef[] {
    const record = asRecord(value)
    if (
      !record ||
      !isString(record.id) ||
      !isNumber(record.start) ||
      !isNumber(record.end) ||
      !isNumber(record.count) ||
      !isString(record.hash)
    )
      return []
    return [
      {
        id: record.id,
        start: record.start,
        end: record.end,
        count: record.count,
        hash: record.hash,
      },
    ]
  }

  /** 异步读取单个 chunk 文件。 */
  private async loadChunk(
    sessionId: string,
    timelineKey: string,
    ref: MessageChunkRef
  ): Promise<StoredMessageChunk> {
    const chunkPath = this.getChunkPath(
      storagePathService.getSessionArchiveDir(sessionId),
      timelineKey,
      ref.id
    )
    const parsed = await this.readChunkFile(chunkPath).catch((error) => {
      Log.tag('ChatStateStore').warn('failed to read message chunk', {
        path: chunkPath,
        error,
      })
      return null
    })
    return {
      version: MessageChunkSchemaVersion,
      sessionId,
      timelineKey,
      chunkId: ref.id,
      start: ref.start,
      end: ref.end,
      messages: parsed?.messages ?? [],
    }
  }

  /** 同步读取单个 chunk；缺失时返回空 messages 占位。 */
  private loadChunkSync(
    sessionId: string,
    timelineKey: string,
    ref: MessageChunkRef
  ): StoredMessageChunk {
    const chunkPath = this.getChunkPath(
      storagePathService.getSessionArchiveDir(sessionId),
      timelineKey,
      ref.id
    )
    const parsed = this.readChunkFileSync(chunkPath)
    return {
      version: MessageChunkSchemaVersion,
      sessionId,
      timelineKey,
      chunkId: ref.id,
      start: ref.start,
      end: ref.end,
      messages: parsed?.messages ?? [],
    }
  }

  /** 解析 chunk JSON 并 normalize messages。 */
  private async readChunkFile(path: string): Promise<StoredMessageChunk> {
    const raw = await readFile(path, 'utf-8')
    const parsed = JSON.parse(raw) as StoredMessageChunk
    return {
      version: MessageChunkSchemaVersion,
      sessionId: parsed.sessionId,
      timelineKey: isString(parsed.timelineKey) ? parsed.timelineKey : '',
      chunkId: parsed.chunkId,
      start: parsed.start,
      end: parsed.end,
      messages: this.normalizeMessages(parsed.messages),
    }
  }

  /** {@link readChunkFile} 同步版；失败返回 null。 */
  private readChunkFileSync(path: string): Nullable<StoredMessageChunk> {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf-8')) as StoredMessageChunk
      return {
        version: MessageChunkSchemaVersion,
        sessionId: parsed.sessionId,
        timelineKey: isString(parsed.timelineKey) ? parsed.timelineKey : '',
        chunkId: parsed.chunkId,
        start: parsed.start,
        end: parsed.end,
        messages: this.normalizeMessages(parsed.messages),
      }
    } catch (error) {
      Log.tag('ChatStateStore').warn('failed to parse message chunk', { path, error })
      return null
    }
  }

  /** 删除 timeline 目录下 manifest 未引用的 orphan chunk 文件。 */
  private async deleteUnreferencedChunks(
    sessionDir: string,
    timeline: MessageTimelineRef,
    batch: SnapshotWriteBatch
  ): Promise<void> {
    const chunkDir = this.getTimelineChunkDir(sessionDir, timeline.key)
    const referenced = new Set(timeline.chunks.map((ref) => `${ref.id}.json`))
    const names = await readdir(chunkDir).catch(() => [])
    await Promise.all(
      names
        .filter((name) => name.endsWith('.json') && !referenced.has(name))
        .map((name) => batch.remove(join(chunkDir, name)))
    )
  }

  /** {@link deleteUnreferencedChunks} 同步版。 */
  private deleteUnreferencedChunksSync(sessionDir: string, timeline: MessageTimelineRef): void {
    const chunkDir = this.getTimelineChunkDir(sessionDir, timeline.key)
    const referenced = new Set(timeline.chunks.map((ref) => `${ref.id}.json`))
    if (!existsSync(chunkDir)) return

    for (const name of readdirSync(chunkDir)) {
      if (name.endsWith('.json') && !referenced.has(name)) {
        rmSync(join(chunkDir, name), { force: true })
      }
    }
  }

  /** 删除 messages/ 下 manifest 未引用的 orphan timeline 子目录。 */
  private async deleteUnreferencedTimelines(
    sessionDir: string,
    timelines: MessageTimelineRef[],
    batch: SnapshotWriteBatch
  ): Promise<void> {
    const root = this.getMessageChunkDir(sessionDir)
    const referenced = new Set(
      timelines.map((timeline) => this.timelineDirectoryName(timeline.key))
    )
    const names = await readdir(root, { withFileTypes: true }).catch(() => [])
    await Promise.all(
      names
        .filter((entry) => entry.isDirectory() && !referenced.has(entry.name))
        .map((entry) => batch.remove(join(root, entry.name), true))
    )
  }

  /** {@link deleteUnreferencedTimelines} 同步版。 */
  private deleteUnreferencedTimelinesSync(
    sessionDir: string,
    timelines: MessageTimelineRef[]
  ): void {
    const root = this.getMessageChunkDir(sessionDir)
    if (!existsSync(root)) return
    const referenced = new Set(
      timelines.map((timeline) => this.timelineDirectoryName(timeline.key))
    )
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() && !referenced.has(entry.name)) {
        rmSync(join(root, entry.name), { recursive: true, force: true })
      }
    }
  }

  /** save 短路：manifest 内容 fingerprint 未变则跳过写盘。 */
  private manifestContentFingerprint(manifest: Nullable<SessionManifest>): string {
    if (!manifest) return ''
    return this.hashJson({
      sessionId: manifest.sessionId,
      activeTimelineKey: manifest.activeTimelineKey,
      timelines: manifest.timelines,
      session: manifest.session,
    })
  }

  /** 稳定 JSON stringify + SHA256，用于 chunk/manifest/timeline key 指纹。 */
  private hashJson(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex')
  }

  /** chunk 文件名 stem：start index 左补零至 8 位。 */
  private createChunkId(start: number): string {
    return String(start).padStart(8, '0')
  }

  /** 从 session.activeBranchId 推断线性主线 id，缺席回落 {@link DEFAULT_ACTIVE_BRANCH_ID}（timeline key 单源，P3-11）。 */
  private resolveActiveBranchId(session: Record<string, any>): string {
    const activeBranchId = readStringScalar(session.activeBranchId)
    if (activeBranchId) return activeBranchId
    return DEFAULT_ACTIVE_BRANCH_ID
  }

  /**
   * 解析线性主线或指定历史主线 id 的 timeline ref。
   * 每个 session 只有一条线性主线，按 branch:{branchId} 寻址。
   */
  private resolveTimelineRef(
    manifest: SessionManifest,
    branchId?: LooseOptional<string>
  ): Nullable<MessageTimelineRef> {
    const normalizedBranchId = branchId?.trim()
    if (normalizedBranchId)
      return this.resolveTimelineRefByKey(manifest, branchTimelineKey(normalizedBranchId))
    return toNullable(
      this.resolveTimelineRefByKey(manifest, manifest.activeTimelineKey) ?? manifest.timelines[0]
    )
  }

  /** 按 timeline key 查找 manifest.timelines 条目。 */
  private resolveTimelineRefByKey(
    manifest: SessionManifest,
    key: string
  ): Nullable<MessageTimelineRef> {
    return toNullable(manifest.timelines.find((timeline) => timeline.key === key))
  }

  /** timeline key 哈希后作为 messages/ 下子目录名，避免非法字符。 */
  private timelineDirectoryName(timelineKey: string): string {
    return this.hashJson(timelineKey)
  }

  /** manifest.json 绝对路径（成员 archive/ 存档区内）。 */
  private getManifestPath(sessionId: string): string {
    return this.getManifestPathInDir(storagePathService.getSessionArchivePath(sessionId))
  }

  private getManifestPathInDir(sessionDir: string): string {
    return join(sessionDir, ChatSessionStateFileName)
  }

  private getWorkerThreadsPathInDir(sessionDir: string): string {
    return join(sessionDir, ChatWorkerThreadsFileName)
  }

  private getWorkerThreadDetailsDir(sessionDir: string): string {
    return join(sessionDir, WorkerThreadDetailDirectoryName)
  }

  private workerThreadDetailFileName(threadId: string): string {
    return `${this.hashJson(threadId)}.json`
  }

  private getWorkerThreadDetailPath(sessionDir: string, threadId: string): string {
    return join(
      this.getWorkerThreadDetailsDir(sessionDir),
      this.workerThreadDetailFileName(threadId)
    )
  }

  /** 隐藏系统工作区下 messages/ chunk 根目录。 */
  private getMessageChunkDir(sessionDir: string): string {
    return join(sessionDir, MessageChunkDirectoryName)
  }

  /** 单个 timeline 的 chunk 子目录（timeline key 哈希名）。 */
  private getTimelineChunkDir(sessionDir: string, timelineKey: string): string {
    return join(this.getMessageChunkDir(sessionDir), this.timelineDirectoryName(timelineKey))
  }

  /** 单个 chunk 文件路径：timelineDir + chunkId.json。 */
  private getChunkPath(sessionDir: string, timelineKey: string, chunkId: string): string {
    return join(this.getTimelineChunkDir(sessionDir, timelineKey), `${chunkId}.json`)
  }

  /** 所有成员会话容器的父目录（loadAllSessions 扫描用）。 */
  private getSessionsBaseDir(): string {
    return storagePathService.getChatSessionsPath()
  }
}

export { ChatSessionStateFileName, ChatStateStore }
