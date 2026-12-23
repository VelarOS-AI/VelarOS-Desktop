import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { Log } from '@velaros-ai/velaros/core'

import {
  createMessageChunk,
  historyWriteError,
  parseMessageChunk,
} from '../../domain/rules/HistoryTimeline'
import type {
  MessageChunkRef,
  MessageTimelineRef,
  SessionManifest,
  SessionSavePlan,
  StoredMessageChunk,
  StoredMessageEnvelope,
  TimelineWindow,
} from '../../domain/types/HistoryTypes'
import type { SnapshotWriteBatchApi } from '../../infrastructure/storage/SnapshotWriteBatch'
import type { StoragePathServiceApi } from '../../infrastructure/storage/StoragePathService'
import { getChunkPath } from '../../utils/history'

/** 分片只准备和读取不可变对象，根与回收由 ChatStateStore 持有。 */
export class TimelineChunkFiles {
  constructor(private readonly paths: Pick<StoragePathServiceApi, 'getSessionArchivePath'>) {}

  public async prepare(
    dir: string,
    plan: SessionSavePlan,
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    await batch.prepareAll(
      plan.manifest.timeline.chunks
        .filter((ref) => !ref.inherited)
        .map((ref) =>
          batch.stageImmutable(
            getChunkPath(dir, plan.manifest.timeline.key, ref.hash),
            createMessageChunk(
              plan.manifest.sessionId,
              plan.manifest.timeline.key,
              ref.start,
              plan.messages.slice(ref.start, ref.end)
            )
          )
        )
    )
  }

  public prepareSync(dir: string, plan: SessionSavePlan, batch: SnapshotWriteBatchApi): void {
    for (const ref of plan.manifest.timeline.chunks.filter((chunk) => !chunk.inherited))
      batch.stageImmutableSync(
        getChunkPath(dir, plan.manifest.timeline.key, ref.hash),
        createMessageChunk(
          plan.manifest.sessionId,
          plan.manifest.timeline.key,
          ref.start,
          plan.messages.slice(ref.start, ref.end)
        )
      )
  }

  public async loadLatestTimelineWindow(manifest: SessionManifest): Promise<TimelineWindow> {
    const timeline = manifest.timeline
    const start = timeline.messageCount <= 80 ? 0 : Math.max(0, timeline.messageCount - 60)
    return {
      messages: await this.loadMessageRange(manifest, timeline, start, timeline.messageCount),
      messagePaging:
        start > 0 ? { loadedFromIndex: start, totalCount: timeline.messageCount } : null,
    }
  }

  /** 只在归档已判定损坏时使用；按现行清单验证每个分片，取仍可读的最近一页。 */
  public async readIntactPage(manifest: SessionManifest): Promise<StoredMessageEnvelope[]> {
    const messages: StoredMessageEnvelope[] = []
    for (const ref of [...manifest.timeline.chunks].reverse()) {
      try {
        const path = this.chunkPath(manifest.sessionId, manifest.timeline.key, ref)
        const chunk = this.parseChunk(
          await readFile(path),
          manifest.sessionId,
          manifest.timeline.key,
          ref
        )
        messages.unshift(...chunk.messages.slice(-(60 - messages.length)))
        if (messages.length >= 60) break
      } catch (error) {
        Log.tag('ChatStateStore').debug('只读恢复跳过无法验证的消息分片。', {
          sessionId: manifest.sessionId,
          start: ref.start,
          error,
        })
      }
    }
    return messages
  }

  public async loadMessageRange(
    manifest: SessionManifest,
    timeline: MessageTimelineRef,
    start: number,
    end: number
  ): Promise<StoredMessageEnvelope[]> {
    const refs = timeline.chunks.filter((chunk) => chunk.end > start && chunk.start < end)
    const results = await Promise.allSettled(
      refs.map(async (ref) => {
        const path = this.chunkPath(manifest.sessionId, timeline.key, ref)
        try {
          return this.parseChunk(await readFile(path), manifest.sessionId, timeline.key, ref)
        } catch (error) {
          throw historyWriteError(path, error)
        }
      })
    )
    const chunks: StoredMessageChunk[] = []
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason
      chunks.push(result.value)
    }
    return chunks.flatMap((chunk) =>
      chunk.messages.slice(
        Math.max(0, start - chunk.start),
        Math.min(chunk.messages.length, end - chunk.start)
      )
    )
  }

  public loadMessageRangeSync(
    manifest: SessionManifest,
    timeline: MessageTimelineRef,
    start: number,
    end: number
  ): StoredMessageEnvelope[] {
    return timeline.chunks
      .filter((chunk) => chunk.end > start && chunk.start < end)
      .flatMap((ref) => {
        const chunk = this.loadChunkSync(manifest.sessionId, timeline.key, ref)
        return chunk.messages.slice(
          Math.max(0, start - chunk.start),
          Math.min(chunk.messages.length, end - chunk.start)
        )
      })
  }

  public loadChunkSync(
    sessionId: string,
    timelineKey: string,
    ref: MessageChunkRef
  ): StoredMessageChunk {
    const path = this.chunkPath(sessionId, timelineKey, ref)
    try {
      return this.parseChunk(readFileSync(path), sessionId, timelineKey, ref)
    } catch (error) {
      throw historyWriteError(path, error)
    }
  }

  private chunkPath(sessionId: string, key: string, ref: MessageChunkRef): string {
    return getChunkPath(
      this.paths.getSessionArchivePath(sessionId),
      ref.inherited?.key ?? key,
      ref.hash
    )
  }

  private parseChunk(
    raw: Uint8Array,
    sessionId: string,
    key: string,
    ref: MessageChunkRef
  ): StoredMessageChunk {
    const source = ref.inherited
    const chunk = parseMessageChunk(raw, source?.sessionId ?? sessionId, source?.key ?? key, {
      ...ref,
      end: source?.end ?? ref.end,
    })
    return { ...chunk, end: ref.end, messages: chunk.messages.slice(0, ref.end - ref.start) }
  }
}
