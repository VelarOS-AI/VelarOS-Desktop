import type { ChatSession } from '../../runtime/models/chatTypes'

import { applyAbortedState } from './chatStreamProgressState'

export function beginChatStop(session: ChatSession): ChatSession {
  return {
    ...session,
    runtime: {
      ...session.runtime,
      status: 'stopping',
      teamPhase: null,
      lastError: null,
      pendingSubmissionStopRequested: !!session.runtime.pendingSubmissionId,
    },
  }
}

export function settleChatStop(
  session: ChatSession,
  receipt: { aborted: boolean; retainedInputIds?: string[] },
  summary: string
): ChatSession {
  const pending = new Set(receipt.retainedInputIds ?? [])
  const stoppedBeforeSubmission =
    !receipt.aborted &&
    session.runtime.pendingSubmissionStopRequested &&
    session.runtime.pendingSubmissionId
  if (stoppedBeforeSubmission) pending.add(stoppedBeforeSubmission)
  const paused = {
    ...session,
    runtime: {
      ...session.runtime,
      unmatchedPausedInputIds: [
        ...new Set([
          ...(session.runtime.unmatchedPausedInputIds ?? []),
          ...[...pending].filter((id) => !session.messages.some((message) => message.id === id)),
        ]),
      ],
    },
    messages: session.messages.map((message) =>
      pending.has(message.id) ? { ...message, guidanceStatus: 'paused' as const } : message
    ),
  }
  if (receipt.aborted || stoppedBeforeSubmission)
    return applyAbortedState(
      { ...paused, runtime: { ...paused.runtime, status: 'running' } },
      { kind: 'aborted', message: summary }
    ).session
  const marker = paused.messageRunMarkers.at(-1)
  const status =
    marker?.status === 'failed' || marker?.status === 'aborted' ? marker.status : 'completed'
  return {
    ...paused,
    isStreaming: false,
    runtime: { ...paused.runtime, status, activeTurn: null, teamPhase: null },
  }
}
