import { randomUUID } from 'node:crypto'

import { isNonBlankString } from '@velaros-ai/core'

import type { VelarHookEvent, VelarHookEventKind } from '@velaros/ipc'
import { type VelarHookEventInput, type VelarHookEventQuery, type VelarHookSnapshot } from '@velaros/ipc'

interface VelarHookRuntimeOptions {
  retentionLimit?: number
  sessionActivityLimit?: number
  now?: () => number
  createId?: () => string
}

/**
 * 每会话执行活动摘要：「这个会话在本进程里跑过没有、最后一次动是什么时候」。
 *
 * 为什么不让调用方去数事件：事件数组有保留上限（`retentionLimit`），忙碌进程里一个会话的
 * 执行事件会被后来者挤掉——数出来的 0 分不清"没跑过"与"跑过但被裁了"。而这个摘要恰恰要被
 * `wait_for_idle` 用来把「跑过并已结束」与「压根没起跑」分开，一次误报就会让驱动方去重启桥
 * 或重发任务，把一条已经正常完成的任务再跑一遍。所以它只增不减、不随裁剪失忆。
 */
interface VelarHookSessionActivity {
  /** 该会话累计记账过的 `execution.*` 事件条数（只增）。 */
  executionEventCount: number
  /** 最近一条 `execution.*` 事件的时刻；从未跑过为 null。 */
  lastExecutionEventAt: Nullable<number>
}

const DefaultRetentionLimit = 1_000
const DefaultQueryLimit = 100
const MaxQueryLimit = 1_000
/** 活动摘要的会话上限：每条只有两个数字，但无上限的 Map 是泄漏；超限淘汰最久没跑过的会话。 */
const DefaultSessionActivityLimit = 500

const EmptySessionActivity: VelarHookSessionActivity = {
  executionEventCount: 0,
  lastExecutionEventAt: null,
}

/** 执行域事件（`execution.agent` / `execution.state` / `execution.debug`）。 */
function isExecutionEventKind(kind: VelarHookEventKind): boolean {
  return kind.startsWith('execution.')
}

class VelarHookRuntime {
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
    this.retentionLimit = Math.max(1, Math.floor(options.retentionLimit ?? DefaultRetentionLimit))
    this.sessionActivityLimit = Math.max(
      1,
      Math.floor(options.sessionActivityLimit ?? DefaultSessionActivityLimit)
    )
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
      ...(this.normalizeOptionalText(input.sessionId)
        ? { sessionId: this.normalizeOptionalText(input.sessionId) as string }
        : {}),
      ...(this.normalizeOptionalText(input.executionId)
        ? { executionId: this.normalizeOptionalText(input.executionId) as string }
        : {}),
      payload: { ...input.payload },
    }
    this.nextSequence += 1
    this.events.push(event)
    this.trimEvents()
    if (event.sessionId && isExecutionEventKind(event.kind)) {
      this.markSessionExecutionActivity(event.sessionId, event.timestamp)
    }
    const snapshot = this.cloneEvent(event)
    for (const listener of this.listeners) {
      try {
        listener(snapshot)
      } catch {
        // arch-guard:silent-catch-ok 单个订阅者(如已断开的 SSE 连接)异常不影响记录与其它订阅者。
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
    const limit = this.normalizeLimit(query.limit)
    const sessionId = this.normalizeOptionalText(query.sessionId)
    const kinds = new Set(query.kinds ?? [])

    const events = this.events
      .filter((event) => event.sequence > afterSequence)
      .filter((event) => !sessionId || event.sessionId === sessionId)
      .filter((event) => kinds.size === 0 || kinds.has(event.kind))
      .slice(-limit)
      .map((event) => this.cloneEvent(event))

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
    return this.sessionActivity.get(sessionId) ?? EmptySessionActivity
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

  private normalizeLimit(limit: unknown): number {
    if (!Number.isFinite(limit)) return DefaultQueryLimit
    return Math.min(MaxQueryLimit, Math.max(1, Math.floor(limit as number)))
  }

  private normalizeOptionalText(value: unknown): Nullable<string> {
    return isNonBlankString(value) ? value.trim() : null
  }

  private cloneEvent(event: VelarHookEvent): VelarHookEvent {
    return {
      ...event,
      payload: { ...event.payload },
    }
  }
}

export { VelarHookRuntime }
// VelarHookSessionActivity 刻意不导出：它是 sessionExecutionActivity() 的返回形状，
// 调用方按结构消费即可（全仓零 import）。导出面 = 冻结面（code-standard §1.9）。
export type { VelarHookRuntimeOptions }
