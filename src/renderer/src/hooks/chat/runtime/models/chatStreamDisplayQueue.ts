import type { TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import type { ChatStreamEvent } from '@velaros/core/types'

const DEFAULT_MAX_EVENTS_PER_FRAME = 4

const ImmediateStreamStateKinds = new Set([
  'done',
  'aborted',
  'awaiting-confirmation',
  'awaiting-input',
  'error',
  'retrying-turn',
])

interface ChatStreamDisplayQueueSessionState {
  events: ChatStreamEvent[]
  frame: Nullable<TimerLease>
}

interface ChatStreamDisplayQueueOptions {
  timers: TimerScope
  hasPendingText: (sessionId: string) => boolean
  schedulePendingTextFlush: (sessionId: string) => void
  flushPendingTextDelta: (sessionId: string, immediate?: boolean) => void
  applyDeferredLiveEvent: (sessionId: string, event: ChatStreamEvent) => void
  applyImmediateLiveEvent: (sessionId: string, event: ChatStreamEvent) => void
  applyCachedEvent: (sessionId: string, event: ChatStreamEvent) => void
  isSessionStreaming: (sessionId: string) => boolean
  maxEventsPerFrame?: number
}

export function shouldApplyStreamEventImmediately(event: ChatStreamEvent): boolean {
  switch (event.type) {
    case 'end':
    case 'error':
      return true
    case 'debug':
      return event.payload.kind === 'turn-context'
    case 'state':
      return ImmediateStreamStateKinds.has(event.payload.kind)
    case 'notice':
      return event.kind === 'user-action-card'
    default:
      return false
  }
}

export class ChatStreamDisplayQueue {
  private readonly sessions = new Map<string, ChatStreamDisplayQueueSessionState>()
  private readonly maxEventsPerFrame: number

  constructor(private readonly options: ChatStreamDisplayQueueOptions) {
    this.maxEventsPerFrame = Math.max(1, options.maxEventsPerFrame ?? DEFAULT_MAX_EVENTS_PER_FRAME)
  }

  public enqueueLiveEvent(sessionId: string, event: ChatStreamEvent): void {
    if (shouldApplyStreamEventImmediately(event)) {
      this.applyImmediateEvent(sessionId, event)
      return
    }

    const state = this.getSessionState(sessionId)
    state.events.push(event)
    if (this.options.hasPendingText(sessionId)) {
      this.options.schedulePendingTextFlush(sessionId)
    }
    this.scheduleSession(sessionId, state)
  }

  public clearSession(sessionId: string): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    state.frame?.cancel()
    this.sessions.delete(sessionId)
  }

  private applyImmediateEvent(sessionId: string, event: ChatStreamEvent): void {
    const state = this.sessions.get(sessionId)
    state?.frame?.cancel()
    if (state) {
      state.frame = null
    }

    this.options.flushPendingTextDelta(sessionId, true)
    this.drainDeferredEvents(sessionId)
    this.options.applyImmediateLiveEvent(sessionId, event)
    this.clearSession(sessionId)
  }

  private drainDeferredEvents(
    sessionId: string,
    options: { useCachedFallback?: boolean } = {}
  ): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    while (!state.events.isEmpty) {
      const event = state.events.shift()
      if (!event) continue

      if (options.useCachedFallback && !this.options.isSessionStreaming(sessionId)) {
        this.options.applyCachedEvent(sessionId, event)
        continue
      }

      this.options.applyDeferredLiveEvent(sessionId, event)
    }
  }

  private flushSession(sessionId: string): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    state.frame = null
    if (!this.options.isSessionStreaming(sessionId)) {
      this.drainDeferredEvents(sessionId, { useCachedFallback: true })
      this.clearSession(sessionId)
      return
    }

    if (this.options.hasPendingText(sessionId)) {
      this.options.schedulePendingTextFlush(sessionId)
      this.scheduleSession(sessionId, state)
      return
    }

    let applied = 0
    while (applied < this.maxEventsPerFrame && !state.events.isEmpty) {
      const event = state.events.shift()
      if (event) {
        this.options.applyDeferredLiveEvent(sessionId, event)
        applied += 1
      }
    }

    if (state.events.isEmpty) {
      this.sessions.delete(sessionId)
      return
    }

    this.scheduleSession(sessionId, state)
  }

  private getSessionState(sessionId: string): ChatStreamDisplayQueueSessionState {
    let state = this.sessions.get(sessionId)
    if (!state) {
      state = {
        events: [],
        frame: null,
      }
      this.sessions.set(sessionId, state)
    }
    return state
  }

  private scheduleSession(sessionId: string, state: ChatStreamDisplayQueueSessionState): void {
    if (isPresent(state.frame)) return

    state.frame = this.options.timers.nextFrame(() => this.flushSession(sessionId), {
      label: `stream.display.flush:${sessionId}`,
    })
  }
}
