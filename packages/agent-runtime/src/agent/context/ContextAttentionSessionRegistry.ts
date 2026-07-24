import { isEmpty,toNullable } from '@velaros/core'
import type { ChatContextDebugTraceEntry } from '@velaros/core/types'

import {
  type ContextAttentionBlockOutcome,
  ContextAttentionOutcomeRecorder,
} from './ContextAttentionOutcomeRecorder'
import type { ContextAttentionReplayRecorder } from './ContextAttentionReplayRecorder'
import type { ContextAttentionRouterResult } from './ContextAttentionRouter'
import type { ContextMemoryBlock } from './ContextLedger'

/**
 * 注意力路由的会话级运行时状态**登记处**（每个宿主一个实例）。
 *
 * 三个职责：
 * 1. 记住每个会话上一次已应用路由的降级动作，供路由器做跨回合粘滞（稳定提供方前缀缓存）；
 * 2. 持有宿主注入的回放记录器工厂，把每次路由决策落盘给 context:replay / context:benchmark 消费；
 * 3. 汇集 recall_context 的结果信号（召回成功/引用失效）到 OutcomeRecorder，
 *    反馈给下一轮路由：反复召回的块提升为 inline，召回失败的块永不再降级。
 *
 * agent-runtime 不感知存储路径；宿主（桌面主进程）在组装时通过构造参数 `replayRecorderFactory`
 * 注入落盘实现。状态收进实例后，多宿主同进程装配各持一份、互不串会话。
 */

const DefaultMaxTrackedSessions = 128

export type ContextAttentionReplayRecorderFactory = (
  sessionId: string
) => Nullable<ContextAttentionReplayRecorder>

export interface ContextAttentionRecallOutcomeInput {
  /** recall_context 使用的引用：blockId、toolCallId、tool:*、ctx-payload:* 均可。 */
  ref: string
  /** 召回是否找到内容；false 记为 missing-context（降级不可恢复的强负信号）。 */
  found: boolean
}

/**
 * D4：outcome 回学的旁路镜像端口（宿主把每次回学信号只写成一条持久 memory span 求可审计）。
 * **只写不读**——本 registry 的运行时权威仍是内存 OutcomeRecorder（LRU），镜像不参与回学决策。
 * 窄结构接口（不 import 观测域，避免 context→observability 耦合）；宿主装配时结构匹配注入实现。
 */
export interface ContextAttentionOutcomeMirror {
  recordAttentionOutcomeMirror(
    sessionId: string,
    input: { blockId: string; found: boolean; retainedUtility: Nullable<number> }
  ): void
}

export interface ContextAttentionSessionRegistryOptions {
  /** 宿主注入的回放记录器工厂；缺省关闭落盘。 */
  replayRecorderFactory?: LooseOptional<ContextAttentionReplayRecorderFactory>
  /** 跨回合粘滞状态的最大会话数；超过后按 updatedAt 淘汰最旧。 */
  maxTrackedSessions?: LooseOptional<number>
}

interface ContextAttentionSessionState {
  actionsByBlockId: Map<string, ChatContextDebugTraceEntry['action']>
  /** 召回引用 → blockId 归因：折叠句柄指引模型用 toolCallId 或 blockId 召回。 */
  blockIdsByRecallRef: Map<string, string>
  outcomeRecorder: ContextAttentionOutcomeRecorder
  updatedAt: number
}

export class ContextAttentionSessionRegistry {
  private readonly sessionStates = new Map<string, ContextAttentionSessionState>()
  private readonly replayRecordersBySessionId = new Map<string, ContextAttentionReplayRecorder>()
  private readonly replayRecorderFactory: Nullable<ContextAttentionReplayRecorderFactory>
  private readonly maxTrackedSessions: number
  /** D4：outcome 镜像端口（宿主晚绑，缺省 null → 不镜像）。 */
  private outcomeMirror: Nullable<ContextAttentionOutcomeMirror> = null

  constructor(options: ContextAttentionSessionRegistryOptions = {}) {
    this.replayRecorderFactory = toNullable(options.replayRecorderFactory)
    this.maxTrackedSessions = options.maxTrackedSessions ?? DefaultMaxTrackedSessions
  }

  /**
   * D4：晚绑 outcome 镜像端口（registry 在 config 期先造、span 工厂在 execution 期后造，故用 setter
   * 避免装配重排）。只写不读——运行时回学仍走内存 recorder。
   */
  public setOutcomeMirror(mirror: ContextAttentionOutcomeMirror): void {
    this.outcomeMirror = mirror
  }

  /** 读取会话上一次已应用路由的降级动作；无记录返回 null。 */
  public readSessionActions(
    sessionId: LooseOptional<string>
  ): Nullable<ReadonlyMap<string, ChatContextDebugTraceEntry['action']>> {
    const key = sessionId?.trim()
    if (!key) return null
    return toNullable(this.sessionStates.get(key)?.actionsByBlockId)
  }

  /**
   * 记录本次已应用路由的降级动作快照。
   *
   * 只在路由真正改写了提供方消息时调用（ledgerActionsByBlockId 非空即已应用）；
   * shadow/校验失败回退不更新粘滞状态。
   *
   * blocks 用于建立召回归因：折叠句柄让模型用 toolCallId（tool-payload）或
   * blockId（context-handle）召回，这里把两种 ref 都映射回 blockId。
   */
  public writeSessionActions(
    sessionId: LooseOptional<string>,
    route: ContextAttentionRouterResult,
    blocks?: readonly ContextMemoryBlock[]
  ): void {
    const key = sessionId?.trim()
    if (!key || route.ledgerActionsByBlockId.size === 0) return

    const state = this.resolveSessionState(key)
    state.actionsByBlockId = new Map()
    for (const entry of route.trace) {
      if (entry.action === 'handle' || entry.action === 'summarize') {
        state.actionsByBlockId.set(entry.target, entry.action)
      }
    }

    for (const blockId of state.actionsByBlockId.keys()) {
      state.blockIdsByRecallRef.set(blockId, blockId)
    }
    for (const block of blocks ?? []) {
      if (!state.actionsByBlockId.has(block.id)) continue
      const toolCallId = block.provenance?.toolCallId?.trim()
      if (!toolCallId) continue
      state.blockIdsByRecallRef.set(toolCallId, block.id)
      state.blockIdsByRecallRef.set(`tool:${toolCallId}`, block.id)
    }

    state.updatedAt = Date.now()
  }

  /**
   * 回学信号入口：recall_context 每次精确取回后调用。
   *
   * 只统计能归因到路由降级块的召回；payload-planner 等其它折叠机制的引用
   * 不属于注意力路由的决策，直接忽略。
   */
  public recordRecallOutcome(
    sessionId: LooseOptional<string>,
    input: ContextAttentionRecallOutcomeInput
  ): Nullable<ContextAttentionBlockOutcome> {
    const key = sessionId?.trim()
    const ref = input.ref.trim()
    if (!key || !ref) return null

    const state = this.sessionStates.get(key)
    if (!state) return null

    const blockId = state.blockIdsByRecallRef.get(ref)
    if (!blockId) return null

    state.updatedAt = Date.now()
    const outcome = state.outcomeRecorder.record({
      blockId,
      action: state.actionsByBlockId.get(blockId) ?? 'inline',
      signal: input.found ? 'recalled' : 'missing-context',
    })
    // D4：旁路镜像成 memory span（只写不读，失败隔离——绝不伤回学热路径）。
    if (this.outcomeMirror) {
      try {
        this.outcomeMirror.recordAttentionOutcomeMirror(key, {
          blockId,
          found: input.found,
          retainedUtility: outcome.retainedUtility,
        })
      } catch {
        // arch-guard:silent-catch-ok 观测镜像纯旁路，任何失败不得冒泡进回学；无 warn 通道故静默
      }
    }
    return outcome
  }

  /** 读取会话累计的块级结果信号；无记录返回 null。 */
  public readSessionOutcomes(
    sessionId: LooseOptional<string>
  ): Nullable<ReadonlyMap<string, ContextAttentionBlockOutcome>> {
    const key = sessionId?.trim()
    if (!key) return null

    const state = this.sessionStates.get(key)
    if (!state) return null

    const snapshot = state.outcomeRecorder.snapshot()
    if (isEmpty(snapshot.blocks)) return null
    return new Map(snapshot.blocks.map((outcome) => [outcome.blockId, outcome]))
  }

  /** 按会话解析（并缓存）回放记录器；未注入工厂时返回 null。 */
  public resolveReplayRecorder(
    sessionId: LooseOptional<string>
  ): Nullable<ContextAttentionReplayRecorder> {
    const key = sessionId?.trim()
    if (!key || !this.replayRecorderFactory) return null

    const cached = this.replayRecordersBySessionId.get(key)
    if (cached) return cached

    const recorder = this.replayRecorderFactory(key)
    if (recorder) this.replayRecordersBySessionId.set(key, recorder)
    return recorder
  }

  private resolveSessionState(key: string): ContextAttentionSessionState {
    const existing = this.sessionStates.get(key)
    if (existing) return existing

    const created: ContextAttentionSessionState = {
      actionsByBlockId: new Map(),
      blockIdsByRecallRef: new Map(),
      outcomeRecorder: new ContextAttentionOutcomeRecorder(),
      updatedAt: Date.now(),
    }
    this.sessionStates.set(key, created)
    this.evictOldestSessionsBeyondLimit()
    return created
  }

  private evictOldestSessionsBeyondLimit(): void {
    if (this.sessionStates.size <= this.maxTrackedSessions) return

    const oldestFirst = [...this.sessionStates.entries()].sort(
      (left, right) => left[1].updatedAt - right[1].updatedAt
    )
    for (const [sessionId] of oldestFirst.slice(0, this.sessionStates.size - this.maxTrackedSessions)) {
      this.sessionStates.delete(sessionId)
      this.replayRecordersBySessionId.delete(sessionId)
    }
  }
}
