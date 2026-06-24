import { randomUUID } from 'node:crypto'

import type {
  VelarHookEvent,
  VelarHookEventInput,
  VelarHookEventQuery,
  VelarHookSnapshot,
} from '@velaros/core/types'

interface VelarHookRuntimeOptions {
  retentionLimit?: number
  now?: () => number
  createId?: () => string
}

const DefaultRetentionLimit = 1_000
const DefaultQueryLimit = 100
const MaxQueryLimit = 1_000

class VelarHookRuntime {
  private readonly retentionLimit: number
  private readonly now: () => number
  private readonly createId: () => string
  private events: VelarHookEvent[] = []
  private nextSequence = 1
  private droppedBeforeSequence = 1

  constructor(options: VelarHookRuntimeOptions = {}) {
    this.retentionLimit = Math.max(1, Math.floor(options.retentionLimit ?? DefaultRetentionLimit))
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
      ...(this.normalizeOptionalText(input.workspaceContextId)
        ? { workspaceContextId: this.normalizeOptionalText(input.workspaceContextId) as string }
        : {}),
      ...(this.normalizeOptionalText(input.executionId)
        ? { executionId: this.normalizeOptionalText(input.executionId) as string }
        : {}),
      payload: { ...input.payload },
    }
    this.nextSequence += 1
    this.events.push(event)
    this.trimEvents()
    return this.cloneEvent(event)
  }

  public listEvents(query: VelarHookEventQuery = {}): VelarHookSnapshot {
    const afterSequence = Number.isFinite(query.afterSequence)
      ? Math.max(0, Math.floor(query.afterSequence as number))
      : 0
    const limit = this.normalizeLimit(query.limit)
    const sessionId = this.normalizeOptionalText(query.sessionId)
    const workspaceContextId = this.normalizeOptionalText(query.workspaceContextId)
    const kinds = new Set(query.kinds ?? [])

    const events = this.events
      .filter((event) => event.sequence > afterSequence)
      .filter((event) => !sessionId || event.sessionId === sessionId)
      .filter((event) => !workspaceContextId || event.workspaceContextId === workspaceContextId)
      .filter((event) => kinds.size === 0 || kinds.has(event.kind))
      .slice(-limit)
      .map((event) => this.cloneEvent(event))

    return {
      events,
      nextSequence: this.nextSequence,
      droppedBeforeSequence: this.droppedBeforeSequence,
    }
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
export type { VelarHookRuntimeOptions }
