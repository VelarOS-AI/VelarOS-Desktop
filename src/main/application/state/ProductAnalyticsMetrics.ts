import type { ChatSessionStateSaveSnapshot } from '@velaros/ipc'

import {
  cloneSnapshot,
  emptySessionSummary,
  emptySnapshot,
  mergeCounterDeltas,
  mergeModelDeltas,
  positiveDelta,
  subtractSnapshot,
  summarizeSnapshot,
} from '../../domain/rules/AnalyticsRules'
import type {
  DesktopProductAnalyticsMetricsSnapshot,
  SessionSummary,
} from '../../domain/types/AnalyticsTypes'

/** 产品统计实例只保存当前进程的待提交增量。 */
export interface ProductAnalyticsMetricsApi {
  markSessionLoaded(sessionId: string): void
  recordSessionSnapshot(
    sessionId: string,
    snapshot: ChatSessionStateSaveSnapshot,
    isNew: boolean
  ): void
  recordActiveSeconds(seconds: number): void
  capture(): DesktopProductAnalyticsMetricsSnapshot
  commit(snapshot: DesktopProductAnalyticsMetricsSnapshot): void
  discardPending(): void
}

class ProductAnalyticsMetrics implements ProductAnalyticsMetricsApi {
  readonly #existingSessions = new Set<string>()
  readonly #sessionSummaries = new Map<string, SessionSummary>()
  #currentWorkspacePath: Nullable<string> = null
  #pending = emptySnapshot()

  public markSessionLoaded(sessionId: string): void {
    this.#existingSessions.add(sessionId)
  }

  public recordSessionSnapshot(
    sessionId: string,
    snapshot: ChatSessionStateSaveSnapshot,
    isNew: boolean
  ): void {
    const current = summarizeSnapshot(snapshot)
    const previous = this.#sessionSummaries.get(sessionId)
    this.#sessionSummaries.set(sessionId, current)
    if (current.workspacePath) this.#currentWorkspacePath = current.workspacePath
    if (!previous && (this.#existingSessions.has(sessionId) || !isNew)) return

    const baseline = previous ?? emptySessionSummary(current.workspacePath)
    const conversationDelta = previous ? 0 : 1
    const toolCallDelta = positiveDelta(current.toolCalls, baseline.toolCalls)
    this.#pending.conversationCount += conversationDelta
    this.#pending.toolCallCount += toolCallDelta
    this.#pending.toolSuccessCount += positiveDelta(current.toolSuccesses, baseline.toolSuccesses)
    this.#pending.toolFailureCount += positiveDelta(current.toolFailures, baseline.toolFailures)
    this.#pending.inputTokens += positiveDelta(current.inputTokens, baseline.inputTokens)
    this.#pending.outputTokens += positiveDelta(current.outputTokens, baseline.outputTokens)
    this.#pending.peakContextWindowPercent = Math.max(
      this.#pending.peakContextWindowPercent,
      current.peakContextWindowPercent
    )
    mergeModelDeltas(this.#pending.models, current.models, baseline.models)
    mergeCounterDeltas(this.#pending.counters, current.counters, baseline.counters)

    if (current.workspacePath) {
      const workspace = this.#pending.workspaces.get(current.workspacePath) ?? {
        activeSeconds: 0,
        conversationCount: 0,
        toolCallCount: 0,
      }
      workspace.conversationCount += conversationDelta
      workspace.toolCallCount += toolCallDelta
      this.#pending.workspaces.set(current.workspacePath, workspace)
    }
  }

  public recordActiveSeconds(seconds: number): void {
    if (!this.#currentWorkspacePath || seconds < 1) return
    const workspace = this.#pending.workspaces.get(this.#currentWorkspacePath) ?? {
      activeSeconds: 0,
      conversationCount: 0,
      toolCallCount: 0,
    }
    workspace.activeSeconds += seconds
    this.#pending.workspaces.set(this.#currentWorkspacePath, workspace)
  }

  public capture(): DesktopProductAnalyticsMetricsSnapshot {
    return cloneSnapshot(this.#pending)
  }

  public commit(snapshot: DesktopProductAnalyticsMetricsSnapshot): void {
    subtractSnapshot(this.#pending, snapshot)
  }

  public discardPending(): void {
    this.#pending = emptySnapshot()
  }
}

/** 创建由应用装配持有的统计实例。 */
export function createProductAnalyticsMetrics(): ProductAnalyticsMetricsApi {
  return new ProductAnalyticsMetrics()
}
