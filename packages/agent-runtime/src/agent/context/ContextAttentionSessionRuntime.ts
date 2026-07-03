import type { ChatContextDebugTraceEntry } from '@velaros/core/types'

import {
  type ContextAttentionBlockOutcome,
  ContextAttentionOutcomeRecorder,
} from './ContextAttentionOutcomeRecorder'
import type { ContextAttentionReplayRecorder } from './ContextAttentionReplayRecorder'
import type { ContextAttentionRouterResult } from './ContextAttentionRouter'
import type { ContextMemoryBlock } from './ContextLedger'

/**
 * 注意力路由的会话级运行时状态。
 *
 * 三个职责：
 * 1. 记住每个会话上一次已应用路由的降级动作，供路由器做跨回合粘滞（稳定提供方前缀缓存）；
 * 2. 持有宿主注入的回放记录器工厂，把每次路由决策落盘给 context:replay / context:benchmark 消费；
 * 3. 汇集 recall_context 的结果信号（召回成功/引用失效）到 OutcomeRecorder，
 *    反馈给下一轮路由：反复召回的块提升为 inline，召回失败的块永不再降级。
 *
 * agent-runtime 不感知存储路径；宿主（桌面主进程）在 bootstrap 时通过
 * {@link setContextAttentionReplayRecorderFactory} 注入落盘实现。
 */

const MaxTrackedSessions = 128

interface ContextAttentionSessionState {
  actionsByBlockId: Map<string, ChatContextDebugTraceEntry['action']>
  /** 召回引用 → blockId 归因：折叠句柄指引模型用 toolCallId 或 blockId 召回。 */
  blockIdsByRecallRef: Map<string, string>
  outcomeRecorder: ContextAttentionOutcomeRecorder
  updatedAt: number
}

const sessionStates = new Map<string, ContextAttentionSessionState>()

export type ContextAttentionReplayRecorderFactory = (
  sessionId: string
) => Nullable<ContextAttentionReplayRecorder>

let replayRecorderFactory: Nullable<ContextAttentionReplayRecorderFactory> = null
const replayRecordersBySessionId = new Map<string, ContextAttentionReplayRecorder>()

function evictOldestSessionsBeyondLimit(): void {
  if (sessionStates.size <= MaxTrackedSessions) return

  const oldestFirst = [...sessionStates.entries()].sort(
    (left, right) => left[1].updatedAt - right[1].updatedAt
  )
  for (const [sessionId] of oldestFirst.slice(0, sessionStates.size - MaxTrackedSessions)) {
    sessionStates.delete(sessionId)
    replayRecordersBySessionId.delete(sessionId)
  }
}

/** 读取会话上一次已应用路由的降级动作；无记录返回 null。 */
export function readContextAttentionSessionActions(
  sessionId: LooseOptional<string>
): Nullable<ReadonlyMap<string, ChatContextDebugTraceEntry['action']>> {
  const key = sessionId?.trim()
  if (!key) return null
  return sessionStates.get(key)?.actionsByBlockId ?? null
}

function resolveSessionState(key: string): ContextAttentionSessionState {
  const existing = sessionStates.get(key)
  if (existing) return existing

  const created: ContextAttentionSessionState = {
    actionsByBlockId: new Map(),
    blockIdsByRecallRef: new Map(),
    outcomeRecorder: new ContextAttentionOutcomeRecorder(),
    updatedAt: Date.now(),
  }
  sessionStates.set(key, created)
  evictOldestSessionsBeyondLimit()
  return created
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
export function writeContextAttentionSessionActions(
  sessionId: LooseOptional<string>,
  route: ContextAttentionRouterResult,
  blocks?: readonly ContextMemoryBlock[]
): void {
  const key = sessionId?.trim()
  if (!key || route.ledgerActionsByBlockId.size === 0) return

  const state = resolveSessionState(key)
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

export interface ContextAttentionRecallOutcomeInput {
  /** recall_context 使用的引用：blockId、toolCallId、tool:*、ctx-payload:* 均可。 */
  ref: string
  /** 召回是否找到内容；false 记为 missing-context（降级不可恢复的强负信号）。 */
  found: boolean
}

/**
 * 回学信号入口：recall_context 每次精确取回后调用。
 *
 * 只统计能归因到路由降级块的召回；payload-planner 等其它折叠机制的引用
 * 不属于注意力路由的决策，直接忽略。
 */
export function recordContextAttentionRecallOutcome(
  sessionId: LooseOptional<string>,
  input: ContextAttentionRecallOutcomeInput
): Nullable<ContextAttentionBlockOutcome> {
  const key = sessionId?.trim()
  const ref = input.ref.trim()
  if (!key || !ref) return null

  const state = sessionStates.get(key)
  if (!state) return null

  const blockId = state.blockIdsByRecallRef.get(ref)
  if (!blockId) return null

  state.updatedAt = Date.now()
  return state.outcomeRecorder.record({
    blockId,
    action: state.actionsByBlockId.get(blockId) ?? 'inline',
    signal: input.found ? 'recalled' : 'missing-context',
  })
}

/** 读取会话累计的块级结果信号；无记录返回 null。 */
export function readContextAttentionSessionOutcomes(
  sessionId: LooseOptional<string>
): Nullable<ReadonlyMap<string, ContextAttentionBlockOutcome>> {
  const key = sessionId?.trim()
  if (!key) return null

  const state = sessionStates.get(key)
  if (!state) return null

  const snapshot = state.outcomeRecorder.snapshot()
  if (snapshot.blocks.isEmpty) return null
  return new Map(snapshot.blocks.map((outcome) => [outcome.blockId, outcome]))
}

/** 宿主注入回放记录器工厂；传 null 关闭落盘。 */
export function setContextAttentionReplayRecorderFactory(
  factory: Nullable<ContextAttentionReplayRecorderFactory>
): void {
  replayRecorderFactory = factory
  replayRecordersBySessionId.clear()
}

/** 按会话解析（并缓存）回放记录器；未注入工厂时返回 null。 */
export function resolveContextAttentionReplayRecorder(
  sessionId: LooseOptional<string>
): Nullable<ContextAttentionReplayRecorder> {
  const key = sessionId?.trim()
  if (!key || !replayRecorderFactory) return null

  const cached = replayRecordersBySessionId.get(key)
  if (cached) return cached

  const recorder = replayRecorderFactory(key)
  if (recorder) replayRecordersBySessionId.set(key, recorder)
  return recorder
}

/** 测试辅助：清空全部会话状态与记录器缓存。 */
export function resetContextAttentionSessionRuntimeForTests(): void {
  sessionStates.clear()
  replayRecordersBySessionId.clear()
  replayRecorderFactory = null
}
