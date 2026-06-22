import { DefaultSystemConfig } from '@velaros/core/constants/config'

import { rendererIpc } from '@/ipc'

import { reconcileSessionsPendingInteractionWithMain } from '../../runtime/ipc/chatSessionPendingInteractionEffects'
import { reconcileSessionsWorkspaceCrewWithMain } from '../../runtime/ipc/chatWorkspaceCrewRecoveryEffects'
import type { ChatSession, StoredChatSession } from '../../runtime/models/chatTypes'

import {
  chooseRestoredChatSessionsForStartup,
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
  sortSessions,
} from './chatSessionPersistence'

interface RestoredChatDiskState {
  sessions: ChatSession[]
  activeSessionId: string
}

interface RestoredStartupChatDiskState {
  session: ChatSession
  activeSessionId: string
  sessionCount: number
}

interface SaveChatSessionToDiskOptions {
  activeSessionId?: LooseOptional<string>
}

export function saveSessionToDisk(
  session: ChatSession,
  options: SaveChatSessionToDiskOptions = {}
): void {
  void rendererIpc.chat.saveSessionState({
    sessionId: session.id,
    activeSessionId: toOptional(options.activeSessionId),
    snapshot: serializeSessionForDiskSnapshot(session),
  })
}

export function saveSessionToDiskSync(
  session: ChatSession,
  options: SaveChatSessionToDiskOptions = {}
): void {
  rendererIpc.chat.saveSessionStateSync({
    sessionId: session.id,
    activeSessionId: toOptional(options.activeSessionId),
    snapshot: serializeSessionForDiskSnapshot(session),
  })
}

function restoreSessionDataFromDisk(data: string): Nullable<ChatSession> {
  try {
    const parsed = JSON.parse(data) as unknown
    if (!hasIsolatedWorkspaceContextMetadata(parsed)) return null

    return restoreSessionFromDisk(parsed as StoredChatSession)
  } catch (error) {
    Log.tag('chat-persistence').error('failed to parse session from disk', { error })
    return null
  }
}

function hasIsolatedWorkspaceContextMetadata(value: unknown): boolean {
  if (!value || !isObject(value)) return false

  const record = value as Record<string, unknown>
  if (!isString(record.activeWorkspaceContextId)) return false

  const activeWorkspaceContextId = record.activeWorkspaceContextId.trim()
  if (activeWorkspaceContextId.isBlank || !isArray(record.workspaceContexts)) return false

  return record.workspaceContexts.some((context) => {
    if (!context || !isObject(context)) return false

    const contextId = (context as Record<string, unknown>).id
    return isString(contextId) && contextId.trim() === activeWorkspaceContextId
  })
}

export async function loadStartupSessionFromDisk(
  _defaultRunStrategy = DefaultSystemConfig.thinkingDepth
): Promise<Nullable<RestoredStartupChatDiskState>> {
  try {
    const result = await rendererIpc.chat.loadStartupSessionState()
    if (!result.ok || !result.data.activeEntry) return null

    const session = restoreSessionDataFromDisk(result.data.activeEntry.data)
    if (!session) return null

    const pendingReconciled = await reconcileSessionsPendingInteractionWithMain([session])
    const [reconciled] = await reconcileSessionsWorkspaceCrewWithMain(pendingReconciled)
    if (!reconciled) return null

    return {
      session: reconciled,
      activeSessionId: reconciled.id,
      sessionCount: result.data.sessionCount,
    }
  } catch (error) {
    Log.tag('chat-persistence').error('loadStartupSessionFromDisk failed', { error })
    return null
  }
}

export async function loadAllSessionsFromDisk(
  _defaultRunStrategy = DefaultSystemConfig.thinkingDepth
): Promise<Nullable<RestoredChatDiskState>> {
  try {
    const result = await rendererIpc.chat.loadAllSessionStates()
    if (!result.ok || result.data.isEmpty) return null

    const sessions = result.data.flatMap(({ data }) => {
      const session = restoreSessionDataFromDisk(data)
      return session ? [session] : []
    })

    const startupSessions = chooseRestoredChatSessionsForStartup(sessions)
    if (startupSessions.isEmpty) return null

    const pendingReconciled = await reconcileSessionsPendingInteractionWithMain(startupSessions)
    const reconciled = await reconcileSessionsWorkspaceCrewWithMain(pendingReconciled)
    const sorted = sortSessions(reconciled)
    return { sessions: sorted, activeSessionId: sorted[0].id }
  } catch (error) {
    Log.tag('chat-persistence').error('loadAllSessionsFromDisk failed', { error })
    return null
  }
}
