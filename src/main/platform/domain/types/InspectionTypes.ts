import type { SessionExecutionStatus } from './ConversationTypes'
import type { UserActionCard } from '@velaros-ai/agent/protocol'
import type { z } from 'zod'
import type { ExecutionSpanDebugProjection } from '@velaros-ai/agent'
import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { ChatHookSessionRecordSchema, projectHookPlatformDebug } from '../rules/InspectionProjections'

export type ChatHookSessionRecord = z.infer<typeof ChatHookSessionRecordSchema>
export type SessionSpanDebug = ExecutionSpanDebugProjection & { truncatedTail: boolean }

/** 产品历史观察事件，由组装层投递到 Hook 事件账。 */
export interface SessionHistoryEvent {
  kind: 'session.saved' | 'session.created' | 'session.loaded'
  source: 'velar'
  sessionId: string
  payload: Record<string, unknown>
}

/** hook get_debug 的数据契约（found=false 时仅回 sessionId/error）。 */
export type ChatHookDebugData = {
  found: boolean
  sessionId: string
  error?: 'session_data_parse_failed'
  space?: unknown
  turnCount?: number
  turns?: ExecutionSpanDebugProjection['turns']
  context?: Record<string, unknown>
  platform?: ReturnType<typeof projectHookPlatformDebug>
  executionSpans?: LooseOptional<SessionSpanDebug>
}

export interface HookSessionIndexEntry {
  folderId: Nullable<string>
  updatedAt: number
  /**
   * 会话自己的空间（磁盘记录的 `space`，非法/缺席即 null）。
   *
   * 进索引而不是临时读盘：空间门要在**每次 send** 之前判"这个会话此刻能不能干活"，
   * 而索引本来就随保存/删除回调维护——为一个布尔判定退回 O(N) 全量扫盘是本服务当初
   * 建索引要消灭的那件事。
   */
  space: Nullable<WorkspaceSpaceKind>
}

/** hook get_transcript 的数据契约（found=false 时仅回 sessionId/error）。 */
export type ChatHookTranscriptData = {
  found: boolean
  sessionId: string
  error?: 'session_data_parse_failed'
  title?: unknown
  space?: unknown
  messageCount?: number
  messages?: Array<Record<string, unknown>>
}

export interface HookPendingConfirmationProjection {
  confirmationId?: string
  message: string
  userActionCards: UserActionCard[]
}

/** 会话运行态与 Hook 寻址结果。 */
export type ChatHookRuntimeStatus = SessionExecutionStatus & {
  /** 区分「会话存在且空闲」与「id 不存在」。 */
  found: boolean
  /** 解析后的成员会话 id。 */
  sessionId: string
  /** 单调执行事件计数；短执行可能完整发生在两次外部轮询之间。 */
  executionEventCount: number
  /** 最近一次执行事件时间；从未执行时为 null。 */
  lastExecutionEventAt: Nullable<number>
  /** 待确认时附上的确认详情（headless 批准卡结果需要真实 cardId）。 */
  pendingConfirmation?: HookPendingConfirmationProjection
}

/**
 * 这次等待**为什么返回**——`wait` 的真结论位。
 *
 * `running:false` 覆盖了三件完全不同的事，只看它必然误判：任务跑完了 / 任务在这次等待开始
 * 之前就已经跑完了 / 这一轮压根没起跑。第二格与第三格从运行态快照上看逐字相同（都是
 * 不忙 + 这次等待没见过 running），只有事件账里的历史执行活动能把它们分开。
 */
export type ChatHookWaitSettleReason =
  /** 会话 id 解析不到（打错了 / 还没建出来）。 */
  | 'session-not-found'
  /** 停在待确认 / 待输入，等的是人。 */
  | 'pending-user'
  /** 到达 timeoutMs 时仍在跑。 */
  | 'timeout'
  /** 这次等待期间见过它在跑，现在跑完了。 */
  | 'completed'
  /** 这次等待期间没见过它跑，但它**跑过**——即在本次等待开始前就已结束。 */
  | 'already-idle'
  /** 这次等待期间没见过它跑，而且它**从未跑过**——发错会话 / 发送被丢 / 桥断了。 */
  | 'never-ran'
  /** 事件账未装配，分不出 already-idle 与 never-ran（不装配就不假装能分）。 */
  | 'unknown'

/** 长轮询等待空闲的返回：运行态 + 等待记账。 */
export type ChatHookRuntimeIdleStatus = SessionExecutionStatus & {
  found: boolean
  sessionId: string
  waited: boolean
  waitedMs: number
  timedOut: boolean
  /**
   * 这次等待期间是否**见过**会话在跑（含"跑得比轮询间隔还快、只在事件账里留了痕"）。
   *
   * 它只回答"这一轮有没有起跑"，回答不了"是不是早就跑完了"——那一格看 {@link settleReason}。
   */
  observedRunning: boolean
  /** 这次等待的结论位；驱动方该读它而不是 `running`/`observedRunning`。 */
  settleReason: ChatHookWaitSettleReason
  /** 该会话最近一条执行事件的时刻（事件账未装配或从未跑过为 null），供调用方与自己的发送时刻比对。 */
  lastExecutionEventAt: Nullable<number>
}

/** Hook 事件账的运行活动快照。 */
export interface SessionExecutionActivity {
  executionEventCount: number
  lastExecutionEventAt: Nullable<number>
}

export interface RuntimeWaitRequest {
  sessionId: string
  timeoutMs?: number
  startupGraceMs?: number
}

export interface SessionCatalogEntry {
  sessionId: string
  session: Record<string, unknown>
}
