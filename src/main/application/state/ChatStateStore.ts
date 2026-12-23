import { randomUUID } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { link, lstat, mkdir, readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type {
  ChatLoadOlderMessagesResponse,
  ChatPersistedMessageEnvelope,
  ChatSessionStateDiskEntry,
  ChatSessionStateSaveSnapshot,
  ChatStartupSessionStateResponse,
  FeatureCatalogChange,
} from '@velaros/ipc'
import type { ChatLoadWorkerThreadDetailResponse } from '@velaros/ipc/protocol'

import { isArray, isPresent, isRecord, isString, Log } from '@velaros-ai/velaros/core'

import { RemovedFeatureSelections } from '@shared/conversation/RemovedFeatureSelections'
import { userFacingError } from '@shared/UserFacingError'

import { describeCorruptedSession } from '../../domain/rules/CorruptedSession'
import { buildForkManifest } from '../../domain/rules/HistoryFork'
import {
  createMessagePayloadBlob,
  messagePayloadReferences,
  removeMessagePayloadRefs,
} from '../../domain/rules/HistoryPayloads'
import {
  buildSessionManifest,
  historySnapshotError,
  historyWriteError,
  manifestContentFingerprint,
  mergeLoadedMessages,
  parseSessionManifest,
  parseSessionSaveInput,
  resolveTimelineRef,
  shouldIgnoreDestructiveEmptySave,
} from '../../domain/rules/HistoryTimeline'
import type {
  HistorySearchSource,
  ParsedSessionSaveInput,
  SessionManifest,
  SessionSavePlan,
  StoredMessageEnvelope,
  StoredMessagePayloadBlob,
  StoredWorkerThreadDetailFile,
  WorkerThreadRef,
} from '../../domain/types/HistoryTypes'
import type { StorageCommitReceipt } from '../../domain/types/StorageTypes'
import { SnapshotWriteBatch } from '../../infrastructure/storage/SnapshotWriteBatch'
import { createSnapshotWriteQueue } from '../../infrastructure/storage/SnapshotWriteQueue'
import type { StoragePathServiceApi } from '../../infrastructure/storage/StoragePathService'
import {
  ChatSessionStateFileName,
  getArchiveDirForMemberDirName,
  getChunkPath,
  getManifestPathInDir,
  getMessageChunkDir,
  getMessagePayloadDir,
  getMessagePayloadPath,
  getWorkerThreadDetailPath,
  getWorkerThreadDetailsDir,
  hashHistoryBytes,
  hashJson,
  isMissingHistoryPath,
  ObjectHashPattern,
} from '../../utils/history'

import { MessagePayloadFiles } from './MessagePayloadFiles'
import { TimelineChunkFiles } from './TimelineChunkFiles'
import { WorkerThreadFiles } from './WorkerThreadFiles'

interface ChatStateStoreOptions {
  paths: Pick<
    StoragePathServiceApi,
    'getSessionArchivePath' | 'getSessionPath' | 'getChatSessionsPath'
  >
  isTurnInput(message: ChatPersistedMessageEnvelope): boolean
}

export interface ChatStateStoreApi {
  assertSessionWritable(sessionId: string): void
  applyFeatureChange(change: FeatureCatalogChange): Promise<void>
  unbindPerson(personId: string): Promise<void>
  getRevision(): number
  iterateSearchSessions(
    include: (sessionId: string, session: Record<string, unknown>) => boolean
  ): AsyncIterable<HistorySearchSource>
  saveSession(sessionId: string, input: ChatSessionStateSaveSnapshot): Promise<StorageCommitReceipt>
  saveSessionSync(sessionId: string, input: ChatSessionStateSaveSnapshot): StorageCommitReceipt
  forkSession(sessionId: string, messageId: string): Promise<ChatSessionStateDiskEntry>
  getForkMessageCount(sessionId: string): Promise<number>
  loadSession(sessionId: string): Promise<Nullable<ChatSessionStateDiskEntry>>
  loadAllSessions(): Promise<ChatSessionStateDiskEntry[]>
  loadStartupSessionState(
    activeSessionId: Nullable<string>
  ): Promise<ChatStartupSessionStateResponse>
  deleteSession(sessionId: string): Promise<void>
  closeSessionWrites(sessionId: string): Promise<void>
  loadOlderMessages(
    sessionId: string,
    beforeIndex: number,
    count: number,
    branchId?: LooseOptional<string>
  ): Promise<ChatLoadOlderMessagesResponse>
  loadWorkerThreadDetail(
    sessionId: string,
    threadId: string
  ): Promise<ChatLoadWorkerThreadDetailResponse>
}

/** 一个 manifest、一个读写 lane 和一次提交后的回收工作共同拥有会话的全部对象。 */
export class ChatStateStore implements ChatStateStoreApi {
  private readonly unidentifiedArchives = new Map<string, string>()
  private readonly damagedArchives = new Set<string>()
  private readonly sessionWrites = createSnapshotWriteQueue()
  private readonly workerThreads = new WorkerThreadFiles()
  private readonly payloads = new MessagePayloadFiles()
  private readonly chunks: TimelineChunkFiles
  private readonly removedFeatures = new RemovedFeatureSelections()
  // 成员 UUID 不复用，拒绝本进程内迟到的异步快照和退出同步写回旧绑定。
  private readonly removedPeople = new Set<string>()
  private revision = 0

  constructor(private readonly options: ChatStateStoreOptions) {
    this.chunks = new TimelineChunkFiles(options.paths)
  }

  public assertSessionWritable(sessionId: string): void {
    const dir = this.options.paths.getSessionArchivePath(sessionId)
    if (this.damagedArchives.has(dir) || this.unidentifiedArchives.has(sessionId))
      throw historyWriteError(dir)
  }

  public getRevision(): number {
    return this.revision
  }

  /** 搜索复制完整文本信封后即释放读域；不为索引加载图片载荷，也不把 lane 跨 yield 持有。 */
  public async *iterateSearchSessions(
    include: (sessionId: string, session: Record<string, unknown>) => boolean
  ): AsyncIterable<HistorySearchSource> {
    const base = this.options.paths.getChatSessionsPath()
    for (const name of this.listSessionStateDirectoryNames()) {
      const dir = getArchiveDirForMemberDirName(base, name)
      if (this.sessionWrites.isDeleted(dir)) continue
      const source = await this.sessionWrites
        .read(dir, async () => {
          const manifest = await this.loadManifestFromDirectory(dir)
          if (!manifest || !include(manifest.sessionId, manifest.session)) return null
          return {
            sessionId: manifest.sessionId,
            session: manifest.session,
            messages: removeMessagePayloadRefs(
              await this.chunks.loadMessageRange(
                manifest,
                manifest.timeline,
                0,
                manifest.timeline.messageCount
              )
            ),
          }
        })
        .catch((error: unknown) => {
          Log.tag('ChatStateStore').warn('搜索已跳过无法读取的会话。', { dir, error })
          return null
        })
      if (source) yield source
    }
  }

  public async applyFeatureChange(change: FeatureCatalogChange): Promise<void> {
    this.removedFeatures.record(change)
    if (change.kind === 'removed') await this.clearStoredBindings()
  }

  public async unbindPerson(personId: string): Promise<void> {
    this.removedPeople.add(personId)
    await this.clearStoredBindings()
  }

  /** 只发布匹配会话的清单，沿用原消息分片、工作线程、归档状态和排序时间。 */
  private async clearStoredBindings(): Promise<void> {
    const base = this.options.paths.getChatSessionsPath()
    // 不在主线程逐个同步探测归档文件，限制并行读写的清单数。
    const names = readSnapshotDirectory(base)
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
    const batchSize = 16
    for (let offset = 0; offset < names.length; offset += batchSize) {
      await Promise.all(
        names.slice(offset, offset + batchSize).map(async (name) => {
          const dir = getArchiveDirForMemberDirName(base, name)
          try {
            const changed = await this.sessionWrites.run(dir, async (batch, isCurrent) => {
              if (
                !(await lstat(dir)).isDirectory() ||
                !(await lstat(getManifestPathInDir(dir))).isFile()
              )
                return false
              if (this.damagedArchives.has(dir)) return false
              const manifest = await this.loadManifestFromDirectory(dir)
              if (!isCurrent() || !manifest || !this.clearRemovedBindings(manifest.session))
                return false
              await batch.stageJson(getManifestPathInDir(dir), manifest)
              return true
            })
            if (changed) this.revision += 1
          } catch (error) {
            if (!isMissingHistoryPath(error))
              Log.tag('ChatStateStore').warn('跳过无法更新绑定的会话，保留原件', { dir, error })
          }
        })
      )
    }
  }

  private clearRemovedBindings(session: Record<string, unknown>): boolean {
    let changed = false
    if (isString(session.personId) && this.removedPeople.has(session.personId)) {
      session.personId = null
      changed = true
    }
    // 仅处理输入框和排队草稿。历史消息、工具调用记录继续保留其原始身份。
    const composer = session.composer
    if (!this.removedFeatures.active || !isRecord(composer)) return changed
    const queue = composer.queue
    const drafts = isRecord(queue) && isArray(queue.drafts) ? queue.drafts : []
    for (const draft of [composer.draft, ...drafts]) {
      if (!isRecord(draft) || !isArray(draft.features)) continue
      const kept = draft.features.filter(
        (item) =>
          !isRecord(item) ||
          !isString(item.id) ||
          !isString(item.generation) ||
          !this.removedFeatures.removed(item.id, item.generation)
      )
      if (kept.length === draft.features.length) continue
      draft.features = kept
      changed = true
    }
    return changed
  }

  public async saveSession(
    sessionId: string,
    input: ChatSessionStateSaveSnapshot
  ): Promise<StorageCommitReceipt> {
    const parsed = parseSessionSaveInput(sessionId, structuredClone(input))
    try {
      const committed = await this.sessionWrites.run(
        this.options.paths.getSessionArchivePath(sessionId),
        async (batch, isCurrent) => {
          this.assertSessionWritable(sessionId)
          const existing = await this.loadManifest(sessionId)
          if (!isCurrent()) return false
          if (shouldIgnoreDestructiveEmptySave(parsed.timeline, existing)) return false
          const oldMessages =
            existing &&
            (parsed.timeline.messagePaging || existing.fork) &&
            existing.timeline.key === parsed.timeline.key
              ? await this.chunks.loadMessageRange(
                  existing,
                  existing.timeline,
                  0,
                  existing.timeline.messageCount
                )
              : []
          if (!isCurrent()) return false
          const retained = await this.loadRetainedWorkers(sessionId, parsed, existing)
          if (!isCurrent()) return false
          const plan = this.buildSavePlan(sessionId, parsed, existing, oldMessages, retained)
          const dir = this.options.paths.getSessionArchivePath(sessionId)
          await batch.prepareAll([
            this.payloads.prepare(dir, plan, batch),
            this.chunks.prepare(dir, plan, batch),
            this.workerThreads.prepare(dir, plan, batch),
          ])
          if (!isCurrent()) return false
          if (manifestContentFingerprint(existing) === manifestContentFingerprint(plan.manifest)) {
            if (!existing) throw historySnapshotError()
            plan.manifest = existing
            batch.confirmJson(getManifestPathInDir(dir), existing)
          } else {
            await batch.stageJson(getManifestPathInDir(dir), plan.manifest)
          }
          if (!isCurrent()) return false
          await batch.prepareReferences(dir, plan.references)
          if (!isCurrent()) return false
          batch.afterCommit(() => this.deferCleanup(sessionId, plan))
          return true
        }
      )
      return committed
        ? { status: 'committed' }
        : { status: 'not-committed', reason: 'not-applied' }
    } finally {
      this.revision += 1
    }
  }

  public saveSessionSync(
    sessionId: string,
    input: ChatSessionStateSaveSnapshot
  ): StorageCommitReceipt {
    const parsed = parseSessionSaveInput(sessionId, structuredClone(input))
    try {
      const committed = this.sessionWrites.runSync(
        this.options.paths.getSessionArchivePath(sessionId),
        () => {
          this.assertSessionWritable(sessionId)
          const existing = this.loadManifestSync(sessionId)
          if (shouldIgnoreDestructiveEmptySave(parsed.timeline, existing)) return false
          const oldMessages =
            existing &&
            (parsed.timeline.messagePaging || existing.fork) &&
            existing.timeline.key === parsed.timeline.key
              ? this.chunks.loadMessageRangeSync(
                  existing,
                  existing.timeline,
                  0,
                  existing.timeline.messageCount
                )
              : []
          const retained = new Map<string, StoredWorkerThreadDetailFile>()
          for (const ref of retainedWorkerRefs(existing, parsed)) {
            retained.set(
              ref.threadId,
              this.workerThreads.loadSync(
                this.options.paths.getSessionArchivePath(sessionId),
                sessionId,
                ref
              )
            )
          }
          const plan = this.buildSavePlan(sessionId, parsed, existing, oldMessages, retained)
          const dir = this.options.paths.getSessionArchivePath(sessionId)
          const batch = new SnapshotWriteBatch()
          try {
            this.payloads.prepareSync(dir, plan, batch)
            this.chunks.prepareSync(dir, plan, batch)
            this.workerThreads.prepareSync(dir, plan, batch)
            if (
              manifestContentFingerprint(existing) === manifestContentFingerprint(plan.manifest)
            ) {
              if (!existing) throw historySnapshotError()
              plan.manifest = existing
              batch.confirmJson(getManifestPathInDir(dir), existing)
            } else batch.stageJsonSync(getManifestPathInDir(dir), plan.manifest)
            batch.prepareReferencesSync(dir, plan.references)
            batch.afterCommit(() => this.deferCleanup(sessionId, plan))
            batch.commit()
            return true
          } finally {
            batch.dispose()
          }
        }
      )
      return committed
        ? { status: 'committed' }
        : { status: 'not-committed', reason: 'not-applied' }
    } finally {
      this.revision += 1
    }
  }

  public async forkSession(
    sessionId: string,
    messageId: string
  ): Promise<ChatSessionStateDiskEntry> {
    const sourceDir = this.options.paths.getSessionArchivePath(sessionId)
    const id = randomUUID()
    const dir = this.options.paths.getSessionArchivePath(id)
    let entry: Nullable<ChatSessionStateDiskEntry> = null
    try {
      const committed = await this.sessionWrites.run(dir, (batch) =>
        this.sessionWrites.read(sourceDir, async () => {
          const source = await this.loadManifest(sessionId)
          if (!source || isPresent(source.session.archivedAt))
            throw userFacingError('VALIDATION', '源会话不可用。', { key: 'chat.forkUnavailable' })
          const messages = await this.chunks.loadMessageRange(
            source,
            source.timeline,
            0,
            source.timeline.messageCount
          )
          const manifest = buildForkManifest(source, messages, id, messageId)
          const visible = messages.slice(0, manifest.timeline.messageCount)
          const inheritedDetails = await Promise.all(
            manifest.workerThreads.map((thread) =>
              this.workerThreads.load(sourceDir, sessionId, thread)
            )
          )
          const payloadHashes = new Set(
            messagePayloadReferences([
              ...visible,
              ...inheritedDetails.flatMap((detail) => detail.messages),
            ]).values()
          )
          const paths = [
            ...manifest.timeline.chunks.map((ref) =>
              getChunkPath('', ref.inherited?.key ?? manifest.timeline.key, ref.hash)
            ),
            ...manifest.workerThreads.map((thread) =>
              getWorkerThreadDetailPath('', thread.detailRef)
            ),
            ...[...payloadHashes].map((hash) => getMessagePayloadPath('', hash)),
          ]
          for (const path of paths) {
            const from = join(sourceDir, path)
            const to = join(dir, path)
            if (!(await lstat(from)).isFile()) throw historyWriteError(from)
            await mkdir(dirname(to), { recursive: true })
            await link(from, to)
          }
          await batch.prepareReferences(dir, new Set(paths.map((path) => join(dir, path))))
          entry = await this.readEntry(manifest, dir)
          await batch.stageJson(getManifestPathInDir(dir), manifest)
        })
      )
      if (!committed || !entry) throw historySnapshotError()
      return entry
    } catch (error) {
      // 发布屏障失败时清单可能已经可见，保留它实际引用的对象。
      try {
        if (!lstatSync(getManifestPathInDir(dir), { throwIfNoEntry: false }))
          await rm(dir, { recursive: true, force: true })
      } catch (cleanupError) {
        Log.tag('ChatStateStore').warn('保留创建分支时暂存的对象。', { id, error: cleanupError })
      }
      throw error
    } finally {
      this.revision += 1
    }
  }

  public getForkMessageCount(sessionId: string): Promise<number> {
    const dir = this.options.paths.getSessionArchivePath(sessionId)
    return this.sessionWrites.read(dir, async () => {
      const manifest = await this.loadManifest(sessionId)
      return manifest?.timeline.chunks.findLast((chunk) => chunk.inherited)?.end ?? 0
    })
  }

  public loadSession(sessionId: string): Promise<Nullable<ChatSessionStateDiskEntry>> {
    if (this.sessionWrites.isDeleted(this.options.paths.getSessionArchivePath(sessionId)))
      return Promise.resolve(null)
    return this.sessionWrites.read(
      this.options.paths.getSessionArchivePath(sessionId),
      async () => {
        const manifest = await this.loadManifest(sessionId)
        if (!manifest) return null
        return this.readEntry(manifest, this.options.paths.getSessionArchivePath(sessionId))
      }
    )
  }

  /** 每个会话独立恢复；损坏归档保留只读列表项和可核验的消息。 */
  public async loadAllSessions(): Promise<ChatSessionStateDiskEntry[]> {
    const base = this.options.paths.getChatSessionsPath()
    const results = await Promise.allSettled(
      this.listSessionStateDirectoryNames().map((name) => {
        const dir = getArchiveDirForMemberDirName(base, name)
        if (this.sessionWrites.isDeleted(dir)) return Promise.resolve(null)
        return this.sessionWrites.read(dir, async () => this.readVisibleEntry(dir))
      })
    )
    const entries: ChatSessionStateDiskEntry[] = []
    for (const result of results) {
      if (result.status === 'rejected')
        Log.tag('ChatStateStore').warn('已隐藏无法读取的会话。', { error: result.reason })
      else if (result.value) entries.push(result.value)
    }
    return entries
  }

  public async loadStartupSessionState(
    activeSessionId: Nullable<string>
  ): Promise<ChatStartupSessionStateResponse> {
    const sessionCount = this.listSessionStateDirectoryNames().length
    const directory = activeSessionId
      ? this.options.paths.getSessionArchivePath(activeSessionId)
      : null
    const activeEntry =
      activeSessionId && directory && !this.sessionWrites.isDeleted(directory)
        ? await this.sessionWrites.read(directory, async () => {
            const entry = await this.readVisibleEntry(directory)
            if (!entry || entry.corrupted) return null
            const session = JSON.parse(entry.data) as Record<string, unknown>
            return !isPresent(session.archivedAt) ? entry : null
          })
        : null
    return {
      activeEntry,
      sessionCount,
    }
  }

  public async deleteSession(sessionId: string): Promise<void> {
    this.revision += 1
    try {
      await this.closeSessionWrites(sessionId)
      const unidentified = this.unidentifiedArchives.get(sessionId)
      const dir = this.options.paths.getSessionArchivePath(sessionId)
      if (unidentified) {
        await this.sessionWrites.read(unidentified, async () => {
          const current = await this.readVisibleEntry(unidentified)
          if (!current?.corrupted || current.sessionId !== sessionId)
            throw historyWriteError(unidentified)
          await rm(unidentified, { recursive: true, force: true })
        })
        await this.sessionWrites.close(unidentified)
        this.sessionWrites.confirmDeleted(unidentified)
        this.damagedArchives.delete(unidentified)
      } else {
        await rm(this.options.paths.getSessionPath(sessionId), { recursive: true, force: true })
      }
      this.sessionWrites.confirmDeleted(dir)
      this.unidentifiedArchives.delete(sessionId)
      this.damagedArchives.delete(dir)
    } finally {
      this.revision += 1
    }
  }

  public closeSessionWrites(sessionId: string): Promise<void> {
    return this.sessionWrites.close(this.options.paths.getSessionArchivePath(sessionId))
  }

  public loadOlderMessages(
    sessionId: string,
    beforeIndex: number,
    count: number,
    branchId?: LooseOptional<string>
  ): Promise<ChatLoadOlderMessagesResponse> {
    if (this.sessionWrites.isDeleted(this.options.paths.getSessionArchivePath(sessionId)))
      return Promise.resolve({
        messages: [],
        loadedFromIndex: beforeIndex,
        hasMore: false,
        payloads: {},
      })
    return this.sessionWrites.read(
      this.options.paths.getSessionArchivePath(sessionId),
      async () => {
        const manifest = await this.loadManifest(sessionId)
        const timeline = manifest ? resolveTimelineRef(manifest, branchId) : null
        if (!manifest || !timeline || timeline.messageCount === 0)
          return { messages: [], loadedFromIndex: beforeIndex, hasMore: false, payloads: {} }
        const end = Math.min(beforeIndex, timeline.messageCount)
        if (end <= 0) return { messages: [], loadedFromIndex: 0, hasMore: false, payloads: {} }
        const start = Math.max(0, end - count)
        const messages = await this.chunks.loadMessageRange(manifest, timeline, start, end)
        const firstTurnInput = messages.findIndex((message) => this.options.isTurnInput(message))
        const offset = Math.max(0, firstTurnInput)
        const selected = messages.slice(offset)
        return {
          messages: removeMessagePayloadRefs(selected),
          loadedFromIndex: start + offset,
          hasMore: start + offset > 0,
          payloads: await this.payloads.load(
            this.options.paths.getSessionArchivePath(sessionId),
            selected
          ),
        }
      }
    )
  }

  public loadWorkerThreadDetail(
    sessionId: string,
    threadId: string
  ): Promise<ChatLoadWorkerThreadDetailResponse> {
    if (this.sessionWrites.isDeleted(this.options.paths.getSessionArchivePath(sessionId)))
      return Promise.resolve({ workerThread: null, payloads: {} })
    return this.sessionWrites.read(
      this.options.paths.getSessionArchivePath(sessionId),
      async () => {
        const manifest = await this.loadManifest(sessionId)
        const ref = manifest?.workerThreads.find((thread) => thread.threadId === threadId)
        if (!manifest || !ref) return { workerThread: null, payloads: {} }
        const dir = this.options.paths.getSessionArchivePath(sessionId)
        const detail = await this.workerThreads.load(dir, sessionId, ref)
        return {
          workerThread: {
            ...ref.summary,
            threadId: ref.threadId,
            messages: removeMessagePayloadRefs(detail.messages),
          },
          payloads: await this.payloads.load(dir, detail.messages),
        }
      }
    )
  }

  /** 调用方持有从根到载荷复制结束的同一读取 lane。 */
  private async readEntry(
    manifest: SessionManifest,
    dir: string
  ): Promise<ChatSessionStateDiskEntry> {
    const window = await this.chunks.loadLatestTimelineWindow(manifest)
    const payloads = await this.payloads.load(dir, window.messages)
    this.clearRemovedBindings(manifest.session)
    return {
      sessionId: manifest.sessionId,
      data: JSON.stringify({
        ...manifest.session,
        id: manifest.sessionId,
        ...(manifest.fork && { forkOrigin: manifest.fork }),
        messages: removeMessagePayloadRefs(window.messages),
        messagePaging: window.messagePaging,
        workerThreads: manifest.workerThreads.map((ref) => ({
          ...ref.summary,
          threadId: ref.threadId,
          messages: [],
        })),
      }),
      payloads,
    }
  }

  private async loadRetainedWorkers(
    sessionId: string,
    parsed: ParsedSessionSaveInput,
    existing: Nullable<SessionManifest>
  ): Promise<Map<string, StoredWorkerThreadDetailFile>> {
    const refs = retainedWorkerRefs(existing, parsed)
    const results = await Promise.allSettled(
      refs.map(
        async (ref) =>
          [
            ref.threadId,
            await this.workerThreads.load(
              this.options.paths.getSessionArchivePath(sessionId),
              sessionId,
              ref
            ),
          ] as const
      )
    )
    const retained = new Map<string, StoredWorkerThreadDetailFile>()
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason
      retained.set(...result.value)
    }
    return retained
  }

  private buildSavePlan(
    sessionId: string,
    parsed: ParsedSessionSaveInput,
    existing: Nullable<SessionManifest>,
    previousMessages: StoredMessageEnvelope[],
    retained: Map<string, StoredWorkerThreadDetailFile>
  ): SessionSavePlan {
    const dir = this.options.paths.getSessionArchivePath(sessionId)
    const payloads = new Map<string, StoredMessagePayloadBlob>()
    const byMessage = new Map<string, string>()
    for (const [id, payload] of parsed.payloads) {
      const blob = createMessagePayloadBlob(payload)
      const hash = hashJson(blob)
      payloads.set(hash, blob)
      byMessage.set(id, hash)
    }
    const attach = (message: ChatPersistedMessageEnvelope): StoredMessageEnvelope => {
      const hash = byMessage.get(message.id)
      return hash ? { ...message, payloadRef: hash } : { ...message }
    }
    const incoming = parsed.timeline.messages.map(attach)
    const paging = parsed.timeline.messagePaging
    if (paging && paging.loadedFromIndex > previousMessages.length) throw historySnapshotError()
    const prefixCount = existing?.timeline.chunks.findLast((chunk) => chunk.inherited)?.end ?? 0
    const loadedFrom = paging?.loadedFromIndex ?? 0
    const localStart = Math.max(prefixCount, loadedFrom)
    if (prefixCount > previousMessages.length) throw historySnapshotError()
    const messages =
      paging || prefixCount
        ? mergeLoadedMessages(previousMessages, incoming.slice(localStart - loadedFrom), localStart)
        : incoming
    const workerDetails = new Map<string, StoredWorkerThreadDetailFile>()
    const workers = existing?.workerThreads.filter((thread) => thread.sourceSessionId) ?? []
    const allMessages = [...messages]
    const frozenThreads = new Set(workers.map((thread) => thread.threadId))
    for (const worker of workers) {
      const detail = retained.get(worker.threadId)
      if (!detail) throw historySnapshotError()
      allMessages.push(...detail.messages)
    }
    for (const thread of parsed.workerThreads) {
      if (frozenThreads.has(thread.threadId)) continue
      const { threadId, messages: threadMessages, ...summary } = thread
      const retainedDetail = retained.get(threadId)
      let detailRef: string
      if (retainedDetail) {
        const previous = existing?.workerThreads.find((entry) => entry.threadId === threadId)
        if (!previous) throw historySnapshotError()
        detailRef = previous.detailRef
        allMessages.push(...retainedDetail.messages)
      } else {
        const detail: StoredWorkerThreadDetailFile = {
          version: 2,
          sessionId,
          threadId,
          messages: threadMessages.map(attach),
        }
        detailRef = hashJson(detail)
        workerDetails.set(threadId, detail)
        allMessages.push(...detail.messages)
      }
      workers.push({ threadId, summary, detailRef })
    }
    const { forkOrigin: _forkOrigin, ...session } = parsed.session
    if (existing?.fork && parsed.timeline.key !== existing.timeline.key)
      throw historySnapshotError()
    this.clearRemovedBindings(session)
    const manifest = buildSessionManifest(
      session,
      parsed.timeline.key,
      messages,
      workers,
      Date.now(),
      existing
    )
    const references = new Set<string>(
      manifest.timeline.chunks.map((ref) =>
        getChunkPath(dir, ref.inherited?.key ?? manifest.timeline.key, ref.hash)
      )
    )
    for (const worker of workers) references.add(getWorkerThreadDetailPath(dir, worker.detailRef))
    for (const hash of messagePayloadReferences(allMessages).values())
      references.add(getMessagePayloadPath(dir, hash))
    for (const hash of payloads.keys())
      if (!references.has(getMessagePayloadPath(dir, hash))) payloads.delete(hash)
    return { manifest, messages, workerDetails, payloads, references }
  }

  /** 回收属于最近成功根；rename 后屏障失败可能已改变盘面，必须逐字节身份 fence 才可删。 */
  private deferCleanup(sessionId: string, plan: SessionSavePlan): void {
    const dir = this.options.paths.getSessionArchivePath(sessionId)
    const identity = hashJson(plan.manifest)
    this.sessionWrites.deferCleanup(this.options.paths.getSessionArchivePath(sessionId), () => {
      try {
        if (hashHistoryBytes(readFileSync(getManifestPathInDir(dir))) !== identity) return
        sweepSnapshotObjects(getMessagePayloadDir(dir), plan.references)
        sweepSnapshotObjects(getWorkerThreadDetailsDir(dir), plan.references)
        const root = getMessageChunkDir(dir)
        for (const entry of readSnapshotDirectory(root)) {
          if (entry.isDirectory() && ObjectHashPattern.test(entry.name))
            sweepSnapshotObjects(join(root, entry.name), plan.references)
        }
      } catch (error) {
        Log.tag('ChatStateStore').warn('会话提交后保留未回收对象。', { sessionId, error })
      }
    })
  }

  private loadManifest(sessionId: string): Promise<Nullable<SessionManifest>> {
    return this.loadManifestFromDirectory(this.options.paths.getSessionArchivePath(sessionId))
  }

  private async readVisibleEntry(directory: string): Promise<Nullable<ChatSessionStateDiskEntry>> {
    let manifest: Nullable<SessionManifest> = null
    try {
      manifest = await this.loadManifestFromDirectory(directory)
      const entry = manifest ? await this.readEntry(manifest, directory) : null
      this.damagedArchives.delete(directory)
      return entry
    } catch (error) {
      this.damagedArchives.add(directory)
      Log.tag('ChatStateStore').warn('会话归档不可用，保留原件。', { directory, error })
      let raw: unknown = manifest
      if (!manifest) {
        try {
          raw = JSON.parse(await readFile(getManifestPathInDir(directory), 'utf8'))
        } catch (summaryError) {
          if (!(summaryError instanceof SyntaxError)) throw summaryError
          Log.tag('ChatStateStore').warn('会话摘要无法读取。', { directory, error: summaryError })
        }
      }
      const summary = describeCorruptedSession(
        raw,
        (id) => this.options.paths.getSessionArchivePath(id) === directory
      )
      if (!summary) {
        const id =
          [...this.unidentifiedArchives].find(([, dir]) => dir === directory)?.[0] ??
          `damaged-archive-${randomUUID()}`
        this.unidentifiedArchives.set(id, directory)
        return { sessionId: id, corrupted: true, data: JSON.stringify({ id }), payloads: {} }
      }
      if (manifest) {
        const messages = await this.chunks.readIntactPage(manifest)
        summary.data = JSON.stringify({ ...JSON.parse(summary.data), messages })
      }
      return summary
    }
  }

  private async loadManifestFromDirectory(directory: string): Promise<Nullable<SessionManifest>> {
    const path = getManifestPathInDir(directory)
    try {
      const manifest = parseSessionManifest(await readFile(path))
      if (this.options.paths.getSessionArchivePath(manifest.sessionId) !== directory)
        throw historyWriteError(path)
      return manifest
    } catch (error) {
      if (isMissingHistoryPath(error)) return null
      throw historyWriteError(path, error)
    }
  }

  private loadManifestSync(sessionId: string): Nullable<SessionManifest> {
    const path = getManifestPathInDir(this.options.paths.getSessionArchivePath(sessionId))
    try {
      const manifest = parseSessionManifest(readFileSync(path))
      if (manifest.sessionId !== sessionId) throw historyWriteError(path)
      return manifest
    } catch (error) {
      if (isMissingHistoryPath(error)) return null
      throw historyWriteError(path, error)
    }
  }

  private listSessionStateDirectoryNames(): string[] {
    const base = this.options.paths.getChatSessionsPath()
    return readSnapshotDirectory(base)
      .filter((entry) => {
        if (!entry.isDirectory()) return false
        const path = join(getArchiveDirForMemberDirName(base, entry.name), ChatSessionStateFileName)
        try {
          lstatSync(path)
          return true
        } catch (error) {
          if (isMissingHistoryPath(error)) return false
          Log.tag('ChatStateStore').warn('会话索引不可读，已隐藏。', { path, error })
          return false
        }
      })
      .map((entry) => entry.name)
  }
}

function retainedWorkerRefs(
  manifest: Nullable<SessionManifest>,
  parsed: ParsedSessionSaveInput
): WorkerThreadRef[] {
  const unloaded = new Set(
    parsed.workerThreads
      .filter((thread) => thread.messages.length === 0)
      .map((thread) => thread.threadId)
  )
  return (
    manifest?.workerThreads.filter((ref) => ref.sourceSessionId || unloaded.has(ref.threadId)) ?? []
  )
}

/** 仅 ENOENT 表示尚未创建；读盘和回收复用同一明确 IO 边界。 */
function readSnapshotDirectory(directory: string) {
  try {
    return readdirSync(directory, { withFileTypes: true })
  } catch (error) {
    if (isMissingHistoryPath(error)) return []
    throw error
  }
}

/** 只回收此 owner 管理的 hash JSON 普通文件，不删未知文件或追随目录链接。 */
function sweepSnapshotObjects(directory: string, references: ReadonlySet<string>): void {
  for (const entry of readSnapshotDirectory(directory)) {
    const path = join(directory, entry.name)
    if (
      entry.isFile() &&
      entry.name.endsWith('.json') &&
      ObjectHashPattern.test(entry.name.slice(0, -5)) &&
      !references.has(path)
    )
      rmSync(path)
  }
}
