import { createHash } from 'node:crypto'

import { isFalse, isPresent, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type {
  TurnContextAnchor,
  TurnContextCursorVector,
  TurnContextDelta,
  TurnContextDeltaSource,
  TurnContextSourceId,
} from '@velaros-ai/core/types'
import { formatTurnContextOmittedNote } from '@velaros-ai/core/utils/TurnContextFormat'

import type { TurnContextPeekSnapshot } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  TurnContextAttachDeltaCap,
  TurnContextSourcesBySpace,
} from '@shared/capabilities/DesktopTurnContextPolicy'

/**
 * 环境回合上下文 fan-in：唯一的聚合与 cursor 权威。
 *
 * - 各领域 owner 保留自己的 Store；这里只注册薄 source adapter。
 * - peek 纯内存、同步、无副作用（不动 cursor）；两个投递点（pre-send / mid-run）共用。
 * - commit 整向量单次调用内原子应用；同 source 同 generation 取 max seq（幂等），
 *   generation 不同直接替换（重启重基底）。
 */
export class ChatTurnContextFanIn {
  private readonly sources = new Map<TurnContextSourceId, TurnContextDeltaSource>()
  private readonly cursorsBySession = new Map<string, TurnContextCursorVector>()

  public register(source: TurnContextDeltaSource): void {
    if (this.sources.has(source.id))
      throw new AppError('CONFLICT', `回合上下文来源已注册：${source.id}`)
    this.sources.set(source.id, source)
  }

  public peek(
    sessionId: string,
    space: WorkspaceSpaceKind,
    options: { includeModelOnly?: boolean } = {}
  ): TurnContextPeekSnapshot {
    const cursor = this.cursorsBySession.get(sessionId) ?? {}
    const observedThrough: TurnContextCursorVector = {}
    const merged: TurnContextDelta[] = []
    const anchors: TurnContextAnchor[] = []
    const overflowNotes: string[] = []

    for (const sourceId of TurnContextSourcesBySpace[space]) {
      const source = this.sources.get(sourceId)
      if (!source || !source.scopes.includes(space)) continue
      if (isFalse(source.rendererVisible) && !options.includeModelOnly) continue

      const sourceCursor = cursor[sourceId]
      const result = source.peekCached({
        sessionId,
        afterSeq: sourceCursor?.seq ?? 0,
        generation: toNullable(sourceCursor?.generation),
      })

      observedThrough[sourceId] = { generation: result.generation, seq: result.tailSeq }

      const gapCount =
        sourceCursor &&
        sourceCursor.generation === result.generation &&
        isPresent(result.droppedBeforeSeq)
          ? result.droppedBeforeSeq - sourceCursor.seq - 1
          : 0
      if (gapCount > 0) overflowNotes.push(formatTurnContextOmittedNote(gapCount))

      merged.push(...result.deltas)
      anchors.push(...result.anchors)
    }

    merged.sort(
      (a, b) => a.occurredAt - b.occurredAt || a.sourceId.localeCompare(b.sourceId) || a.seq - b.seq
    )
    anchors.sort((a, b) => a.sourceId.localeCompare(b.sourceId) || a.key.localeCompare(b.key))

    let deltas = merged
    if (merged.length > TurnContextAttachDeltaCap) {
      overflowNotes.push(formatTurnContextOmittedNote(merged.length - TurnContextAttachDeltaCap))
      deltas = merged.slice(merged.length - TurnContextAttachDeltaCap)
    }

    return {
      sessionId,
      space,
      capturedAt: Date.now(),
      observedThrough,
      deltas,
      anchors,
      anchorsHash: hashAnchors(anchors),
      overflowNotes,
    }
  }

  /** accept 后调用；单次同步调用即原子。忽略未注册 source 的条目（防陈旧 receipt 注入）。 */
  public commit(sessionId: string, observedThrough: TurnContextCursorVector): void {
    const cursor = this.cursorsBySession.get(sessionId) ?? {}

    for (const [sourceId, next] of Object.entries(observedThrough) as Array<
      [TurnContextSourceId, NonNullable<TurnContextCursorVector[TurnContextSourceId]>]
    >) {
      if (!this.sources.has(sourceId)) continue

      const existing = cursor[sourceId]
      cursor[sourceId] =
        existing && existing.generation === next.generation
          ? { generation: next.generation, seq: Math.max(existing.seq, next.seq) }
          : { generation: next.generation, seq: next.seq }
    }

    this.cursorsBySession.set(sessionId, cursor)
  }

  public clearSession(sessionId: string): void {
    this.cursorsBySession.delete(sessionId)
  }
}

function hashAnchors(anchors: readonly TurnContextAnchor[]): string {
  const hash = createHash('sha256')
  for (const anchor of anchors) hash.update(`${anchor.sourceId}\0${anchor.key}\0${anchor.text}\0`)
  return hash.digest('hex').slice(0, 16)
}
