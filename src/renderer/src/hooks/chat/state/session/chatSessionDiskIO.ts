import { DefaultSystemConfig } from '@shared/constants/config'
import { rendererIpc } from '@/ipc'

import { reconcileSessionsPendingInteractionWithMain } from '../../runtime/ipc/chatSessionPendingInteractionEffects'
import type { ChatSession, StoredChatSession } from '../../runtime/models/chatTypes'

import {
  chooseRestoredChatSessionsForStartup,
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
  sortSessions,
} from './chatSessionPersistence'

export function saveSessionToDisk(session: ChatSession): void {
  void rendererIpc.chat.saveSessionState({
    sessionId: session.id,
    snapshot: serializeSessionForDiskSnapshot(session),
  })
}

export function saveSessionToDiskSync(session: ChatSession): void {
  rendererIpc.chat.saveSessionStateSync({
    sessionId: session.id,
    snapshot: serializeSessionForDiskSnapshot(session),
  })
}

export async function loadAllSessionsFromDisk(
  _defaultThinkingDepth = DefaultSystemConfig.thinkingDepth
) {
  try {
    const result = await rendererIpc.chat.loadAllSessionStates()
    if (!result.ok || result.data.isEmpty) return null

    const sessions = result.data.flatMap(({ data }) => {
      try {
        return [restoreSessionFromDisk(JSON.parse(data) as StoredChatSession)]
      } catch (error) {
        Log.tag('chat-persistence').error('failed to parse session from disk', { error })
        return []
      }
    })

    const startupSessions = chooseRestoredChatSessionsForStartup(sessions)
    if (startupSessions.isEmpty) return null

    const reconciled = await reconcileSessionsPendingInteractionWithMain(startupSessions)
    const sorted = sortSessions(reconciled)
    return { sessions: sorted, activeSessionId: sorted[0].id }
  } catch (error) {
    Log.tag('chat-persistence').error('loadAllSessionsFromDisk failed', { error })
    return null
  }
}
