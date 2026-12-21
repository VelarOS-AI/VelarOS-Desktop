import { last } from '@velaros-ai/velaros/core'

import {
  type ChatTraceEvent,
  type ChatTraceEventKind,
} from '@/hooks/chat/runtime/hooks/useChat/index'

import { genTraceId } from './chatSessionFactories'

export function createTraceEvent(
  kind: ChatTraceEventKind,
  payload: Omit<ChatTraceEvent, 'id' | 'kind' | 'timestamp'> = {}
): ChatTraceEvent {
  return {
    id: genTraceId(),
    kind,
    timestamp: Date.now(),
    ...payload,
  }
}

function getTraceFingerprint(event: ChatTraceEvent): string {
  return [
    event.kind,
    event.turn ?? '',
    event.reconnect?.attempt ?? '',
    event.reconnect?.maxAttempts ?? '',
    event.reconnect?.retry?.at ?? '',
    event.reconnect?.retry?.rateLimited ?? '',
    event.toolCallId ?? '',
    event.toolName ?? '',
    event.summary ?? '',
    event.error ?? '',
  ].join('::')
}

export function appendTraceEvent(trace: ChatTraceEvent[], event: ChatTraceEvent): ChatTraceEvent[] {
  const lastEvent = last(trace)

  if (lastEvent && getTraceFingerprint(lastEvent) === getTraceFingerprint(event)) return trace

  return [...trace, event]
}
