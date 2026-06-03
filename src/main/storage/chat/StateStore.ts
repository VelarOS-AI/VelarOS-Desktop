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
} from '@velaros/core/types'
import {
  writeJsonFileAtomically,
  writeJsonFileAtomicallySync,
} from '@velaros/core/utils/FilePersistence'
import { asRecord, readStringScalar } from '@velaros/core/utils/unknownJsonRecord'

import { storagePathService } from '../core/PathService'

const ChatSessionStateFileName = 'manifest-v3.json'
const SessionStateSchemaVersion = 3
const MessageChunkSchemaVersion = 1
const MessageChunkSize = 64
const MessageChunkDirectoryName = 'messages'

interface MessageChunkRef {
  id: string
  start: number
  end: number
  count: number
  hash: string
}

interface MessageTimelineRef {
  key: string
  messageCount: number
  chunks: MessageChunkRef[]
}

interface SessionManifestV3 {
  version: typeof SessionStateSchemaVersion
  savedAt: number
  sessionId: string
  activeTimelineKey: string
  chunkSize: typeof MessageChunkSize
  timelines: MessageTimelineRef[]
  /** StoredChatSession without the message array. */
  session: Record<string, any>
}

interface StoredMessageChunk {
  version: typeof MessageChunkSchemaVersion
  sessionId: string
  timelineKey: string
  chunkId: string
  start: number
  end: number
  messages: ChatMessage[]
}

interface StoredSessionContextSnapshot {
  contextView: Nullable<ChatSessionContextView>
  evidenceLedger: ChatContextEvidenceRecord[]
}

interface SessionSavePlan {
  manifest: SessionManifestV3
  timelines: Map<string, ChatMessage[]>
}

interface TimelineSaveInput {
  key: string
  messages: ChatMessage[]
  loadedStart: number
  totalCount: Nullable<number>
  partial: boolean
}

interface TimelineWindow {
  messages: ChatMessage[]
  messagePaging: Nullable<{ loadedFromIndex: number; totalCount: number }>
}

interface ParsedSessionSaveInput {
  session: Record<string, any>
  timelines: Nullable<TimelineSaveInput[]>
}

interface EvidenceLedgerCandidate {
  id?: any
}

/**
 * Session 状态 v3：manifest + message chunks。
 *
 * 旧的 chat-state-v1.json 被视为废弃格式，不再读取。manifest 只保存轻量 session
 * 元数据；活动分支、归档分支和 headSnapshot 都按固定大小 chunk 存在
 * messages/<timeline-hash>/*.json。renderer 通过 saveSessionState 传入已拆分的
 * metadata + timeline windows；旧的完整 StoredChatSession 字符串仅作为兜底入口。
 */
class ChatStateStore {
  public async saveSession(
    sessionId: string,
    input: string | ChatSessionStateSaveSnapshot
  ): Promise<void> {
    const parsed = this.parseSessionSaveInput(sessionId, input)
    if (!parsed) {
      return
    }

    const dir = storagePathService.getSessionWorkspaceDir(sessionId)
    const manifest = await this.loadManifest(sessionId)
    const timelineInputs = parsed.timelines ?? this.collectTimelineSaveInputs(parsed.session)
    if (this.shouldIgnoreDestructiveEmptySave(timelineInputs, manifest)) {
      Log.tag('ChatStateStore').warn('ignored empty session snapshot over existing messages', {
        sessionId,
      })
      return
    }
    const next = await this.buildNextSavePlan({
      dir,
      existing: manifest,
      session: parsed.session,
      timelineInputs,
    })

    if (this.manifestContentFingerprint(manifest) === this.manifestContentFingerprint(next.manifest)) {
      return
    }

    await mkdir(this.getMessageChunkDir(dir), { recursive: true })
    await this.writeChangedChunks(dir, next)
    await this.deleteUnreferencedTimelines(dir, next.manifest.timelines)
    await writeJsonFileAtomically(this.getManifestPath(sessionId), next.manifest)
  }

  public saveSessionSync(sessionId: string, input: string | ChatSessionStateSaveSnapshot): void {
    const parsed = this.parseSessionSaveInput(sessionId, input)
    if (!parsed) {
      return
    }

    const dir = storagePathService.getSessionWorkspaceDir(sessionId)
    const manifest = this.loadManifestSync(sessionId)
    const timelineInputs = parsed.timelines ?? this.collectTimelineSaveInputs(parsed.session)
    if (this.shouldIgnoreDestructiveEmptySave(timelineInputs, manifest)) {
      Log.tag('ChatStateStore').warn('ignored empty session snapshot over existing messages', {
        sessionId,
      })
      return
    }
    const next = this.buildNextSavePlanSync({
      dir,
      existing: manifest,
      session: parsed.session,
      timelineInputs,
    })

    if (this.manifestContentFingerprint(manifest) === this.manifestContentFingerprint(next.manifest)) {
      return
    }

    this.writeChangedChunksSync(dir, next)
    this.deleteUnreferencedTimelinesSync(dir, next.manifest.timelines)
    writeJsonFileAtomicallySync(this.getManifestPath(sessionId), next.manifest)
  }

  public async loadAllSessions(): Promise<ChatSessionStateDiskEntry[]> {
    const sessionsBaseDir = this.getSessionsBaseDir()
    if (!existsSync(sessionsBaseDir)) return []

    let entries: string[]
    try {
      entries = readdirSync(sessionsBaseDir, { withFileTypes: true })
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

    const results: ChatSessionStateDiskEntry[] = []

    await Promise.allSettled(
      entries.map(async (dirName) => {
        const manifest = await this.loadManifestFromDir(join(sessionsBaseDir, dirName))
        if (!manifest) return

        try {
          const session = await this.rehydrateSessionForRenderer(manifest)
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

  public async deleteSession(sessionId: string): Promise<void> {
    await rm(storagePathService.getSessionWorkspaceDir(sessionId), { recursive: true, force: true })
  }

  public async loadOlderMessages(
    sessionId: string,
    beforeIndex: number,
    count: number,
    branchId?: LooseOptional<string>
  ): Promise<ChatLoadOlderMessagesResponse> {
    const manifest = await this.loadManifest(sessionId)
    const timeline = manifest ? this.resolveTimelineRef(manifest, branchId) : null
    if (!manifest || !timeline || timeline.messageCount <= 0) {
      return { messages: [], loadedFromIndex: beforeIndex, hasMore: false }
    }

    const targetEnd = Math.min(beforeIndex, timeline.messageCount)
    if (targetEnd <= 0) {
      return { messages: [], loadedFromIndex: 0, hasMore: false }
    }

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

  public async loadSessionMessages(sessionId: string): Promise<ChatMessage[]> {
    const manifest = await this.loadManifest(sessionId)
    const timeline = manifest ? this.resolveTimelineRef(manifest) : null
    return manifest && timeline
      ? this.loadMessageRange(manifest, timeline, 0, timeline.messageCount)
      : []
  }

  public async loadSessionContextSnapshot(sessionId: string): Promise<StoredSessionContextSnapshot> {
    const manifest = await this.loadManifest(sessionId)
    const runtime = manifest?.session.runtime && isObject(manifest.session.runtime)
      ? manifest.session.runtime as Record<string, unknown>
      : null
    const evidenceLedger = isArray(runtime?.evidenceLedger)
      ? runtime.evidenceLedger.filter((item: unknown): item is ChatContextEvidenceRecord =>
          !!item && isObject(item) && isString((item as EvidenceLedgerCandidate).id)
        )
      : []
    const contextView = manifest?.session.contextView && isObject(manifest.session.contextView)
      ? manifest.session.contextView as ChatSessionContextView
      : null

    return {
      contextView,
      evidenceLedger,
    }
  }

  private parseSessionSaveInput(
    sessionId: string,
    input: string | ChatSessionStateSaveSnapshot
  ): Nullable<ParsedSessionSaveInput> {
    if (isString(input)) {
      try {
        const session = JSON.parse(input)
        if (!session || !isObject(session)) {
          return null
        }
        return {
          session: this.withSessionId(session as Record<string, any>, sessionId),
          timelines: null,
        }
      } catch (error) {
        Log.tag('ChatStateStore').error('failed to parse session state for save', { error, sessionId })
        return null
      }
    }

    if (!input || input.version !== SessionStateSchemaVersion || !isObject(input.session)) {
      return null
    }

    return {
      session: this.withSessionId(input.session as Record<string, any>, sessionId),
      timelines: isArray(input.timelines)
        ? input.timelines.flatMap((timeline) => this.normalizeTimelineSaveInput(timeline))
        : [],
    }
  }

  private withSessionId(session: Record<string, any>, sessionId: string): Record<string, any> {
    return {
      ...session,
      id: readStringScalar((session as { id?: unknown }).id) ?? sessionId,
    }
  }

  private normalizeTimelineSaveInput(value: ChatSessionStateTimelineSnapshot): TimelineSaveInput[] {
    if (!value || !isString(value.key) || value.key.isBlank) {
      return []
    }
    const paging = this.normalizeMessagePaging(value.messagePaging)
    return [{
      key: value.key,
      messages: this.normalizeMessages(value.messages),
      loadedStart: paging?.loadedFromIndex ?? 0,
      totalCount: paging?.totalCount ?? null,
      partial: !!paging,
    }]
  }

  private async buildNextSavePlan(args: {
    dir: string
    existing: Nullable<SessionManifestV3>
    session: Record<string, any>
    timelineInputs: TimelineSaveInput[]
  }): Promise<SessionSavePlan> {
    const existingTimelines = args.existing
      ? await this.loadTimelineMessagesForManifest(args.existing)
      : new Map<string, ChatMessage[]>()
    const timelines = this.buildNextTimelineMessages(
      args.timelineInputs,
      existingTimelines,
      args.existing
    )
    return {
      manifest: this.buildManifest(args.session, timelines),
      timelines,
    }
  }

  private buildNextSavePlanSync(args: {
    dir: string
    existing: Nullable<SessionManifestV3>
    session: Record<string, any>
    timelineInputs: TimelineSaveInput[]
  }): SessionSavePlan {
    const existingTimelines = args.existing
      ? this.loadTimelineMessagesForManifestSync(args.existing)
      : new Map<string, ChatMessage[]>()
    const timelines = this.buildNextTimelineMessages(
      args.timelineInputs,
      existingTimelines,
      args.existing
    )
    return {
      manifest: this.buildManifest(args.session, timelines),
      timelines,
    }
  }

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

  private buildNextTimelineMessages(
    inputs: TimelineSaveInput[],
    existing: Map<string, ChatMessage[]>,
    manifest: Nullable<SessionManifestV3>
  ): Map<string, ChatMessage[]> {
    const timelines = new Map<string, ChatMessage[]>()
    for (const input of inputs) {
      const existingMessages = existing.get(input.key)
      const existingCount = manifest?.timelines.find((timeline) => timeline.key === input.key)?.messageCount ?? 0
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

  private shouldIgnoreDestructiveEmptySave(
    inputs: TimelineSaveInput[],
    existing: Nullable<SessionManifestV3>
  ): boolean {
    const existingMessageCount =
      existing?.timelines.reduce((total, timeline) => total + timeline.messageCount, 0) ?? 0
    if (existingMessageCount <= 0) {
      return false
    }

    return !inputs.some((input) => input.messages.length > 0)
  }

  private collectTimelineSaveInputs(session: Record<string, any>): TimelineSaveInput[] {
    const activeBranchId = this.resolveActiveBranchId(session)
    const activeTimelineKey = this.branchTimelineKey(activeBranchId)
    const inputs = new Map<string, TimelineSaveInput>()

    const add = (key: string, state: Record<string, any>): void => {
      inputs.set(key, this.createTimelineSaveInput(key, state.messages, state.messagePaging))
    }

    add(activeTimelineKey, session)
    this.addHeadSnapshotTimelineInput(
      inputs,
      this.headTimelineKey(activeTimelineKey),
      asRecord(session.headSnapshot)
    )

    const branches = isArray(session.branches) ? session.branches : []
    for (const branch of branches) {
      const branchRecord = asRecord(branch)
      const branchId = readStringScalar(branchRecord?.id)
      const state = asRecord(branchRecord?.state)
      if (!branchId || !state) {
        continue
      }

      const branchTimelineKey = this.branchTimelineKey(branchId)
      add(branchTimelineKey, state)
      this.addHeadSnapshotTimelineInput(
        inputs,
        this.headTimelineKey(branchTimelineKey),
        asRecord(state.headSnapshot)
      )
    }

    return Array.from(inputs.values())
  }

  private addHeadSnapshotTimelineInput(
    inputs: Map<string, TimelineSaveInput>,
    key: string,
    headSnapshot: Nullable<Record<string, unknown>>
  ): void {
    if (!headSnapshot || !isArray(headSnapshot.messages)) {
      return
    }
    inputs.set(key, this.createTimelineSaveInput(key, headSnapshot.messages, headSnapshot.messagePaging))
  }

  private createTimelineSaveInput(
    key: string,
    messagesValue: unknown,
    pagingValue: unknown
  ): TimelineSaveInput {
    const messages = this.normalizeMessages(messagesValue)
    const paging = this.normalizeMessagePaging(pagingValue)
    return {
      key,
      messages,
      loadedStart: paging?.loadedFromIndex ?? 0,
      totalCount: paging?.totalCount ?? null,
      partial: !!paging,
    }
  }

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
      messages: [],
      messagePaging: null,
      executionGraph: null,
      workerThreads: [],
    }
  }

  private stripMessagesFromBranches(value: unknown): unknown {
    if (!isArray(value)) {
      return value
    }
    return value.map((branch) => {
      const record = asRecord(branch)
      const state = asRecord(record?.state)
      if (!record || !state) {
        return branch
      }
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

  private stripMessagesFromHeadSnapshot(value: unknown): unknown {
    const record = asRecord(value)
    if (!record) {
      return value
    }
    return {
      ...record,
      messages: [],
      messagePaging: null,
    }
  }

  private normalizeMessagePaging(
    value: unknown
  ): Nullable<{ loadedFromIndex: number; totalCount: number }> {
    const paging = asRecord(value)
    const loadedFromIndex = numberOrNull(paging?.loadedFromIndex)
    const totalCount = numberOrNull(paging?.totalCount)
    if (!isPresent(loadedFromIndex) || !isPresent(totalCount)) {
      return null
    }
    const normalizedLoadedFromIndex = Math.max(0, Math.floor(loadedFromIndex))
    const normalizedTotalCount = Math.max(0, Math.floor(totalCount))
    return normalizedLoadedFromIndex > 0 && normalizedTotalCount >= normalizedLoadedFromIndex
      ? {
          loadedFromIndex: normalizedLoadedFromIndex,
          totalCount: normalizedTotalCount,
        }
      : null
  }

  private normalizeMessages(value: unknown): ChatMessage[] {
    return isArray(value) ? (value.filter((item) => !!item && isObject(item)) as ChatMessage[]) : []
  }

  private async writeChangedChunks(dir: string, plan: SessionSavePlan): Promise<void> {
    for (const timeline of plan.manifest.timelines) {
      const messagesForTimeline = plan.timelines.get(timeline.key) ?? []
      for (const ref of timeline.chunks) {
        const chunkPath = this.getChunkPath(dir, timeline.key, ref.id)
        const existing = await this.readChunkFile(chunkPath).catch(() => null)
        const messages = messagesForTimeline.slice(ref.start, ref.end)
        if (existing && this.hashJson(existing.messages) === this.hashJson(messages)) {
          continue
        }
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

  private writeChangedChunksSync(dir: string, plan: SessionSavePlan): void {
    for (const timeline of plan.manifest.timelines) {
      const messagesForTimeline = plan.timelines.get(timeline.key) ?? []
      for (const ref of timeline.chunks) {
        const chunkPath = this.getChunkPath(dir, timeline.key, ref.id)
        const existing = this.readChunkFileSync(chunkPath)
        const messages = messagesForTimeline.slice(ref.start, ref.end)
        if (existing && this.hashJson(existing.messages) === this.hashJson(messages)) {
          continue
        }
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

  private async loadLatestTimelineWindow(
    manifest: SessionManifestV3,
    timeline: Nullable<MessageTimelineRef>
  ): Promise<TimelineWindow> {
    if (!timeline || timeline.messageCount <= 0) {
      return { messages: [], messagePaging: null }
    }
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

  private async loadTimelineMessagesForManifest(
    manifest: SessionManifestV3
  ): Promise<Map<string, ChatMessage[]>> {
    const entries = await Promise.all(
      manifest.timelines.map(async (timeline) => [
        timeline.key,
        await this.loadMessageRange(manifest, timeline, 0, timeline.messageCount),
      ] as const)
    )
    return new Map(entries)
  }

  private loadTimelineMessagesForManifestSync(manifest: SessionManifestV3): Map<string, ChatMessage[]> {
    return new Map(
      manifest.timelines.map((timeline) => [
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

  private async rehydrateSessionForRenderer(manifest: SessionManifestV3): Promise<Record<string, any>> {
    const activeWindow = await this.loadLatestTimelineWindow(
      manifest,
      this.resolveTimelineRef(manifest)
    )
    const session = await this.rehydrateNestedTimelineWindows(manifest, manifest.session)
    return {
      ...session,
      id: manifest.sessionId,
      messages: activeWindow.messages,
      messagePaging: activeWindow.messagePaging,
    }
  }

  private async rehydrateNestedTimelineWindows(
    manifest: SessionManifestV3,
    session: Record<string, any>
  ): Promise<Record<string, any>> {
    const activeBranchId = this.resolveActiveBranchId(session)
    const activeTimelineKey = this.branchTimelineKey(activeBranchId)
    const [headSnapshot, branches] = await Promise.all([
      this.rehydrateHeadSnapshot(manifest, session.headSnapshot, this.headTimelineKey(activeTimelineKey)),
      this.rehydrateBranches(manifest, session.branches),
    ])
    return {
      ...session,
      branches,
      headSnapshot,
    }
  }

  private async rehydrateBranches(
    manifest: SessionManifestV3,
    branchesValue: unknown
  ): Promise<unknown> {
    if (!isArray(branchesValue)) {
      return branchesValue
    }
    return Promise.all(
      branchesValue.map(async (branch) => {
        const record = asRecord(branch)
        const branchId = readStringScalar(record?.id)
        const state = asRecord(record?.state)
        if (!record || !branchId || !state) {
          return branch
        }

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

  private async rehydrateHeadSnapshot(
    manifest: SessionManifestV3,
    headSnapshotValue: unknown,
    timelineKey: string
  ): Promise<unknown> {
    const headSnapshot = asRecord(headSnapshotValue)
    if (!headSnapshot) {
      return headSnapshotValue
    }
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

  private async loadManifest(sessionId: string): Promise<Nullable<SessionManifestV3>> {
    return this.loadManifestFromPath(this.getManifestPath(sessionId))
  }

  private async loadManifestFromDir(sessionDir: string): Promise<Nullable<SessionManifestV3>> {
    return this.loadManifestFromPath(join(sessionDir, ChatSessionStateFileName))
  }

  private async loadManifestFromPath(path: string): Promise<Nullable<SessionManifestV3>> {
    const raw = await readFile(path, 'utf-8').catch(() => null)
    return raw ? this.normalizeManifest(raw) : null
  }

  private loadManifestSync(sessionId: string): Nullable<SessionManifestV3> {
    const path = this.getManifestPath(sessionId)
    if (!existsSync(path)) {
      return null
    }
    return this.normalizeManifest(readFileSync(path, 'utf-8'))
  }

  private normalizeManifest(raw: string): Nullable<SessionManifestV3> {
    try {
      const parsed = JSON.parse(raw) as Partial<SessionManifestV3>
      if (
        parsed.version !== SessionStateSchemaVersion ||
        !isString(parsed.sessionId) ||
        !isString(parsed.activeTimelineKey) ||
        !isArray(parsed.timelines) ||
        !parsed.session ||
        !isObject(parsed.session)
      ) {
        return null
      }

      return {
        version: SessionStateSchemaVersion,
        savedAt: isNumber(parsed.savedAt) ? parsed.savedAt : 0,
        sessionId: parsed.sessionId,
        activeTimelineKey: parsed.activeTimelineKey,
        chunkSize: MessageChunkSize,
        timelines: parsed.timelines.flatMap((timeline) => this.normalizeTimelineRef(timeline)),
        session: parsed.session as Record<string, any>,
      }
    } catch {
      return null
    }
  }

  private normalizeTimelineRef(value: any): MessageTimelineRef[] {
    const record = asRecord(value)
    if (
      !record ||
      !isString(record.key) ||
      !isNumber(record.messageCount) ||
      !isArray(record.chunks)
    ) {
      return []
    }
    return [{
      key: record.key,
      messageCount: Math.max(0, Math.floor(record.messageCount)),
      chunks: record.chunks.flatMap((chunk) => this.normalizeChunkRef(chunk)),
    }]
  }

  private normalizeChunkRef(value: any): MessageChunkRef[] {
    const record = asRecord(value)
    if (
      !record ||
      !isString(record.id) ||
      !isNumber(record.start) ||
      !isNumber(record.end) ||
      !isNumber(record.count) ||
      !isString(record.hash)
    ) {
      return []
    }
    return [{
      id: record.id,
      start: record.start,
      end: record.end,
      count: record.count,
      hash: record.hash,
    }]
  }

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
    return this.readChunkFile(chunkPath)
  }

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
    } catch {
      return null
    }
  }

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

  private deleteUnreferencedChunksSync(sessionDir: string, timeline: MessageTimelineRef): void {
    const chunkDir = this.getTimelineChunkDir(sessionDir, timeline.key)
    const referenced = new Set(timeline.chunks.map((ref) => `${ref.id}.json`))
    if (!existsSync(chunkDir)) {
      return
    }

    for (const name of readdirSync(chunkDir)) {
      if (name.endsWith('.json') && !referenced.has(name)) {
        rmSync(join(chunkDir, name), { force: true })
      }
    }
  }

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

  private deleteUnreferencedTimelinesSync(sessionDir: string, timelines: MessageTimelineRef[]): void {
    const root = this.getMessageChunkDir(sessionDir)
    if (!existsSync(root)) {
      return
    }
    const referenced = new Set(timelines.map((timeline) => this.timelineDirectoryName(timeline.key)))
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() && !referenced.has(entry.name)) {
        rmSync(join(root, entry.name), { recursive: true, force: true })
      }
    }
  }

  private manifestContentFingerprint(manifest: Nullable<SessionManifestV3>): string {
    if (!manifest) {
      return ''
    }
    return this.hashJson({
      sessionId: manifest.sessionId,
      activeTimelineKey: manifest.activeTimelineKey,
      timelines: manifest.timelines,
      session: manifest.session,
    })
  }

  private hashJson(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex')
  }

  private createChunkId(start: number): string {
    return String(start).padStart(8, '0')
  }

  private resolveActiveBranchId(session: Record<string, any>): string {
    const activeBranchId = readStringScalar(session.activeBranchId)
    if (activeBranchId) {
      return activeBranchId
    }
    const branches = isArray(session.branches) ? session.branches : []
    for (const branch of branches) {
      const branchId = readStringScalar(asRecord(branch)?.id)
      if (branchId) {
        return branchId
      }
    }
    return 'active'
  }

  private resolveTimelineRef(
    manifest: SessionManifestV3,
    branchId?: LooseOptional<string>
  ): Nullable<MessageTimelineRef> {
    if (branchId && !branchId.isBlank) {
      return this.resolveTimelineRefByKey(manifest, this.branchTimelineKey(branchId))
    }
    return this.resolveTimelineRefByKey(manifest, manifest.activeTimelineKey)
      ?? manifest.timelines[0]
      ?? null
  }

  private resolveTimelineRefByKey(
    manifest: SessionManifestV3,
    key: string
  ): Nullable<MessageTimelineRef> {
    return manifest.timelines.find((timeline) => timeline.key === key) ?? null
  }

  private branchTimelineKey(branchId: string): string {
    return `branch:${branchId}`
  }

  private headTimelineKey(parentTimelineKey: string): string {
    return `${parentTimelineKey}:head`
  }

  private timelineDirectoryName(timelineKey: string): string {
    return this.hashJson(timelineKey)
  }

  private getManifestPath(sessionId: string): string {
    return join(storagePathService.getSessionWorkspaceDir(sessionId), ChatSessionStateFileName)
  }

  private getMessageChunkDir(sessionDir: string): string {
    return join(sessionDir, MessageChunkDirectoryName)
  }

  private getTimelineChunkDir(sessionDir: string, timelineKey: string): string {
    return join(this.getMessageChunkDir(sessionDir), this.timelineDirectoryName(timelineKey))
  }

  private getChunkPath(sessionDir: string, timelineKey: string, chunkId: string): string {
    return join(this.getTimelineChunkDir(sessionDir, timelineKey), `${chunkId}.json`)
  }

  private getSessionsBaseDir(): string {
    return join(storagePathService.getRootDir(), StoragePaths.SESSION_WORKSPACE_DIR)
  }
}

export {
  ChatSessionStateFileName,
  ChatStateStore,
  MessageChunkDirectoryName,
  MessageChunkSize,
}
