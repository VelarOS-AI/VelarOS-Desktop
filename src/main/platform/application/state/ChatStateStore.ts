import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { isBlank, isEmpty, isPresent, Log, toNullable } from '@velaros-ai/core'
import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'
import { readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'
import {
  type ChatLoadOlderMessagesResponse,
  type ChatPersistedMessageEnvelope,
  type ChatSessionStateDiskEntry,
  type ChatSessionStateSaveSnapshot,
  type ChatStartupSessionStateResponse,
} from '@velaros/ipc'

import { WorkerThreadFiles } from './WorkerThreadFiles'
import { TimelineChunkFiles } from './TimelineChunkFiles'
import { createSnapshotWriteQueue } from '../../infrastructure/storage/SnapshotWriteQueue'
import { rejectedReasons } from '../../utils/async'
import { type SnapshotWriteBatchApi } from '../../infrastructure/storage/SnapshotWriteBatch'
import { type StorageCommitReceipt } from '../../domain/types/StorageTypes'
import { type StoragePathServiceApi } from '../../infrastructure/storage/StoragePathService'
import type {
  HistorySearchSource,
  SessionManifest,
  SessionSavePlan,
  TimelineSaveInput,
} from '../../domain/types/HistoryTypes'
import {
  historyWriteError,
  parseSessionSaveInput,
  buildSessionManifest,
  parseSessionManifest,
  mergeLoadedMessages,
  shouldIgnoreDestructiveEmptySave,
  createWorkerThreadSummaries,
  manifestContentFingerprint,
  resolveTimelineRef,
} from '../../domain/rules/HistoryTimeline'
import {
  hashJson,
  getManifestPathInDir,
  getWorkerThreadsPathInDir,
  getWorkerThreadDetailPath,
  isMissingHistoryPath,
  getMessageChunkDir,
  getArchiveDirForMemberDirName,
  ChatSessionStateFileName,
  toSidePartitionSessionSegment,
} from '../../utils/history'

/** 路径与产品消息语义由组合根注入，存储只维护消息外框与分片。 */
export interface ChatStateStoreOptions {
  paths: Pick<
    StoragePathServiceApi,
    'getSessionArchivePath' | 'getMemberSessionPath' | 'getChatSessionsPath'
  >
  sidePartitionPaths(sessionId: string): string[]
  sidePartitionDirectories(): string[]
  isTurnInput(message: ChatPersistedMessageEnvelope): boolean
}
/** 产品持久化边界及读写回执。 */
export interface ChatStateStoreApi {
  getRevision(): number
  iterateSearchSessions(): AsyncIterable<HistorySearchSource>
  saveSession(sessionId: string, input: ChatSessionStateSaveSnapshot): Promise<StorageCommitReceipt>
  saveSessionSync(sessionId: string, input: ChatSessionStateSaveSnapshot): StorageCommitReceipt
  loadAllSessions(): Promise<ChatSessionStateDiskEntry[]>
  loadStartupSessionState(
    activeSessionId: Nullable<string>
  ): Promise<ChatStartupSessionStateResponse>
  deleteSession(sessionId: string): Promise<void>
  closeSessionWrites(sessionId: string): Promise<void>
  purgeOrphanSidePartitions(): Promise<number>
  loadOlderMessages(
    sessionId: string,
    beforeIndex: number,
    count: number,
    branchId?: LooseOptional<string>
  ): Promise<ChatLoadOlderMessagesResponse>
  loadWorkerThreadDetail(
    sessionId: string,
    threadId: string
  ): Promise<Nullable<Record<string, unknown>>>
  loadSessionMessages(sessionId: string): Promise<ChatPersistedMessageEnvelope[]>
  loadSessionMessage(
    sessionId: string,
    index: number
  ): Promise<Nullable<ChatPersistedMessageEnvelope>>
}

export class ChatStateStore implements ChatStateStoreApi {
  constructor(private readonly options: ChatStateStoreOptions) {
    this.chunks = new TimelineChunkFiles(options.paths)
  }
  private readonly sessionWrites = createSnapshotWriteQueue()
  private readonly workerThreads = new WorkerThreadFiles()
  private readonly chunks: TimelineChunkFiles
  private revision = 0

  /** 产品存储改动代次，供搜索缓存核对。 */
  public getRevision(): number {
    return this.revision
  }

  /** 顺序读取每个会话的完整活跃时间线，独立于启动尾窗。 */
  public async *iterateSearchSessions(): AsyncIterable<HistorySearchSource> {
    for (const dirName of this.listSessionStateDirectoryNames()) {
      const manifest = await this.loadManifestFromDir(
        getArchiveDirForMemberDirName(this.getSessionsBaseDir(), dirName)
      )
      if (!manifest) continue
      const timeline = resolveTimelineRef(manifest)
      yield {
        sessionId: manifest.sessionId,
        session: manifest.session,
        messages: timeline
          ? await this.chunks.loadMessageRange(manifest, timeline, 0, timeline.messageCount)
          : [],
      }
    }
  }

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
    const snapshot = structuredClone(input)
    try {
      const committed = await this.sessionWrites.run(sessionId.trim(), (batch) =>
        this.saveSessionNow(sessionId, snapshot, batch)
      )
      return committed
        ? { status: 'committed' }
        : { status: 'not-committed', reason: 'not-applied' }
    } finally {
      this.revision += 1
    }
  }

  private async saveSessionNow(
    sessionId: string,
    input: ChatSessionStateSaveSnapshot,
    batch: SnapshotWriteBatchApi
  ): Promise<boolean> {
    const parsed = parseSessionSaveInput(sessionId, input)
    if (!parsed) return false

    const dir = this.options.paths.getSessionArchivePath(sessionId)
    const manifestPath = getManifestPathInDir(dir)
    const manifest = await this.loadManifestFromPath(manifestPath, true)
    const timelineInputs = parsed.timelines
    if (shouldIgnoreDestructiveEmptySave(timelineInputs, manifest)) {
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

    const workerThreadsPath = getWorkerThreadsPathInDir(dir)
    const workerThreadSummariesChanged =
      hashJson(await this.workerThreads.loadWorkerThreadSummariesFromPath(workerThreadsPath)) !==
      hashJson(next.workerThreadSummaries)
    const workerThreadDetailsChanged =
      hashJson(await this.workerThreads.loadWorkerThreadDetailsFromDir(dir)) !==
      hashJson(next.workerThreads)
    const manifestChanged =
      manifestContentFingerprint(manifest) !== manifestContentFingerprint(next.manifest)
    if (!manifestChanged && !workerThreadSummariesChanged && !workerThreadDetailsChanged)
      return true

    await mkdir(getMessageChunkDir(dir), { recursive: true })
    if (manifestChanged) {
      await this.chunks.writeChangedChunks(dir, next, manifest, batch)
      await this.chunks.deleteUnreferencedTimelines(dir, next.manifest.timelines, batch)
      await batch.stageJson(manifestPath, next.manifest)
    }
    if (workerThreadSummariesChanged) {
      await this.workerThreads.writeWorkerThreadsFile(
        workerThreadsPath,
        sessionId,
        next.workerThreadSummaries,
        batch
      )
    }
    if (workerThreadDetailsChanged) {
      await this.workerThreads.writeWorkerThreadDetailFiles(
        dir,
        sessionId,
        next.workerThreads,
        batch
      )
    }
    return true
  }

  /** beforeunload 同步保存；逻辑同 {@link saveSession}，使用 sync IO。 */
  public saveSessionSync(
    sessionId: string,
    input: ChatSessionStateSaveSnapshot
  ): StorageCommitReceipt {
    try {
      const committed = this.sessionWrites.runSync(sessionId.trim(), () =>
        this.saveSessionSyncNow(sessionId, input)
      )
      return committed
        ? { status: 'committed' }
        : { status: 'not-committed', reason: 'not-applied' }
    } finally {
      this.revision += 1
    }
  }

  private saveSessionSyncNow(sessionId: string, input: ChatSessionStateSaveSnapshot): boolean {
    const parsed = parseSessionSaveInput(sessionId, input)
    if (!parsed) return false

    const dir = this.options.paths.getSessionArchivePath(sessionId)
    const manifestPath = getManifestPathInDir(dir)
    const manifest = this.loadManifestFromPathSync(manifestPath, true)
    const timelineInputs = parsed.timelines
    if (shouldIgnoreDestructiveEmptySave(timelineInputs, manifest)) {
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

    const workerThreadsPath = getWorkerThreadsPathInDir(dir)
    const workerThreadSummariesChanged =
      hashJson(this.workerThreads.loadWorkerThreadSummariesFromPathSync(workerThreadsPath)) !==
      hashJson(next.workerThreadSummaries)
    const workerThreadDetailsChanged =
      hashJson(this.workerThreads.loadWorkerThreadDetailsFromDirSync(dir)) !==
      hashJson(next.workerThreads)
    const manifestChanged =
      manifestContentFingerprint(manifest) !== manifestContentFingerprint(next.manifest)
    if (!manifestChanged && !workerThreadSummariesChanged && !workerThreadDetailsChanged)
      return true

    if (manifestChanged) {
      this.chunks.writeChangedChunksSync(dir, next, manifest)
      this.chunks.deleteUnreferencedTimelinesSync(dir, next.manifest.timelines)
      writeJsonFileAtomicallySync(manifestPath, next.manifest)
    }
    if (workerThreadSummariesChanged) {
      this.workerThreads.writeWorkerThreadsFileSync(
        workerThreadsPath,
        sessionId,
        next.workerThreadSummaries
      )
    }
    if (workerThreadDetailsChanged) {
      this.workerThreads.writeWorkerThreadDetailFilesSync(dir, sessionId, next.workerThreads)
    }
    return true
  }

  /**
   * 后台恢复用：扫描所有隐藏系统工作区，rehydrate 为 StoredChatSession JSON 字符串。
   * 每条 entry：最近窗口 messages（≤80 条全量，否则尾部 60 条 + messagePaging）。
   */
  public async loadAllSessions(): Promise<ChatSessionStateDiskEntry[]> {
    const entries = this.listSessionStateDirectoryNames()
    const sessionsBaseDir = this.getSessionsBaseDir()

    const results: ChatSessionStateDiskEntry[] = []

    await Promise.allSettled(
      entries.map(async (dirName) => {
        const archiveDir = getArchiveDirForMemberDirName(sessionsBaseDir, dirName)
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

  /** 删除会话及其旁分区，覆盖执行审计和历史镜像中可能残留的全文。 */
  public async deleteSession(sessionId: string): Promise<void> {
    this.revision += 1
    try {
      await this.closeSessionWrites(sessionId)
      const results = await Promise.allSettled([
        rm(this.options.paths.getMemberSessionPath(sessionId), { recursive: true, force: true }),
        ...this.options.sidePartitionPaths(sessionId).map((path) => rm(path, { force: true })),
      ])
      const failures = rejectedReasons(results)
      if (!isEmpty(failures)) throw new AggregateError(failures, 'Chat history deletion failed')
    } finally {
      this.revision += 1
    }
  }

  /** 删除协调先封闭各 store；在途准备排空后才允许移除共享的成员目录。 */
  public closeSessionWrites(sessionId: string): Promise<void> {
    return this.sessionWrites.close(sessionId.trim())
  }

  /**
   * 启动时收敛孤儿执行观测分区：`sessions/` 里已不存在的 sessionId 对应的记录一并清掉。
   *
   * 删除中途崩溃可能留下这些记录。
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
    for (const directory of this.options.sidePartitionDirectories()) {
      const names = await readdir(directory).catch((error: unknown) => {
        if (isMissingHistoryPath(error)) return [] as string[]
        throw error
      })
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
    const timeline = manifest ? resolveTimelineRef(manifest, branchId) : null
    if (!manifest || !timeline || timeline.messageCount <= 0)
      return { messages: [], loadedFromIndex: beforeIndex, hasMore: false }

    const targetEnd = Math.min(beforeIndex, timeline.messageCount)
    if (targetEnd <= 0) return { messages: [], loadedFromIndex: 0, hasMore: false }

    const naiveStart = Math.max(0, targetEnd - count)
    const messages = await this.chunks.loadMessageRange(manifest, timeline, naiveStart, targetEnd)
    let alignedOffset = 0
    for (let i = 0; i < messages.length; i += 1) {
      if (messages[i] && this.options.isTurnInput(messages[i])) {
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

    const dir = this.options.paths.getSessionArchivePath(sessionId)
    const detail = await this.workerThreads.loadWorkerThreadDetailFromPath(
      getWorkerThreadDetailPath(dir, normalizedThreadId)
    )
    if (detail) return detail

    const summary = (
      await this.workerThreads.loadWorkerThreadSummariesFromPath(getWorkerThreadsPathInDir(dir))
    ).find((thread) => readStringScalar(thread.threadId) === normalizedThreadId)
    if (summary) return summary

    return null
  }

  /** 加载活跃 timeline 的全部消息（索引构建、payload retrieve 用）。 */
  public async loadSessionMessages(sessionId: string): Promise<ChatPersistedMessageEnvelope[]> {
    const manifest = await this.loadManifest(sessionId)
    const timeline = manifest ? resolveTimelineRef(manifest) : null
    return manifest && timeline
      ? this.chunks.loadMessageRange(manifest, timeline, 0, timeline.messageCount)
      : []
  }

  /** 按活跃 timeline 全局 message index 读取单条消息，避免 payload retrieve 全量加载长会话。 */
  public async loadSessionMessage(
    sessionId: string,
    index: number
  ): Promise<Nullable<ChatPersistedMessageEnvelope>> {
    if (!Number.isSafeInteger(index) || index < 0) return null

    const manifest = await this.loadManifest(sessionId)
    const timeline = manifest ? resolveTimelineRef(manifest) : null
    if (!manifest || !timeline || index >= timeline.messageCount) return null

    const [message] = await this.chunks.loadMessageRange(manifest, timeline, index, index + 1)
    return toNullable(message)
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
      manifest: buildSessionManifest(args.session, timelines, Date.now()),
      timelines,
      workerThreads: args.workerThreads,
      workerThreadSummaries: createWorkerThreadSummaries(args.workerThreads),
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
      manifest: buildSessionManifest(args.session, timelines, Date.now()),
      timelines,
      workerThreads: args.workerThreads,
      workerThreadSummaries: createWorkerThreadSummaries(args.workerThreads),
    }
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
        ? mergeLoadedMessages(existingMessages, input.messages, loadedStart)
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

  /** 增量写 chunk：内容 hash 与旧 manifest 相同则 skip；写完清理 orphan chunk 文件。 */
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
              await this.chunks.loadMessageRange(manifest, timeline, 0, timeline.messageCount),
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
              this.chunks
                .loadChunkSync(manifest.sessionId, timeline.key, ref)
                .messages.map((message, offset) => ({
                  index: ref.start + offset,
                  message,
                }))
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
    sessionDir = this.options.paths.getSessionArchivePath(manifest.sessionId)
  ): Promise<Record<string, any>> {
    const activeWindow = await this.chunks.loadLatestTimelineWindow(
      manifest,
      resolveTimelineRef(manifest)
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
    const summaries = await this.workerThreads.loadWorkerThreadSummariesFromPath(
      getWorkerThreadsPathInDir(sessionDir)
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

  /** 展示读取报告损坏；写入前必须读懂现有索引，才能安全合并和裁剪消息。 */
  private async loadManifestFromPath(
    path: string,
    forSave = false
  ): Promise<Nullable<SessionManifest>> {
    let raw: string
    try {
      raw = await readFile(path, 'utf-8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      if (forSave) throw historyWriteError(path, error)
      Log.tag('ChatStateStore').error('failed to read session manifest', { path, error })
      return null
    }
    const manifest = this.normalizeManifest(raw)
    if (forSave && !manifest) throw historyWriteError(path)
    return manifest
  }

  private loadManifestFromPathSync(path: string, forSave = false): Nullable<SessionManifest> {
    let raw: string
    try {
      raw = readFileSync(path, 'utf-8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      if (forSave) throw historyWriteError(path, error)
      throw error
    }
    const manifest = this.normalizeManifest(raw)
    if (forSave && !manifest) throw historyWriteError(path)
    return manifest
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
                getArchiveDirForMemberDirName(sessionsBaseDir, entry.name),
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

  /** 校验 manifest schema version 与必填字段，归一化 timelines 数组。 */
  private normalizeManifest(raw: string): Nullable<SessionManifest> {
    try {
      return parseSessionManifest(raw)
    } catch (error) {
      Log.tag('ChatStateStore').warn('failed to parse session manifest', { error })
      return null
    }
  }

  /** 异步读取单个 chunk 文件。 */
  /** manifest.json 绝对路径（成员 archive/ 存档区内）。 */
  private getManifestPath(sessionId: string): string {
    return getManifestPathInDir(this.options.paths.getSessionArchivePath(sessionId))
  }

  /** 所有成员会话容器的父目录（loadAllSessions 扫描用）。 */
  private getSessionsBaseDir(): string {
    return this.options.paths.getChatSessionsPath()
  }
}
