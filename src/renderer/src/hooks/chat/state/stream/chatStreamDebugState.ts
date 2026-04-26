import type { SerializedMessage, StreamDebugPayload } from '@shared/types'
import type { ChatSession } from '@/hooks/chat'
import {
  appendAssistantRaw,
  appendTraceEvent,
  appendTurnContext,
  createTraceEvent,
} from '../session/chatSessionState'

export function applyDebugPayloadToSession(
  session: ChatSession,
  payload: StreamDebugPayload,
  clientRequest: SerializedMessage[] | null
): ChatSession {
  if (payload.kind === 'assistant-raw') {
    return {
      ...session,
      updatedAt: Date.now(),
      turnContexts: appendAssistantRaw(session.turnContexts, payload),
    }
  }

  if (payload.kind === 'execution-graph') {
    return {
      ...session,
      updatedAt: Date.now(),
      executionGraph: payload,
    }
  }

  return {
    ...session,
    updatedAt: Date.now(),
    runtime: {
      ...session.runtime,
      isContextCompacting: false,
    },
    turnContexts: appendTurnContext(session.turnContexts, payload, clientRequest),
    trace: appendTraceEvent(
      session.trace,
      createTraceEvent('turn-context', {
        turn: payload.turn,
        summary: undefined,
      })
    ),
  }
}
