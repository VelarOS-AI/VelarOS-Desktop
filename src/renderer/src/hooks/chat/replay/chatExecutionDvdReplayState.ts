import type {
  ChatExecutionDvdEntry,
  ChatExecutionDvdInteraction,
  ChatExecutionDvdRecording,
} from '@shared/chat-stream'
import { AppError } from '@shared/error'
import type { ChatMessage, SerializedMessage } from '@shared/types'
import { markUserActionCardConsumed } from '@components/chat/conversation/tools/userActionCardConsumption.pure'

import type { ChatSession } from '../runtime/models/chatTypes'
import {
  applyAwaitingInputSubmitToSession,
  applyConfirmationResolveToSession,
} from '../state/session/chatExecutionActions'
import { createFreshSession } from '../state/session/chatSessionFactories'
import {
  applyDebugPayloadToSession,
  applyDeltaToSession,
  applyNoticeToSession,
  applyReasoningDeltaToSession,
  applyStreamEndToSession,
  applyStreamErrorToSession,
  applyStreamStateToSession,
  applyToolCallToSession,
  applyToolResultToSession,
  applyWorkerThreadEventToSession,
} from '../state/stream/chatStreamState'

type ExecutionDvdReplayStatus = 'idle' | 'playing' | 'paused' | 'completed' | 'failed'

interface RecordedExecutionDvdInteraction {
  sequence: number
  timestamp: number
  interaction: ChatExecutionDvdInteraction
}

interface ExecutionDvdReplayState {
  recording: ChatExecutionDvdRecording
  session: ChatSession
  cursor: number
  status: ExecutionDvdReplayStatus
  recordedInteractions: RecordedExecutionDvdInteraction[]
  error: Nullable<string>
}

function serializedMessageToUserChatMessage(
  message: SerializedMessage,
  timestamp: number
): ChatMessage {
  return {
    id: message.messageId ?? `dvd-user-${timestamp}`,
    role: 'user',
    blocks: message.textBlocks.map((text) => ({ type: 'text', text })),
    timestamp,
    serialized: message,
  }
}

function createInitialReplaySession(recording: ChatExecutionDvdRecording): ChatSession {
  const session = createFreshSession({
    id: `dvd-replay:${recording.id}`,
    createdAt: recording.createdAt,
    kind: 'dev',
  })
  const triggerMessage = recording.triggerMessage

  if (!triggerMessage) {
    return session
  }

  return {
    ...session,
    messages: [serializedMessageToUserChatMessage(triggerMessage, recording.createdAt)],
    messagePaging: {
      loadedFromIndex: 0,
      totalCount: 1,
    },
  }
}

function createExecutionDvdReplayState(
  recording: ChatExecutionDvdRecording
): ExecutionDvdReplayState {
  return {
    recording,
    session: createInitialReplaySession(recording),
    cursor: 0,
    status: 'idle',
    recordedInteractions: [],
    error: null,
  }
}

function applyExecutionDvdEventEntry(
  session: ChatSession,
  entry: Extract<ChatExecutionDvdEntry, { kind: 'event' }>
): ChatSession {
  const event = entry.event
  switch (event.type) {
    case 'reasoning':
      return applyReasoningDeltaToSession(session, event.payload)
    case 'tool-call':
      return applyToolCallToSession(session, event.payload)
    case 'tool-result':
      return applyToolResultToSession(session, event.payload)
    case 'worker-thread':
      return applyWorkerThreadEventToSession(session, event.payload)
    case 'notice':
      return applyNoticeToSession(session, event)
    case 'debug':
      return applyDebugPayloadToSession(session, event.payload, null)
    case 'state':
      return applyStreamStateToSession(session, event.payload).session
    case 'end':
      return applyStreamEndToSession(session)
    case 'error':
      return applyStreamErrorToSession(session, event.payload.message)
  }
}

function applyExecutionDvdReplayEntry(
  state: ExecutionDvdReplayState,
  entry: ChatExecutionDvdEntry
): ExecutionDvdReplayState {
  switch (entry.kind) {
    case 'delta':
      return {
        ...state,
        session: applyDeltaToSession(state.session, entry.text),
      }
    case 'event':
      return {
        ...state,
        session: applyExecutionDvdEventEntry(state.session, entry),
      }
    case 'interaction':
      return applyExecutionDvdReplayInteraction(state, entry)
  }
}

function createReplayInputMessage(
  interaction: Extract<ChatExecutionDvdInteraction, { kind: 'input' }>,
  timestamp: number
): ChatMessage {
  return {
    id: `dvd-input:${timestamp}`,
    role: 'user',
    blocks: [{ type: 'text', text: interaction.answer }],
    timestamp,
  }
}

function applyExecutionDvdReplayInteraction(
  state: ExecutionDvdReplayState,
  entry: Extract<ChatExecutionDvdEntry, { kind: 'interaction' }>
): ExecutionDvdReplayState {
  let session = state.session

  if (entry.interaction.kind === 'confirmation') {
    entry.interaction.userActionCardResults.forEach((result) => {
      markUserActionCardConsumed(state.session.id, result.cardId)
    })
    session = applyConfirmationResolveToSession(session)
  } else {
    session = applyAwaitingInputSubmitToSession(
      session,
      createReplayInputMessage(entry.interaction, entry.timestamp)
    )
  }

  return {
    ...state,
    session,
    recordedInteractions: [
      ...state.recordedInteractions,
      {
        sequence: entry.sequence,
        timestamp: entry.timestamp,
        interaction: entry.interaction,
      },
    ],
  }
}

function applyNextExecutionDvdReplayEntry(state: ExecutionDvdReplayState): ExecutionDvdReplayState {
  if (state.cursor >= state.recording.entries.length) {
    return {
      ...state,
      status: 'completed',
    }
  }

  try {
    const nextCursor = state.cursor + 1
    const next = applyExecutionDvdReplayEntry(state, state.recording.entries[state.cursor]!)
    return {
      ...next,
      cursor: nextCursor,
      status: nextCursor >= state.recording.entries.length ? 'completed' : state.status,
      error: null,
    }
  } catch (error) {
    return {
      ...state,
      status: 'failed',
      error: AppError.getMessage(error),
    }
  }
}

function setExecutionDvdReplayPlaying(state: ExecutionDvdReplayState): ExecutionDvdReplayState {
  return {
    ...state,
    status: state.cursor >= state.recording.entries.length ? 'completed' : 'playing',
  }
}

function setExecutionDvdReplayPaused(state: ExecutionDvdReplayState): ExecutionDvdReplayState {
  return {
    ...state,
    status: state.status === 'completed' ? 'completed' : 'paused',
  }
}

export {
  applyExecutionDvdReplayEntry,
  applyNextExecutionDvdReplayEntry,
  createExecutionDvdReplayState,
  setExecutionDvdReplayPaused,
  setExecutionDvdReplayPlaying,
}
export type { ExecutionDvdReplayState, ExecutionDvdReplayStatus, RecordedExecutionDvdInteraction }
