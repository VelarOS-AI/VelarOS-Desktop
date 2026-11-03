import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { ChatPersistedMessageEnvelope } from '@velaros/ipc'

import { isString, Log } from '@velaros-ai/velaros/core'
import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

import { findExistingChunkRef, normalizeMessages } from '../../domain/rules/HistoryTimeline'
import type {
  MessageChunkRef,
  MessageTimelineRef,
  SessionManifest,
  SessionSavePlan,
  StoredMessageChunk,
  TimelineWindow,
} from '../../domain/types/HistoryTypes'
import type { SnapshotWriteBatchApi } from '../../infrastructure/storage/SnapshotWriteBatch'
import type { StoragePathServiceApi } from '../../infrastructure/storage/StoragePathService'
import {
  getChunkPath,
  getMessageChunkDir,
  getTimelineChunkDir,
  hashJson,
  isMissingHistoryPath,
  MessageChunkSchemaVersion,
  unreferencedJsonFiles,
} from '../../utils/history'

/** timeline chunk 的增量提交、区间读取和孤儿清理由同一所有者维护。 */
export class TimelineChunkFiles {
  constructor(private readonly paths: Pick<StoragePathServiceApi, 'getSessionArchivePath'>) {}

  public async writeChangedChunks(
    dir: string,
    plan: SessionSavePlan,
    existing: Nullable<SessionManifest>,
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    for (const timeline of plan.manifest.timelines) {
      const messagesForTimeline = plan.timelines.get(timeline.key) ?? []
      for (const ref of timeline.chunks) {
        if (findExistingChunkRef(existing, timeline.key, ref)?.hash === ref.hash) {
          continue
        }
        const chunkPath = getChunkPath(dir, timeline.key, ref.id)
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
  public writeChangedChunksSync(
    dir: string,
    plan: SessionSavePlan,
    existing: Nullable<SessionManifest>
  ): void {
    for (const timeline of plan.manifest.timelines) {
      const messagesForTimeline = plan.timelines.get(timeline.key) ?? []
      for (const ref of timeline.chunks) {
        if (findExistingChunkRef(existing, timeline.key, ref)?.hash === ref.hash) {
          continue
        }
        const chunkPath = getChunkPath(dir, timeline.key, ref.id)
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

  /**
   * 为 renderer 加载 timeline 尾部窗口：≤80 条全量，否则尾部 60 条 + messagePaging。
   * loadAllSessions / rehydrate 共用此策略。
   */
  public async loadLatestTimelineWindow(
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
  public async loadMessageRange(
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

  private async loadChunk(
    sessionId: string,
    timelineKey: string,
    ref: MessageChunkRef
  ): Promise<StoredMessageChunk> {
    const chunkPath = getChunkPath(this.paths.getSessionArchivePath(sessionId), timelineKey, ref.id)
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
  public loadChunkSync(
    sessionId: string,
    timelineKey: string,
    ref: MessageChunkRef
  ): StoredMessageChunk {
    const chunkPath = getChunkPath(this.paths.getSessionArchivePath(sessionId), timelineKey, ref.id)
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
      messages: normalizeMessages(parsed.messages),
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
        messages: normalizeMessages(parsed.messages),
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
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    const chunkDir = getTimelineChunkDir(sessionDir, timeline.key)
    const referenced = new Set(timeline.chunks.map((ref) => `${ref.id}.json`))
    const names = await readdir(chunkDir).catch((error: unknown) => {
      if (isMissingHistoryPath(error)) return []
      throw error
    })
    for (const name of unreferencedJsonFiles(names, referenced)) batch.remove(join(chunkDir, name))
  }

  /** {@link deleteUnreferencedChunks} 同步版。 */
  private deleteUnreferencedChunksSync(sessionDir: string, timeline: MessageTimelineRef): void {
    const chunkDir = getTimelineChunkDir(sessionDir, timeline.key)
    const referenced = new Set(timeline.chunks.map((ref) => `${ref.id}.json`))
    if (!existsSync(chunkDir)) return

    for (const name of unreferencedJsonFiles(readdirSync(chunkDir), referenced))
      rmSync(join(chunkDir, name), { force: true })
  }

  /** 删除 messages/ 下 manifest 未引用的 orphan timeline 子目录。 */
  public async deleteUnreferencedTimelines(
    sessionDir: string,
    timelines: MessageTimelineRef[],
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    const root = getMessageChunkDir(sessionDir)
    const referenced = new Set(timelines.map((timeline) => hashJson(timeline.key)))
    const names = await readdir(root, { withFileTypes: true }).catch((error: unknown) => {
      if (isMissingHistoryPath(error)) return []
      throw error
    })
    await Promise.all(
      names
        .filter((entry) => entry.isDirectory() && !referenced.has(entry.name))
        .map((entry) => batch.remove(join(root, entry.name), true))
    )
  }

  /** {@link deleteUnreferencedTimelines} 同步版。 */
  public deleteUnreferencedTimelinesSync(
    sessionDir: string,
    timelines: MessageTimelineRef[]
  ): void {
    const root = getMessageChunkDir(sessionDir)
    if (!existsSync(root)) return
    const referenced = new Set(timelines.map((timeline) => hashJson(timeline.key)))
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() && !referenced.has(entry.name)) {
        rmSync(join(root, entry.name), { recursive: true, force: true })
      }
    }
  }
}
