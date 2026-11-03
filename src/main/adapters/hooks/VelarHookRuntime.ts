import { randomUUID } from 'node:crypto'

import type { VelarHookEvent } from '@velaros/ipc'
import {
  type VelarHookEventInput,
  type VelarHookEventQuery,
  type VelarHookSnapshot,
} from '@velaros/ipc'

import { Log, toOptional } from '@velaros-ai/velaros/core'

import {
  cloneHookEvent,
  normalizeHookLimit,
  normalizeHookText,
} from '../../domain/rules/HooksEvents'
import type { VelarHookSessionActivity } from '../../domain/types/HooksTypes'

/** 应用可调整保留窗口，并为确定性验证注入时钟和标识。 */
interface VelarHookRuntimeOptions {
  retentionLimit?: number
  sessionActivityLimit?: number
  now?: () => number
  createId?: () => string
}

/** Hook 事件账与按会话保留的执行活动摘要。 */
export interface VelarHookRuntimeApi {
  recordEvent(input: VelarHookEventInput): VelarHookEvent
  subscribe(listener: (event: VelarHookEvent) => void): () => void
  listEvents(query?: VelarHookEventQuery): VelarHookSnapshot
  sessionExecutionActivity(sessionId: string): VelarHookSessionActivity
}

export class VelarHookRuntime implements VelarHookRuntimeApi {
  private readonly log = Log.tag('VelarHookRuntime')
  private readonly retentionLimit: number
  private readonly sessionActivityLimit: number
  private readonly now: () => number
  private readonly createId: () => string
  private events: VelarHookEvent[] = []
  private nextSequence = 1
  private droppedBeforeSequence = 1
  /** 事件订阅者（SSE 实时推送等）；recordEvent 追加后同步通知。 */
  private readonly listeners = new Set<(event: VelarHookEvent) => void>()
  /** 会话 → 执行活动摘要（插入序即"最近活动序"，超限从队首淘汰）。 */
  private readonly sessionActivity = new Map<string, VelarHookSessionActivity>()

  constructor(options: VelarHookRuntimeOptions = {}) {
    this.retentionLimit = Math.max(1, Math.floor(options.retentionLimit ?? 1_000))
    this.sessionActivityLimit = Math.max(1, Math.floor(options.sessionActivityLimit ?? 500))
    this.now = options.now ?? Date.now
    this.createId = options.createId ?? randomUUID
  }

  public recordEvent(input: VelarHookEventInput): VelarHookEvent {
    const event: VelarHookEvent = {
      id: input.id ?? this.createId(),
      sequence: this.nextSequence,
      timestamp: input.timestamp ?? this.now(),
      kind: input.kind,
      source: input.source,
      sessionId: toOptional(normalizeHookText(input.sessionId)),
      executionId: toOptional(normalizeHookText(input.executionId)),
      payload: structuredClone(input.payload),
    }
    this.nextSequence += 1
    this.events.push(event)
    this.trimEvents()
    if (event.sessionId && event.kind.startsWith('execution.')) {
      this.markSessionExecutionActivity(event.sessionId, event.timestamp)
    }
    const snapshot = cloneHookEvent(event)
    for (const listener of [...this.listeners]) {
      try {
        listener(cloneHookEvent(event))
      } catch (error) {
        this.log.warn('Hook 事件订阅者处理失败', { error, sequence: event.sequence })
      }
    }
    return snapshot
  }

  /** 订阅新记录的事件（SSE 实时推送）；返回取消订阅函数。 */
  public subscribe(listener: (event: VelarHookEvent) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  public listEvents(query: VelarHookEventQuery = {}): VelarHookSnapshot {
    const afterSequence = Number.isFinite(query.afterSequence)
      ? Math.max(0, Math.floor(query.afterSequence as number))
      : 0
    const limit = normalizeHookLimit(query.limit)
    const sessionId = normalizeHookText(query.sessionId)
    const kinds = new Set(query.kinds ?? [])

    const events = this.events
      .filter((event) => event.sequence > afterSequence)
      .filter((event) => !sessionId || event.sessionId === sessionId)
      .filter((event) => kinds.size === 0 || kinds.has(event.kind))
      .slice(-limit)
      .map((event) => cloneHookEvent(event))

    return {
      events,
      nextSequence: this.nextSequence,
      droppedBeforeSequence: this.droppedBeforeSequence,
    }
  }

  /**
   * 该会话的执行活动摘要；从未跑过时返回零值而不是 null。
   *
   * 缺席与零值在这里是同一件事（"没跑过"），多一个 null 分支只会让调用方多写一次判空。
   */
  public sessionExecutionActivity(sessionId: string): VelarHookSessionActivity {
    return {
      ...(this.sessionActivity.get(sessionId) ?? {
        executionEventCount: 0,
        lastExecutionEventAt: null,
      }),
    }
  }

  private markSessionExecutionActivity(sessionId: string, timestamp: number): void {
    const current = this.sessionActivity.get(sessionId)
    // 删了再塞 = 把该会话挪到 Map 队尾（Map 保插入序），超限时淘汰队首那个最久没跑过的。
    if (current) this.sessionActivity.delete(sessionId)
    this.sessionActivity.set(sessionId, {
      executionEventCount: (current?.executionEventCount ?? 0) + 1,
      lastExecutionEventAt: timestamp,
    })
    if (this.sessionActivity.size <= this.sessionActivityLimit) return

    const oldest = this.sessionActivity.keys().next()
    if (!oldest.done) this.sessionActivity.delete(oldest.value)
  }

  private trimEvents(): void {
    if (this.events.length <= this.retentionLimit) return

    const overflow = this.events.length - this.retentionLimit
    this.events.splice(0, overflow)
    this.droppedBeforeSequence = this.events[0]?.sequence ?? this.nextSequence
  }
}
