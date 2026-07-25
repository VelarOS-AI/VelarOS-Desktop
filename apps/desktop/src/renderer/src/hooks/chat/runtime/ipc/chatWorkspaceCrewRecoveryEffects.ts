import { Log } from '@velaros-ai/core'

import { rendererIpc } from '@/ipc'

import type { ChatSession } from '../models/chatTypes'

async function reconcileWorkspaceCrewSessionWithMain(sessionId: string): Promise<void> {
  try {
    const result = await rendererIpc.chat.reconcileWorkspaceCrewSession({
      sessionId,
      reason: 'Restored chat session from disk.',
    })
    if (!result.ok) {
      Log.tag('chat-persistence').warn('workspace crew restore reconcile failed', {
        sessionId,
        error: result.error,
      })
    }
  } catch (error) {
    Log.tag('chat-persistence').warn('workspace crew restore reconcile threw', {
      sessionId,
      error,
    })
  }
}

export async function reconcileSessionsWorkspaceCrewWithMain(
  sessions: ChatSession[]
): Promise<ChatSession[]> {
  await Promise.all(sessions.map((session) => reconcileWorkspaceCrewSessionWithMain(session.id)))
  return sessions
}
