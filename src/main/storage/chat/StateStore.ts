import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { StoragePaths } from '@velaros/core/constants/storage'
import type {
  ChatContextEvidenceRecord,
  ChatLoadOlderMessagesResponse,
  ChatMessage,
  ChatSessionContextView,
  ChatSessionStateDiskEntry,
  ChatSessionStateSaveSnapshot,
  ChatSessionStateTimelineSnapshot,
  ChatStartupSessionStateResponse,
} from '@velaros/core/types'
import {
  writeJsonFileAtomically,
  writeJsonFileAtomicallySync,
} from '@velaros/core/utils/FilePersistence'
import { asRecord, readStringScalar } from '@velaros/core/utils/unknownJsonRecord'

import { storagePathService } from '../core/PathService'

/** v4 会话状态 manifest 文件名（位于隐藏系统工作区根目录）。 */
const ChatSessionStateFileName = 'manifest-v4.json'
/** 子 Agent 执行线程独立文件名（位于隐藏系统工作区根目录）。 */
const ChatWorkerThreadsFileName = 'worker-threads-v1.json'
/** 子 Agent 执行线程详情目录名（每个线程一个文件，按需加载）。 */
const WorkerThreadDetailDirectoryName = 'worker-thread-details'
/** 记录 renderer 最后 active session 的轻量元数据文件。 */
const ChatActiveSessionStateFileName = 'active-session-v1.json'
/** manifest  schema 版本；与 renderer 保存的 ChatSessionStateSaveSnapshot.version 对齐。 */
const SessionStateSchemaVersion = 4
const ActiveSessionStateSchemaVersion = 1
/** 单 chunk 最多消息条数；影响随机读放大与 manifest.chunks 数量。 */
const MessageChunkSize = 64
/** message chunk 文件目录名（相对隐藏系统工作区）。 */
const MessageChunkDirectoryName = 'messages'
/** 单个 message chunk 文件 schema 版本。 */
const MessageChunkSchemaVersion = 1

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
 * 一条消息时间线（分支或 head snapshot）在 manifest 中的引用。
 * key 形如 `branch:{branchId}` 或 `branch:{id}:head`。
 */
interface MessageTimelineRef {
  key: string
  messageCount: number
  chunks: MessageChunkRef[]
}

/**
 * 磁盘 manifest 根结构（manifest-v4.json）。
 * session 字段不含 messages 数组——消息只在 chunks 里。
 */
interface SessionManifestV3 {
  version: typeof SessionStateSchemaVersion
  savedAt: number
  sessionId: string
  /** 当前活跃分支对应的 timeline key。 */
  activeTimelineKey: string
  chunkSize: typeof MessageChunkSize
  timelines: MessageTimelineRef[]
  /** StoredChatSession 元数据（title、contextView、branches 等），messages 已 strip。 */
  session: Record<string, any>
}

interface ActiveSessionStateV1 {
  version: typeof ActiveSessionStateSchemaVersion
  activeSessionId: string
  updatedAt: number
}

interface ChatSessionStateSaveOptions {
  activeSessionId?: LooseOptional<string>
}

/** 单个 chunk 文件 on-disk 格式。 */
interface StoredMessageChunk {
  version: typeof MessageChunkSchemaVersion
  sessionId: string
  timelineKey: string
  chunkId: string
  start: number
  end: number
  messages: ChatMessage[]
}

interface StoredWorkerThreadsFile {
  version: 1
  sessionId: string
  workerThreads: unknown[]
}

interface StoredWorkerThreadDetailFile {
  version: 1
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  threadId: string
  workerThread: Record<string, unknown>
}

/**
 * {@link loadSessionContextSnapshot} 返回值。
 * 供 {@link ContextRetrievalIndexBuilder} 合并 evidenceLedger。
 */
interface StoredSessionContextSnapshot {
  contextView: Nullable<ChatSessionContextView>
  evidenceLedger: ChatContextEvidenceRecord[]
}

/** save 路径上的中间计划：manifest + 各 timeline 完整 messages。 */
interface SessionSavePlan {
  manifest: SessionManifestV3
  timelines: Map<string, ChatMessage[]>
  workerThreads: Array<Record<string, unknown>>
  workerThreadSummaries: Array<Record<string, unknown>>
}

/** renderer 传入的单条 timeline 窗口（支持 partial + messagePaging 合并）。 */
interface TimelineSaveInput {
  key: string
  messages: ChatMessage[]
  /** partial 模式下已加载窗口的起始 index。 */
  loadedStart: number
  totalCount: Nullable<number>
  /** true 表示只更新了窗口片段，需与磁盘已有 timeline merge。 */
  partial: boolean
}

/** load 时 rehydrate 给 renderer 的 messages + 可选 paging。 */
interface TimelineWindow {
  messages: ChatMessage[]
  messagePaging: Nullable<{ loadedFromIndex: number; totalCount: number }>
}

/** parseSessionSaveInput 输出：session 元数据 + 显式 timelines。 */
interface ParsedSessionSaveInput {
  session: Record<string, any>
  timelines: TimelineSaveInput[]
  workerThreads: Array<Record<string, unknown>>
}

interface EvidenceLedgerCandidate {
  id?: any
}

/**
 * 会话**完整状态**磁盘存储（`schema v4`）。
 *
 * ## 布局（每个隐藏系统/共享工作区）
 * ```
 * manifest-v4.json          ← 轻量元数据 + `timeline`/`chunk` 索引
 * messages/{hash(timelineKey)}/
 *   00000000.json             ← 最多 64 条 `ChatMessage`
 *   00000064.json
 * payloads/                   ← 见 `ChatPayloadStore`
 * ```
 *
 * ## 设计要点
 * - **消息与元数据分离**：`manifest.session` 不含 `messages`，避免大 `JSON` 全量重写
 * - **`Chunk` 增量写**：`hash` 不变则 `skip chunk` 文件
 * - **多 `timeline`**：活跃分支、归档分支、`headSnapshot` 各一条 `timeline`
 * - **`partial save`**：`virtual scroll` 只传窗口时 `merge` 到已有 `timeline`
 * - **防误删**：已有消息时 `ignore` 空 `snapshot save`
 *
 * ## 主要调用方
 * - {@link ChatService} `save`/`load` `session`、`loadOlderMessages`
 * - {@link SessionSearchService.loadAllSessions}
 * - {@link ContextRetrievalIndexBuilder} / {@link ChatContextRetrievalService}
 *
 * `v1` `chat-state-v1.json` 已废弃，不再读取。
 */
class ChatStateStore {
  private readonly sessionWriteQueues = new Map<string, Promise<void>>()

  /**
   * 异步保存会话状态。
   *
   * @param input v4 {@link ChatSessionStateSaveSnapshot}
   *
   * 无内容变化（manifest fingerprint 相同）时 early return，不写盘。
   */
  public async saveSession(
    sessionId: string,
    input: ChatSessionStateSaveSnapshot,
    options: ChatSessionStateSaveOptions = {}
  ): Promise<void> {
    return this.runSerializedSessionWrite(sessionId, () =>
      this.saveSessionNow(sessionId, input, options)
    )
  }

  private async saveSessionNow(
    sessionId: string,
    input: ChatSessionStateSaveSnapshot,
    options: ChatSessionStateSaveOptions
  ): Promise<void> {
    const parsed = this.parseSessionSaveInput(sessionId, input)
    if (!parsed) return
    await this.saveActiveSessionState(options.activeSessionId)

    const dir = storagePathService.getSessionWorkspaceDir(sessionId)
    const manifestPath = this.getManifestPathInDir(dir)
    const manifest = await this.loadManifestFromPath(manifestPath)
    const timelineInputs = parsed.timelines
    if (this.shouldIgnoreDestructiveEmptySave(timelineInputs, manifest)) {
      Log.tag('ChatStateStore').warn('ignored empty session snapshot over existing messages', {
        sessionId,
      })
      return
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
    if (!manifestChanged && !workerThreadSummariesChanged && !workerThreadDetailsChanged) return

    await mkdir(this.getMessageChunkDir(dir), { recursive: true })
    if (manifestChanged) {
      await this.writeChangedChunks(dir, next, manifest)
      await this.deleteUnreferencedTimelines(dir, next.manifest.timelines)
      await writeJsonFileAtomically(manifestPath, next.manifest)
    }
    if (workerThreadSummariesChanged) {
      await this.writeWorkerThreadsFile(workerThreadsPath, sessionId, next.workerThreadSummaries)
    }
    if (workerThreadDetailsChanged) {
      await this.writeWorkerThreadDetailFiles(dir, sessionId, next.workerThreads)
    }
  }

  private async runSerializedSessionWrite<T>(
    sessionId: string,
    fn: () => Promise<T>
  ): Promise<T> {
    const key = sessionId.trim()
    const previous = this.sessionWriteQueues.get(key) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolvePromise) => {
      release = resolvePromise
    })
    const queued = previous.catch(() => undefined).then(() => current)
    this.sessionWriteQueues.set(key, queued)

    await previous.catch(() => undefined)
    try {
      return await fn()
    } finally {
      release()
      if (this.sessionWriteQueues.get(key) === queued) {
        this.sessionWriteQueues.delete(key)
      }
    }
  }

  /** beforeunload 同步保存；逻辑同 {@link saveSession}，使用 sync IO。 */
  public saveSessionSync(
    sessionId: string,
    input: ChatSessionStateSaveSnapshot,
    options: ChatSessionStateSaveOptions = {}
  ): void {
    const parsed = this.parseSessionSaveInput(sessionId, input)
    if (!parsed) return
    this.saveActiveSessionStateSync(options.activeSessionId)

    const dir = storagePathService.getSessionWorkspaceDir(sessionId)
    const manifestPath = this.getManifestPathInDir(dir)
    const manifest = this.loadManifestFromPathSync(manifestPath)
    const timelineInputs = parsed.timelines
    if (this.shouldIgnoreDestructiveEmptySave(timelineInputs, manifest)) {
      Log.tag('ChatStateStore').warn('ignored empty session snapshot over existing messages', {
        sessionId,
      })
      return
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
    if (!manifestChanged && !workerThreadSummariesChanged && !workerThreadDetailsChanged) return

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
        const manifest = await this.loadManifestFromDir(join(sessionsBaseDir, dirName))
        if (!manifest) return

        try {
          const session = await this.rehydrateSessionForRenderer(
            manifest,
            join(sessionsBaseDir, dirName)
          )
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
   * 其它 session 以及分支/headSnapshot 窗口由 loadAllSessions 后台补全。
   */
  public async loadStartupSessionState(): Promise<ChatStartupSessionStateResponse> {
    const entries = this.listSessionStateDirectoryNames()
    if (entries.isEmpty) return { activeEntry: null, sessionCount: 0 }

    const sessionsBaseDir = this.getSessionsBaseDir()
    const manifests = (
      await Promise.allSettled(
        entries.map(async (dirName) => {
          const manifest = await this.loadManifestFromDir(join(sessionsBaseDir, dirName))
          return manifest ? { dirName, manifest } : null
        })
      )
    )
      .flatMap((result) => (result.status === 'fulfilled' && result.value ? [result.value] : []))
    const activeSessionId = await this.loadActiveSessionId()
    const startupManifests = activeSessionId
      ? manifests.filter(({ manifest }) => manifest.sessionId === activeSessionId)
      : []

    for (const { dirName, manifest } of startupManifests) {
      try {
        const session = await this.rehydrateStartupSessionForRenderer(
          manifest,
          join(sessionsBaseDir, dirName)
        )
        return {
          activeEntry: {
            sessionId: manifest.sessionId,
            data: JSON.stringify(session),
          },
          sessionCount: manifests.length,
        }
      } catch (error) {
        Log.tag('ChatStateStore').error('failed to load startup session manifest', { error, dirName })
      }
    }

    return { activeEntry: null, sessionCount: manifests.length }
  }

  /** 删除整个隐藏系统工作区目录。 */
  public async deleteSession(sessionId: string): Promise<void> {
    await rm(storagePathService.getSessionWorkspacePath(sessionId), { recursive: true, force: true })
  }

  /**
   * 虚拟滚动向上翻页：加载 `[loadedFromIndex, beforeIndex)` 区间的更早消息。
   * 对齐到 user 消息边界，避免截断 assistant/tool 轮次中间。
   */
  public async loadOlderMessages(
    sessionId: string,
    beforeIndex: number,
    count: number,
    branchId?: LooseOptional<string>,
    workspaceContextId?: LooseOptional<string>
  ): Promise<ChatLoadOlderMessagesResponse> {
    const manifest = await this.loadManifest(sessionId)
    const timeline = manifest ? this.resolveTimelineRef(manifest, branchId, workspaceContextId) : null
    if (!manifest || !timeline || timeline.messageCount <= 0) return { messages: [], loadedFromIndex: beforeIndex, hasMore: false }

    const targetEnd = Math.min(beforeIndex, timeline.messageCount)
    if (targetEnd <= 0) return { messages: [], loadedFromIndex: 0, hasMore: false }

    const naiveStart = Math.max(0, targetEnd - count)
    const messages = await this.loadMessageRange(manifest, timeline, naiveStart, targetEnd)
    let alignedOffset = 0
    for (let i = 0; i < messages.length; i += 1) {
      if (messages[i]?.role === 'user') {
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
    threadId: string,
    workspaceContextId?: LooseOptional<string>
  ): Promise<Nullable<Record<string, unknown>>> {
    const normalizedThreadId = threadId.trim()
    if (normalizedThreadId.isBlank) return null
    const normalizedContextId = this.normalizeWorkerThreadWorkspaceContextId(workspaceContextId)

    const dir = storagePathService.getSessionWorkspaceDir(sessionId)
    const detail = await this.loadWorkerThreadDetailFromPath(
      this.getWorkerThreadDetailPath(dir, normalizedThreadId, normalizedContextId)
    )
    if (detail) return detail

    const summary = (await this.loadWorkerThreadSummariesFromPath(
      this.getWorkerThreadsPathInDir(dir)
    )).find(
      (thread) =>
        readStringScalar(thread.threadId) === normalizedThreadId &&
        this.workerThreadMatchesWorkspaceContext(thread, normalizedContextId)
    )
    if (summary) return summary

    return null
  }

  /** 加载活跃 timeline 的全部消息（索引构建、payload retrieve 用）。 */
  public async loadSessionMessages(
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ): Promise<ChatMessage[]> {
    const manifest = await this.loadManifest(sessionId)
    const timeline = manifest ? this.resolveTimelineRef(manifest, undefined, workspaceContextId) : null
    return manifest && timeline
      ? this.loadMessageRange(manifest, timeline, 0, timeline.messageCount)
      : []
  }

  /** 按活跃 timeline 全局 message index 读取单条消息，避免 payload retrieve 全量加载长会话。 */
  public async loadSessionMessage(
    sessionId: string,
    index: number,
    workspaceContextId?: LooseOptional<string>
  ): Promise<Nullable<ChatMessage>> {
    if (!Number.isSafeInteger(index) || index < 0) return null

    const manifest = await this.loadManifest(sessionId)
    const timeline = manifest ? this.resolveTimelineRef(manifest, undefined, workspaceContextId) : null
    if (!manifest || !timeline || index >= timeline.messageCount) return null

    const [message] = await this.loadMessageRange(manifest, timeline, index, index + 1)
    return toNullable(message)
  }

  /**
   * 从 manifest.session 提取 Context OS 视图与 runtime evidenceLedger。
   * 供检索索引 build 与 evidence read 合并账本。
   */
  public async loadSessionContextSnapshot(
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ): Promise<StoredSessionContextSnapshot> {
    const manifest = await this.loadManifest(sessionId)
    const workspaceContext = this.findWorkspaceContextRecord(
      manifest?.session.workspaceContexts,
      workspaceContextId
    )
    const snapshotSource = workspaceContext ?? manifest?.session
    const runtime = snapshotSource?.runtime && isObject(snapshotSource.runtime)
      ? snapshotSource.runtime as Record<string, unknown>
      : null
    const evidenceLedger = isArray(runtime?.evidenceLedger)
      ? runtime.evidenceLedger.filter((item: unknown): item is ChatContextEvidenceRecord =>
          !!item && isObject(item) && isString((item as EvidenceLedgerCandidate).id)
        )
      : []
    const contextView = snapshotSource?.contextView && isObject(snapshotSource.contextView)
      ? snapshotSource.contextView as ChatSessionContextView
      : null

    return {
      contextView,
      evidenceLedger,
    }
  }

  /** 解析 v4 save 输入；失败返回 null 并打日志。 */
  private parseSessionSaveInput(
    sessionId: string,
    input: ChatSessionStateSaveSnapshot
  ): Nullable<ParsedSessionSaveInput> {
    if (!input || input.version !== SessionStateSchemaVersion || !isObject(input.session)) return null
    const session = this.withSessionId(input.session as Record<string, any>, sessionId)
    if (!this.hasIsolatedWorkspaceContextMetadata(session)) {
      Log.tag('ChatStateStore').warn('ignored session snapshot without isolated workspace metadata', {
        sessionId,
      })
      return null
    }

    return {
      session,
      timelines: isArray(input.timelines)
        ? input.timelines.flatMap((timeline) => this.normalizeTimelineSaveInput(timeline))
        : [],
      workerThreads: this.normalizeWorkerThreads(input.workerThreads),
    }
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
    if (!value || !isString(value.key) || value.key.isBlank) return []
    const paging = this.normalizeMessagePaging(value.messagePaging)
    return [{
      key: value.key,
      messages: this.normalizeMessages(value.messages),
      loadedStart: paging?.loadedFromIndex ?? 0,
      totalCount: toNullable(paging?.totalCount),
      partial: !!paging,
    }]
  }

  /**
   * 异步构建 `save` 计划：`merge partial timeline` → 新 `manifest` + 全量 `messages Map`。
   * 若磁盘已有 `manifest`，会先 `load` 各 `timeline` 完整消息用于 `partial merge`。
   */
  private async buildNextSavePlan(args: {
    existing: Nullable<SessionManifestV3>
    session: Record<string, any>
    timelineInputs: TimelineSaveInput[]
    workerThreads: Array<Record<string, unknown>>
  }): Promise<SessionSavePlan> {
    const existingTimelines = args.existing
      ? await this.loadTimelineMessagesForPartialInputs(args.existing, args.timelineInputs)
      : new Map<string, ChatMessage[]>()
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
    existing: Nullable<SessionManifestV3>
    session: Record<string, any>
    timelineInputs: TimelineSaveInput[]
    workerThreads: Array<Record<string, unknown>>
  }): SessionSavePlan {
    const existingTimelines = args.existing
      ? this.loadTimelineMessagesForPartialInputsSync(args.existing, args.timelineInputs)
      : new Map<string, ChatMessage[]>()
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

  /** 从 session 元数据 + 各 timeline 消息条数生成 manifest-v4 根结构。 */
  private buildManifest(
    session: Record<string, any>,
    timelines: Map<string, ChatMessage[]>
  ): SessionManifestV3 {
    const metadata = this.stripMessagesFromSession(session)
    const sessionId = readStringScalar(session.id) ?? ''
    const activeTimelineKey = this.branchTimelineKey(this.resolveActiveBranchId(session))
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
    messages: ChatMessage[]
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
    existing: ChatMessage[],
    loaded: ChatMessage[],
    loadedStart: number
  ): ChatMessage[] {
    const next = [...existing]
    loaded.forEach((message, index) => {
      next[loadedStart + index] = message
    })
    return next.filter((message): message is ChatMessage => !!message)
  }

  /**
   * 合并所有 timeline save 输入。
   * partial 模式保留磁盘已有消息并 patch 窗口；全量模式直接替换。
   */
  private buildNextTimelineMessages(
    inputs: TimelineSaveInput[],
    existing: Map<string, ChatMessage[]>,
    manifest: Nullable<SessionManifestV3>
  ): Map<string, ChatMessage[]> {
    const timelines = new Map<string, ChatMessage[]>()
    for (const input of inputs) {
      const existingMessages = existing.get(input.key)
      const existingCount = manifest?.timelines.find((timeline) => timeline.key === input.key)?.messageCount ?? 0
      const hasPartialGap =
        input.partial &&
        isPresent(existingMessages) &&
        input.loadedStart > existingMessages.length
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
      const totalCount = canMergePartial
        ? Math.max(input.totalCount ?? 0, existingCount, loadedStart + input.messages.length)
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
    existing: Nullable<SessionManifestV3>
  ): boolean {
    const existingMessageCount =
      existing?.timelines.reduce((total, timeline) => total + timeline.messageCount, 0) ?? 0
    if (existingMessageCount <= 0) return false

    return !inputs.some((input) => !input.messages.isEmpty)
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
      branches: this.stripMessagesFromBranches(metadata.branches),
      headSnapshot: this.stripMessagesFromHeadSnapshot(metadata.headSnapshot),
      workspaceContexts: this.stripMessagesFromWorkspaceContexts(metadata.workspaceContexts),
      messages: [],
      messagePaging: null,
      executionGraph: null,
    }
  }

  private stripMessagesFromWorkspaceContexts(value: unknown): unknown {
    if (!isArray(value)) return value
    return value.map((context) => {
      const record = asRecord(context)
      if (!record) return context
      const next: Record<string, unknown> = {
        ...record,
        branches: this.stripMessagesFromBranches(record.branches),
        headSnapshot: this.stripMessagesFromHeadSnapshot(record.headSnapshot),
      }
      if (Object.prototype.hasOwnProperty.call(record, 'messages')) next.messages = []
      if (Object.prototype.hasOwnProperty.call(record, 'messagePaging')) next.messagePaging = null
      if (Object.prototype.hasOwnProperty.call(record, 'workerThreads')) next.workerThreads = []
      if (Object.prototype.hasOwnProperty.call(record, 'executionGraph')) next.executionGraph = null
      return next
    })
  }

  /** 递归 strip branches[].state 与 headSnapshot 中的内联 messages。 */
  private stripMessagesFromBranches(value: unknown): unknown {
    if (!isArray(value)) return value
    return value.map((branch) => {
      const record = asRecord(branch)
      const state = asRecord(record?.state)
      if (!record || !state) return branch
      return {
        ...record,
        state: {
          ...state,
          headSnapshot: this.stripMessagesFromHeadSnapshot(state.headSnapshot),
          messages: [],
          messagePaging: null,
        },
      }
    })
  }

  /** strip 单个 headSnapshot 对象中的 messages/messagePaging。 */
  private stripMessagesFromHeadSnapshot(value: unknown): unknown {
    const record = asRecord(value)
    if (!record) return value
    return {
      ...record,
      messages: [],
      messagePaging: null,
    }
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

  /** 过滤掉非对象的 message 条目，保留 ChatMessage 形状。 */
  private normalizeMessages(value: unknown): ChatMessage[] {
    return isArray(value) ? (value.filter((item) => !!item && isObject(item)) as ChatMessage[]) : []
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

  private normalizeWorkerThreadWorkspaceContextId(
    value?: LooseOptional<unknown>
  ): Nullable<string> {
    return toNullable(readStringScalar(value))
  }

  private readWorkerThreadWorkspaceContextId(
    thread: Record<string, unknown>
  ): Nullable<string> {
    return this.normalizeWorkerThreadWorkspaceContextId(thread.workspaceContextId)
  }

  private workerThreadMatchesWorkspaceContext(
    thread: Record<string, unknown>,
    workspaceContextId: Nullable<string>
  ): boolean {
    const threadContextId = this.readWorkerThreadWorkspaceContextId(thread)
    return workspaceContextId ? threadContextId === workspaceContextId : !threadContextId
  }

  private workerThreadStorageKey(
    threadId: string,
    workspaceContextId?: LooseOptional<string>
  ): string {
    const normalizedContextId = this.normalizeWorkerThreadWorkspaceContextId(workspaceContextId)
    return `${normalizedContextId ?? 'session'}\u0000${threadId}`
  }

  private selectWorkerThreadSummariesForWorkspaceContext(
    workerThreads: Array<Record<string, unknown>>,
    workspaceContextId: Nullable<string>
  ): Array<Record<string, unknown>> {
    const hasContextScopedThreads = workerThreads.some(
      (thread) => !!this.readWorkerThreadWorkspaceContextId(thread)
    )
    if (!hasContextScopedThreads) return workerThreads

    return workerThreads.filter((thread) =>
      this.workerThreadMatchesWorkspaceContext(thread, workspaceContextId)
    )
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
        return threadId
          ? [[this.workerThreadStorageKey(threadId, this.readWorkerThreadWorkspaceContextId(detail)), detail] as const]
          : []
      })
    )
    if (summaries.isEmpty) return details

    const ordered = summaries.map((summary) => {
      const threadId = readStringScalar(summary.threadId)
      const detailKey = threadId
        ? this.workerThreadStorageKey(threadId, this.readWorkerThreadWorkspaceContextId(summary))
        : null
      return (detailKey ? detailsById.get(detailKey) : null) ?? summary
    })
    const summaryIds = new Set(
      summaries.flatMap((summary) => {
        const threadId = readStringScalar(summary.threadId)
        return threadId
          ? [this.workerThreadStorageKey(threadId, this.readWorkerThreadWorkspaceContextId(summary))]
          : []
      })
    )
    const extras = details.filter((detail) => {
      const threadId = readStringScalar(detail.threadId)
      return (
        !!threadId &&
        !summaryIds.has(
          this.workerThreadStorageKey(threadId, this.readWorkerThreadWorkspaceContextId(detail))
        )
      )
    })

    return [...ordered, ...extras]
  }

  private async writeWorkerThreadsFile(
    path: string,
    sessionId: string,
    workerThreads: Array<Record<string, unknown>>
  ): Promise<void> {
    await writeJsonFileAtomically(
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
    workerThreads: Array<Record<string, unknown>>
  ): Promise<void> {
    const detailDir = this.getWorkerThreadDetailsDir(sessionDir)
    if (workerThreads.isEmpty) {
      await rm(detailDir, { recursive: true, force: true })
      return
    }

    const referenced = new Set<string>()
    await Promise.all(
      workerThreads.map(async (thread) => {
        const threadId = readStringScalar(thread.threadId)
        if (!threadId) return
        const workspaceContextId = this.readWorkerThreadWorkspaceContextId(thread)

        referenced.add(this.workerThreadDetailFileName(threadId, workspaceContextId))
        await writeJsonFileAtomically(
          this.getWorkerThreadDetailPath(sessionDir, threadId, workspaceContextId),
          {
            version: 1,
            sessionId,
            workspaceContextId,
            threadId,
            workerThread: thread,
          } satisfies StoredWorkerThreadDetailFile,
          { trailingNewline: true }
        )
      })
    )
    await this.deleteUnreferencedWorkerThreadDetailFiles(detailDir, referenced)
  }

  private writeWorkerThreadDetailFilesSync(
    sessionDir: string,
    sessionId: string,
    workerThreads: Array<Record<string, unknown>>
  ): void {
    const detailDir = this.getWorkerThreadDetailsDir(sessionDir)
    if (workerThreads.isEmpty) {
      rmSync(detailDir, { recursive: true, force: true })
      return
    }

    const referenced = new Set<string>()
    for (const thread of workerThreads) {
      const threadId = readStringScalar(thread.threadId)
      if (!threadId) continue
      const workspaceContextId = this.readWorkerThreadWorkspaceContextId(thread)

      referenced.add(this.workerThreadDetailFileName(threadId, workspaceContextId))
      writeJsonFileAtomicallySync(
        this.getWorkerThreadDetailPath(sessionDir, threadId, workspaceContextId),
        {
          version: 1,
          sessionId,
          workspaceContextId,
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
    referenced: Set<string>
  ): Promise<void> {
    const names = await readdir(detailDir).catch(() => [])
    await Promise.all(
      names
        .filter((name) => name.endsWith('.json') && !referenced.has(name))
        .map((name) => rm(join(detailDir, name), { force: true }))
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
    existing: Nullable<SessionManifestV3>
  ): Promise<void> {
    for (const timeline of plan.manifest.timelines) {
      const messagesForTimeline = plan.timelines.get(timeline.key) ?? []
      for (const ref of timeline.chunks) {
        if (this.findExistingChunkRef(existing, timeline.key, ref)?.hash === ref.hash) {
          continue
        }
        const chunkPath = this.getChunkPath(dir, timeline.key, ref.id)
        const messages = messagesForTimeline.slice(ref.start, ref.end)
        await writeJsonFileAtomically(chunkPath, {
          version: MessageChunkSchemaVersion,
          sessionId: plan.manifest.sessionId,
          timelineKey: timeline.key,
          chunkId: ref.id,
          start: ref.start,
          end: ref.end,
          messages,
        } satisfies StoredMessageChunk)
      }
      await this.deleteUnreferencedChunks(dir, timeline)
    }
  }

  /** {@link writeChangedChunks} 同步版。 */
  private writeChangedChunksSync(
    dir: string,
    plan: SessionSavePlan,
    existing: Nullable<SessionManifestV3>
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
    manifest: Nullable<SessionManifestV3>,
    timelineKey: string,
    ref: MessageChunkRef
  ): Nullable<MessageChunkRef> {
    const timeline = manifest?.timelines.find((entry) => entry.key === timelineKey)
    return toNullable(
      timeline?.chunks.find((chunk) =>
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
    manifest: SessionManifestV3,
    timeline: Nullable<MessageTimelineRef>
  ): Promise<TimelineWindow> {
    if (!timeline || timeline.messageCount <= 0) return { messages: [], messagePaging: null }
    const start = timeline.messageCount <= 80
      ? 0
      : Math.max(0, timeline.messageCount - 60)
    const messages = await this.loadMessageRange(manifest, timeline, start, timeline.messageCount)
    return {
      messages,
      messagePaging: start > 0
        ? { loadedFromIndex: start, totalCount: timeline.messageCount }
        : null,
    }
  }

  /** 按全局 message index 区间 [start, end) 跨 chunk 拼接消息。 */
  private async loadMessageRange(
    manifest: SessionManifestV3,
    timeline: MessageTimelineRef,
    start: number,
    end: number
  ): Promise<ChatMessage[]> {
    const refs = timeline.chunks.filter((chunk) => chunk.end > start && chunk.start < end)
    const chunks = await Promise.all(
      refs.map((ref) => this.loadChunk(manifest.sessionId, timeline.key, ref))
    )
    return chunks
      .flatMap((chunk) => chunk.messages.map((message, offset) => ({
        index: chunk.start + offset,
        message,
      })))
      .filter((entry) => entry.index >= start && entry.index < end)
      .sort((left, right) => left.index - right.index)
      .map((entry) => entry.message)
  }

  /** 只加载本次 partial save 需要合并的 timeline 完整消息。 */
  private async loadTimelineMessagesForPartialInputs(
    manifest: SessionManifestV3,
    inputs: TimelineSaveInput[]
  ): Promise<Map<string, ChatMessage[]>> {
    const partialKeys = new Set(
      inputs
        .filter((input) => input.partial)
        .map((input) => input.key)
    )
    if (partialKeys.size === 0) return new Map()

    const entries = await Promise.all(
      manifest.timelines.filter((timeline) => partialKeys.has(timeline.key)).map(async (timeline) => [
        timeline.key,
        await this.loadMessageRange(manifest, timeline, 0, timeline.messageCount),
      ] as const)
    )
    return new Map(entries)
  }

  /** {@link loadTimelineMessagesForPartialInputs} 同步版。 */
  private loadTimelineMessagesForPartialInputsSync(
    manifest: SessionManifestV3,
    inputs: TimelineSaveInput[]
  ): Map<string, ChatMessage[]> {
    const partialKeys = new Set(
      inputs
        .filter((input) => input.partial)
        .map((input) => input.key)
    )
    if (partialKeys.size === 0) return new Map()

    return new Map(
      manifest.timelines
        .filter((timeline) => partialKeys.has(timeline.key))
        .map((timeline) => [
          timeline.key,
          timeline.chunks
            .flatMap((ref) =>
              this.loadChunkSync(manifest.sessionId, timeline.key, ref).messages.map((message, offset) => ({
                index: ref.start + offset,
                message,
              }))
            )
            .sort((left, right) => left.index - right.index)
            .map((entry) => entry.message),
        ])
    )
  }

  /** 将 manifest 还原为首屏可用的 StoredChatSession 形状，只附加当前 active timeline 窗口。 */
  private async rehydrateStartupSessionForRenderer(
    manifest: SessionManifestV3,
    sessionDir = storagePathService.getSessionWorkspaceDir(manifest.sessionId)
  ): Promise<Record<string, any>> {
    const activeWindow = await this.loadLatestTimelineWindow(
      manifest,
      this.resolveTimelineRef(manifest)
    )
    const allWorkerThreads = await this.loadWorkerThreadSummariesForManifest(sessionDir)
    const workerThreads = this.selectWorkerThreadSummariesForWorkspaceContext(
      allWorkerThreads,
      readStringScalar(manifest.session.activeWorkspaceContextId)
    )
    return {
      ...manifest.session,
      id: manifest.sessionId,
      messages: activeWindow.messages,
      messagePaging: activeWindow.messagePaging,
      workerThreads,
    }
  }

  /** 将 manifest 还原为 renderer 可用的 StoredChatSession 形状（含活跃 timeline 窗口）。 */
  private async rehydrateSessionForRenderer(
    manifest: SessionManifestV3,
    sessionDir = storagePathService.getSessionWorkspaceDir(manifest.sessionId)
  ): Promise<Record<string, any>> {
    const activeWindow = await this.loadLatestTimelineWindow(
      manifest,
      this.resolveTimelineRef(manifest)
    )
    const allWorkerThreads = await this.loadWorkerThreadSummariesForManifest(sessionDir)
    const session = await this.rehydrateNestedTimelineWindows(
      manifest,
      manifest.session,
      allWorkerThreads
    )
    const workerThreads = this.selectWorkerThreadSummariesForWorkspaceContext(
      allWorkerThreads,
      readStringScalar(session.activeWorkspaceContextId)
    )
    return {
      ...session,
      id: manifest.sessionId,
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

  /** 为 session.branches 与各 headSnapshot 附加对应 timeline 窗口。 */
  private async rehydrateNestedTimelineWindows(
    manifest: SessionManifestV3,
    session: Record<string, any>,
    workerThreads: Array<Record<string, unknown>> = []
  ): Promise<Record<string, any>> {
    const activeBranchId = this.resolveActiveBranchId(session)
    const activeTimelineKey = this.branchTimelineKey(activeBranchId)
    const [headSnapshot, branches, workspaceContexts] = await Promise.all([
      this.rehydrateHeadSnapshot(manifest, session.headSnapshot, this.headTimelineKey(activeTimelineKey)),
      this.rehydrateBranches(manifest, session.branches),
      this.rehydrateWorkspaceContexts(manifest, session.workspaceContexts, workerThreads),
    ])
    return {
      ...session,
      branches,
      headSnapshot,
      workspaceContexts,
    }
  }

  private async rehydrateWorkspaceContexts(
    manifest: SessionManifestV3,
    workspaceContextsValue: unknown,
    workerThreads: Array<Record<string, unknown>>
  ): Promise<unknown> {
    if (!isArray(workspaceContextsValue)) return workspaceContextsValue
    return Promise.all(
      workspaceContextsValue.map(async (context) => {
        const record = asRecord(context)
        const contextId = readStringScalar(record?.id)
        if (!record || !contextId) return context

        const activeBranchId = this.resolveActiveBranchId(record)
        const activeTimelineKey = this.workspaceContextTimelineKey(
          contextId,
          this.branchTimelineKey(activeBranchId)
        )
        const activeTimeline = this.resolveTimelineRefByKey(manifest, activeTimelineKey)
        const [window, headSnapshot, branches] = await Promise.all([
          activeTimeline
            ? this.loadLatestTimelineWindow(manifest, activeTimeline)
            : Promise.resolve(null),
          this.rehydrateHeadSnapshot(manifest, record.headSnapshot, this.headTimelineKey(activeTimelineKey)),
          this.rehydrateWorkspaceContextBranches(manifest, contextId, record.branches),
        ])
        const contextWorkerThreads = this.selectWorkerThreadSummariesForWorkspaceContext(
          workerThreads,
          contextId
        )
        return {
          ...record,
          ...(contextWorkerThreads.isEmpty ? {} : { workerThreads: contextWorkerThreads }),
          ...(window
            ? {
                messages: window.messages,
                messagePaging: window.messagePaging,
              }
            : {}),
          headSnapshot,
          branches,
        }
      })
    )
  }

  private async rehydrateWorkspaceContextBranches(
    manifest: SessionManifestV3,
    contextId: string,
    branchesValue: unknown
  ): Promise<unknown> {
    if (!isArray(branchesValue)) return branchesValue
    return Promise.all(
      branchesValue.map(async (branch) => {
        const record = asRecord(branch)
        const branchId = readStringScalar(record?.id)
        const state = asRecord(record?.state)
        if (!record || !branchId || !state) return branch

        const timelineKey = this.workspaceContextTimelineKey(contextId, this.branchTimelineKey(branchId))
        const timeline = this.resolveTimelineRefByKey(manifest, timelineKey)
        if (!timeline) return branch
        const [window, headSnapshot] = await Promise.all([
          this.loadLatestTimelineWindow(manifest, timeline),
          this.rehydrateHeadSnapshot(manifest, state.headSnapshot, this.headTimelineKey(timelineKey)),
        ])
        return {
          ...record,
          state: {
            ...state,
            messages: window.messages,
            messagePaging: window.messagePaging,
            headSnapshot,
          },
        }
      })
    )
  }

  /** 为每个 branch.state 填充 messages/messagePaging 与 headSnapshot 窗口。 */
  private async rehydrateBranches(
    manifest: SessionManifestV3,
    branchesValue: unknown
  ): Promise<unknown> {
    if (!isArray(branchesValue)) return branchesValue
    return Promise.all(
      branchesValue.map(async (branch) => {
        const record = asRecord(branch)
        const branchId = readStringScalar(record?.id)
        const state = asRecord(record?.state)
        if (!record || !branchId || !state) return branch

        const timelineKey = this.branchTimelineKey(branchId)
        const [window, headSnapshot] = await Promise.all([
          this.loadLatestTimelineWindow(manifest, this.resolveTimelineRef(manifest, branchId)),
          this.rehydrateHeadSnapshot(manifest, state.headSnapshot, this.headTimelineKey(timelineKey)),
        ])
        return {
          ...record,
          state: {
            ...state,
            messages: window.messages,
            messagePaging: window.messagePaging,
            headSnapshot,
          },
        }
      })
    )
  }

  /** 为单个 headSnapshot 填充其独立 timeline 的消息窗口。 */
  private async rehydrateHeadSnapshot(
    manifest: SessionManifestV3,
    headSnapshotValue: unknown,
    timelineKey: string
  ): Promise<unknown> {
    const headSnapshot = asRecord(headSnapshotValue)
    if (!headSnapshot) return headSnapshotValue
    const window = await this.loadLatestTimelineWindow(
      manifest,
      this.resolveTimelineRefByKey(manifest, timelineKey)
    )
    return {
      ...headSnapshot,
      messages: window.messages,
      messagePaging: window.messagePaging,
    }
  }

  /** 按 sessionId 异步读取 manifest-v4.json。 */
  private async loadManifest(sessionId: string): Promise<Nullable<SessionManifestV3>> {
    return this.loadManifestFromPath(this.getManifestPath(sessionId))
  }

  /** 从隐藏系统工作区目录读取 manifest（loadAllSessions 扫描用）。 */
  private async loadManifestFromDir(sessionDir: string): Promise<Nullable<SessionManifestV3>> {
    return this.loadManifestFromPath(join(sessionDir, ChatSessionStateFileName))
  }

  /** 读文件并 normalize；文件不存在或解析失败返回 null。 */
  private async loadManifestFromPath(path: string): Promise<Nullable<SessionManifestV3>> {
    const raw = await readFile(path, 'utf-8').catch(() => null)
    return raw ? this.normalizeManifest(raw) : null
  }

  /** {@link loadManifest} 同步版。 */
  private loadManifestSync(sessionId: string): Nullable<SessionManifestV3> {
    const path = this.getManifestPath(sessionId)
    return this.loadManifestFromPathSync(path)
  }

  private loadManifestFromPathSync(path: string): Nullable<SessionManifestV3> {
    if (!existsSync(path)) return null
    return this.normalizeManifest(readFileSync(path, 'utf-8'))
  }

  private listSessionStateDirectoryNames(): string[] {
    const sessionsBaseDir = this.getSessionsBaseDir()
    if (!existsSync(sessionsBaseDir)) return []

    try {
      return readdirSync(sessionsBaseDir, { withFileTypes: true })
        .filter((entry) =>
          entry.isDirectory() &&
          entry.name.startsWith('session-') &&
          existsSync(join(sessionsBaseDir, entry.name, ChatSessionStateFileName))
        )
        .map((entry) => entry.name)
    } catch (error) {
      Log.tag('ChatStateStore').error('failed to read sessions base dir', { error })
      return []
    }
  }

  /** 校验 manifest schema version 与必填字段，归一化 timelines 数组。 */
  private normalizeManifest(raw: string): Nullable<SessionManifestV3> {
    try {
      const parsed = JSON.parse(raw) as Partial<SessionManifestV3>
      if (
        parsed.version !== SessionStateSchemaVersion ||
        !isString(parsed.sessionId) ||
        !isString(parsed.activeTimelineKey) ||
        !isArray(parsed.timelines) ||
        !parsed.session ||
        !isObject(parsed.session) ||
        !this.hasIsolatedWorkspaceContextMetadata(parsed.session as Record<string, any>)
      ) return null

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

  private hasIsolatedWorkspaceContextMetadata(session: Record<string, any>): boolean {
    const activeWorkspaceContextId = readStringScalar(session.activeWorkspaceContextId)
    if (!activeWorkspaceContextId || !isArray(session.workspaceContexts)) return false

    return session.workspaceContexts.some((context) => {
      const record = asRecord(context)
      return readStringScalar(record?.id) === activeWorkspaceContextId
    })
  }

  /** 单条 timeline ref 字段校验。 */
  private normalizeTimelineRef(value: any): MessageTimelineRef[] {
    const record = asRecord(value)
    if (
      !record ||
      !isString(record.key) ||
      !isNumber(record.messageCount) ||
      !isArray(record.chunks)
    ) return []
    return [{
      key: record.key,
      messageCount: Math.max(0, Math.floor(record.messageCount)),
      chunks: record.chunks.flatMap((chunk) => this.normalizeChunkRef(chunk)),
    }]
  }

  /** 单条 chunk ref 字段校验。 */
  private normalizeChunkRef(value: any): MessageChunkRef[] {
    const record = asRecord(value)
    if (
      !record ||
      !isString(record.id) ||
      !isNumber(record.start) ||
      !isNumber(record.end) ||
      !isNumber(record.count) ||
      !isString(record.hash)
    ) return []
    return [{
      id: record.id,
      start: record.start,
      end: record.end,
      count: record.count,
      hash: record.hash,
    }]
  }

  /** 异步读取单个 chunk 文件。 */
  private async loadChunk(
    sessionId: string,
    timelineKey: string,
    ref: MessageChunkRef
  ): Promise<StoredMessageChunk> {
    const chunkPath = this.getChunkPath(
      storagePathService.getSessionWorkspaceDir(sessionId),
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
      storagePathService.getSessionWorkspaceDir(sessionId),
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
    timeline: MessageTimelineRef
  ): Promise<void> {
    const chunkDir = this.getTimelineChunkDir(sessionDir, timeline.key)
    const referenced = new Set(timeline.chunks.map((ref) => `${ref.id}.json`))
    const names = await readdir(chunkDir).catch(() => [])
    await Promise.all(
      names
        .filter((name) => name.endsWith('.json') && !referenced.has(name))
        .map((name) => rm(join(chunkDir, name), { force: true }))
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
    timelines: MessageTimelineRef[]
  ): Promise<void> {
    const root = this.getMessageChunkDir(sessionDir)
    const referenced = new Set(timelines.map((timeline) => this.timelineDirectoryName(timeline.key)))
    const names = await readdir(root, { withFileTypes: true }).catch(() => [])
    await Promise.all(
      names
        .filter((entry) => entry.isDirectory() && !referenced.has(entry.name))
        .map((entry) => rm(join(root, entry.name), { recursive: true, force: true }))
    )
  }

  /** {@link deleteUnreferencedTimelines} 同步版。 */
  private deleteUnreferencedTimelinesSync(sessionDir: string, timelines: MessageTimelineRef[]): void {
    const root = this.getMessageChunkDir(sessionDir)
    if (!existsSync(root)) return
    const referenced = new Set(timelines.map((timeline) => this.timelineDirectoryName(timeline.key)))
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() && !referenced.has(entry.name)) {
        rmSync(join(root, entry.name), { recursive: true, force: true })
      }
    }
  }

  /** save 短路：manifest 内容 fingerprint 未变则跳过写盘。 */
  private manifestContentFingerprint(manifest: Nullable<SessionManifestV3>): string {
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

  /** 从 session.activeBranchId 或首个 branch 推断活跃分支 id，默认 `active`。 */
  private resolveActiveBranchId(session: Record<string, any>): string {
    const activeBranchId = readStringScalar(session.activeBranchId)
    if (activeBranchId) return activeBranchId
    const branches = isArray(session.branches) ? session.branches : []
    for (const branch of branches) {
      const branchId = readStringScalar(asRecord(branch)?.id)
      if (branchId) return branchId
    }
    return 'active'
  }

  /** 解析活跃或指定 branch 的 timeline ref。 */
  private resolveTimelineRef(
    manifest: SessionManifestV3,
    branchId?: LooseOptional<string>,
    workspaceContextId?: LooseOptional<string>
  ): Nullable<MessageTimelineRef> {
    const normalizedContextId = this.normalizeWorkerThreadWorkspaceContextId(workspaceContextId)
    const normalizedBranchId = branchId?.trim()
    if (normalizedContextId) {
      const contextBranchId =
        normalizedBranchId ||
        this.resolveWorkspaceContextActiveBranchId(manifest.session.workspaceContexts, normalizedContextId)
      if (!contextBranchId) return null

      return this.resolveTimelineRefByKey(
        manifest,
        this.workspaceContextTimelineKey(normalizedContextId, this.branchTimelineKey(contextBranchId))
      )
    }

    if (normalizedBranchId) return this.resolveTimelineRefByKey(manifest, this.branchTimelineKey(normalizedBranchId))
    return toNullable(
      this.resolveTimelineRefByKey(manifest, manifest.activeTimelineKey)
        ?? manifest.timelines[0]
    )
  }

  private resolveWorkspaceContextActiveBranchId(
    workspaceContextsValue: unknown,
    workspaceContextId: string
  ): Nullable<string> {
    const context = this.findWorkspaceContextRecord(workspaceContextsValue, workspaceContextId)
    if (!context) return null

    return this.resolveActiveBranchId(context)
  }

  private findWorkspaceContextRecord(
    workspaceContextsValue: unknown,
    workspaceContextId?: LooseOptional<string>
  ): Nullable<Record<string, unknown>> {
    const normalizedContextId = workspaceContextId?.trim()
    if (!normalizedContextId || !isArray(workspaceContextsValue)) return null

    return toNullable(
      workspaceContextsValue
        .map((value) => asRecord(value))
        .find((record) => readStringScalar(record?.id) === normalizedContextId)
    )
  }

  /** 按 timeline key 查找 manifest.timelines 条目。 */
  private resolveTimelineRefByKey(
    manifest: SessionManifestV3,
    key: string
  ): Nullable<MessageTimelineRef> {
    return toNullable(manifest.timelines.find((timeline) => timeline.key === key))
  }

  /** 分支 timeline 命名：`branch:` + branchId。 */
  private branchTimelineKey(branchId: string): string {
    return `branch:${branchId}`
  }

  private workspaceContextTimelineKey(contextId: string, timelineKey: string): string {
    return `workspace:${contextId}:${timelineKey}`
  }

  /** headSnapshot 独立 timeline：`parentTimelineKey:head`。 */
  private headTimelineKey(parentTimelineKey: string): string {
    return `${parentTimelineKey}:head`
  }

  /** timeline key 哈希后作为 messages/ 下子目录名，避免非法字符。 */
  private timelineDirectoryName(timelineKey: string): string {
    return this.hashJson(timelineKey)
  }

  /** manifest-v4.json 绝对路径。 */
  private getManifestPath(sessionId: string): string {
    return this.getManifestPathInDir(storagePathService.getSessionWorkspacePath(sessionId))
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

  private workerThreadDetailFileName(
    threadId: string,
    workspaceContextId?: LooseOptional<string>
  ): string {
    return `${this.hashJson(this.workerThreadStorageKey(threadId, workspaceContextId))}.json`
  }

  private getWorkerThreadDetailPath(
    sessionDir: string,
    threadId: string,
    workspaceContextId?: LooseOptional<string>
  ): string {
    return join(
      this.getWorkerThreadDetailsDir(sessionDir),
      this.workerThreadDetailFileName(threadId, workspaceContextId)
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

  /** 所有隐藏系统工作区的父目录（loadAllSessions 扫描用）。 */
  private getSessionsBaseDir(): string {
    return join(storagePathService.getRootDir(), StoragePaths.SESSION_WORKSPACE_DIR)
  }

  private getActiveSessionStatePath(): string {
    return join(this.getSessionsBaseDir(), ChatActiveSessionStateFileName)
  }

  private normalizeActiveSessionId(value: unknown): Nullable<string> {
    if (!isString(value)) return null
    const trimmed = value.trim()
    return trimmed.isBlank ? null : trimmed
  }

  private normalizeActiveSessionState(raw: string): Nullable<ActiveSessionStateV1> {
    try {
      const parsed = asRecord(JSON.parse(raw))
      if (!parsed || parsed.version !== ActiveSessionStateSchemaVersion) return null

      const activeSessionId = this.normalizeActiveSessionId(parsed.activeSessionId)
      if (!activeSessionId) return null

      return {
        version: ActiveSessionStateSchemaVersion,
        activeSessionId,
        updatedAt: isNumber(parsed.updatedAt) ? parsed.updatedAt : 0,
      }
    } catch (error) {
      Log.tag('ChatStateStore').warn('failed to parse active session state', { error })
      return null
    }
  }

  private async loadActiveSessionId(): Promise<Nullable<string>> {
    const raw = await readFile(this.getActiveSessionStatePath(), 'utf-8').catch(() => null)
    return raw ? toNullable(this.normalizeActiveSessionState(raw)?.activeSessionId) : null
  }

  private async saveActiveSessionState(activeSessionId: LooseOptional<string>): Promise<void> {
    const normalizedActiveSessionId = this.normalizeActiveSessionId(activeSessionId)
    if (!normalizedActiveSessionId) return

    await writeJsonFileAtomically(
      this.getActiveSessionStatePath(),
      {
        version: ActiveSessionStateSchemaVersion,
        activeSessionId: normalizedActiveSessionId,
        updatedAt: Date.now(),
      } satisfies ActiveSessionStateV1,
      { trailingNewline: true }
    )
  }

  private saveActiveSessionStateSync(activeSessionId: LooseOptional<string>): void {
    const normalizedActiveSessionId = this.normalizeActiveSessionId(activeSessionId)
    if (!normalizedActiveSessionId) return

    writeJsonFileAtomicallySync(
      this.getActiveSessionStatePath(),
      {
        version: ActiveSessionStateSchemaVersion,
        activeSessionId: normalizedActiveSessionId,
        updatedAt: Date.now(),
      } satisfies ActiveSessionStateV1,
      { trailingNewline: true }
    )
  }
}

export {
  ChatSessionStateFileName,
  ChatStateStore,
  ChatWorkerThreadsFileName,
  MessageChunkDirectoryName,
  MessageChunkSize,
  WorkerThreadDetailDirectoryName,
}
