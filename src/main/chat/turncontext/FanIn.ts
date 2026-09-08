import { createHash } from 'node:crypto'

import { formatTurnContextOmittedNote } from '@velaros-ai/agent'
import type {
  ContextDeltaReceipt,
  TurnContextAnchor,
  TurnContextCursorVector,
  TurnContextDelta,
  TurnContextDeltaSource,
  TurnContextSourceId,
} from '@velaros-ai/agent/protocol'
import { isFalse, isPresent, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { TurnContextPeekSnapshot } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  TurnContextAttachDeltaCap,
  TurnContextSourcesBySpace,
} from '@shared/capabilities/DesktopTurnContextPolicy'

interface SourcePreferencesPort {
  readPreferences(sessionId: string): { pausedSourceIds?: string[]; recall?: boolean }
  setSourcePaused(sessionId: string, sourceId: string, paused: boolean): void
}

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
  private readonly usedSourcesBySession = new Map<
    string,
    Array<{ sourceId: string; label: string }>
  >()
  private readonly cursorsBySession = new Map<string, TurnContextCursorVector>()

  /**
   * @param onCommitted cursor 前进后的通知端口（装配注入）。
   *
   * 没有它，renderer 的快照缓存只在 **append** 时才失效——一次消费掉全部 delta 之后不再有任何
   * 新写入，composer 手上那份含已冻结 delta 的旧快照就一直挂着，下一条消息把同一批 delta 第二次
   * 冻进历史（模型于是看到"后台任务 X 又完成了一次"），chips 也发完不消失（审计 U13）。
   */
  public constructor(
    private readonly onCommitted?: (sessionId: string) => void,
    private readonly preferences?: SourcePreferencesPort
  ) {}

  public setSourcePaused(
    sessionId: string,
    space: WorkspaceSpaceKind,
    sourceId: string,
    paused: boolean
  ): TurnContextPeekSnapshot {
    if (!this.sources.has(sourceId) || !TurnContextSourcesBySpace[space].includes(sourceId))
      throw new AppError('VALIDATION', 'Unknown context source')
    if (!this.preferences) throw new AppError('UNAVAILABLE', 'Context preferences are unavailable')
    this.preferences.setSourcePaused(sessionId, sourceId, paused)
    // 恢复时从来源当前状态继续，暂停期间的事件不作补发。
    const result = this.sources
      .get(sourceId)!
      .peekCached({ sessionId, afterSeq: 0, generation: null })
    this.commit(sessionId, { [sourceId]: { generation: result.generation, seq: result.tailSeq } })
    this.onCommitted?.(sessionId)
    return this.peek(sessionId, space)
  }

  public acceptTurn(sessionId: string, receipt?: Nullable<ContextDeltaReceipt>): void {
    this.usedSourcesBySession.set(sessionId, [])
    if (receipt) {
      const includedIds = new Set(receipt.includedDeltaIds)
      const deltas = Object.keys(receipt.observedThrough).flatMap((sourceId) => {
        const source = this.sources.get(sourceId)
        const result = source?.peekCached({ sessionId, afterSeq: 0, generation: null })
        return [
          ...(result?.deltas.filter((delta) => includedIds.has(delta.id)) ?? []),
          ...(result?.anchors.length ? [{ sourceId, label: sourceId }] : []),
        ]
      })
      this.commit(sessionId, receipt.observedThrough, deltas)
    }
    this.onCommitted?.(sessionId)
  }

  private isSourcePaused(sessionId: string, sourceId: string): boolean {
    const preference = this.preferences?.readPreferences(sessionId)
    return (
      !!preference?.pausedSourceIds?.includes(sourceId) ||
      (sourceId === 'memory.recall' && preference?.recall === false)
    )
  }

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
      if (this.isSourcePaused(sessionId, sourceId)) continue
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
      sources: TurnContextSourcesBySpace[space]
        .filter((sourceId) => this.sources.has(sourceId))
        .map((sourceId) => ({ sourceId, paused: this.isSourcePaused(sessionId, sourceId) })),
      usedSources: this.usedSourcesBySession.get(sessionId) ?? [],
    }
  }

  /** accept 后调用；单次同步调用即原子。忽略未注册 source 的条目（防陈旧 receipt 注入）。 */
  public commit(
    sessionId: string,
    observedThrough: TurnContextCursorVector,
    included: readonly Pick<TurnContextDelta, 'sourceId' | 'label'>[] = []
  ): void {
    const used = this.usedSourcesBySession.get(sessionId) ?? []
    for (const item of included) {
      if (this.isSourcePaused(sessionId, item.sourceId)) continue
      // 仅向界面提供模型专用来源的简短标签，不复制记忆正文 summaryText。
      const label = item.label.slice(0, 100)
      if (!used.some((existing) => existing.sourceId === item.sourceId && existing.label === label))
        used.push({ sourceId: item.sourceId, label })
    }
    this.usedSourcesBySession.set(sessionId, used.slice(-64))
    const cursor = this.cursorsBySession.get(sessionId) ?? {}
    let advanced = false

    for (const [sourceId, next] of Object.entries(observedThrough) as Array<
      [TurnContextSourceId, NonNullable<TurnContextCursorVector[TurnContextSourceId]>]
    >) {
      if (!this.sources.has(sourceId)) continue

      const existing = cursor[sourceId]
      const merged =
        existing && existing.generation === next.generation
          ? { generation: next.generation, seq: Math.max(existing.seq, next.seq) }
          : { generation: next.generation, seq: next.seq }
      if (!existing || existing.generation !== merged.generation || existing.seq !== merged.seq)
        advanced = true
      cursor[sourceId] = merged
    }

    this.cursorsBySession.set(sessionId, cursor)
    // 真的前进了才通知：幂等重放同一份 receipt 不该反复惊动 renderer。
    if (advanced || included.length > 0) this.onCommitted?.(sessionId)
  }

  public clearSession(sessionId: string): void {
    this.cursorsBySession.delete(sessionId)
    this.usedSourcesBySession.delete(sessionId)
  }
}

function hashAnchors(anchors: readonly TurnContextAnchor[]): string {
  const hash = createHash('sha256')
  for (const anchor of anchors) hash.update(`${anchor.sourceId}\0${anchor.key}\0${anchor.text}\0`)
  return hash.digest('hex').slice(0, 16)
}
