import type { ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

import { isBlank, isEmpty, isPlainObject, isString, Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

import { waitForComposerFiles } from '../../composer/composerPersistence'
import { queuedComposerDraftStore } from '../../composer/QueuedComposerDraftStore'
import {
  restoreComposerDraft,
  snapshotComposerDraft,
} from '../../composer/useChatComposerDraftState'
import { reconcileSessionsPendingInteractionWithMain } from '../../runtime/ipc/chatSessionPendingInteractionEffects'
import { getChatState } from '../../runtime/models/chatStore'
import { captureChatStreamRecoveryPendingState } from '../../runtime/models/chatStreamingStore'
import type { ChatSession, ChatState, StoredChatSession } from '../../runtime/models/chatTypes'

import {
  chooseRestoredChatSessionsForStartup,
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
  sortSessions,
} from './chatSessionPersistence'
import { ChatSessionSaveQueue } from './ChatSessionSaveQueue'

const sessionSaveQueue = new ChatSessionSaveQueue(writeLatestSessionToDisk, (error, sessionId) => {
  Log.tag('chat-persistence').error('会话快照写入失败，恢复日志尚未确认回收', {
    error,
    sessionId,
  })
})

interface RestoredChatDiskState {
  sessions: ChatSession[]
  activeSessionId: string
}

interface RestoredStartupChatDiskState {
  session: ChatSession
  activeSessionId: string
  sessionCount: number
}

function markChatStartup(name: string): void {
  globalThis.performance?.mark(`velaros:${name}`)
}

export function saveSessionToDisk(session: ChatSession): void {
  sessionSaveQueue.request(session.id)
}

async function writeLatestSessionToDisk(sessionId: string): Promise<void> {
  await waitForComposerFiles()
  const latest = getChatState().sessions.find((entry) => entry.id === sessionId)
  if (!latest) return
  const snapshot = serializeSessionForDiskSnapshot(latest)
  snapshot.session.composer = {
    draft: snapshotComposerDraft(latest.id),
    queue: queuedComposerDraftStore.serialize(latest.id),
  }
  snapshot.session.streamRecoveryPendingState = captureChatStreamRecoveryPendingState(latest.id)
  Result.unwrap(
    await rendererIpc.chat.saveSessionState({
      sessionId: latest.id,
      snapshot,
    })
  )
}

export function saveSessionToDiskSync(session: ChatSession): void {
  const snapshot = serializeSessionForDiskSnapshot(session)
  snapshot.session.composer = {
    draft: snapshotComposerDraft(session.id),
    queue: queuedComposerDraftStore.serialize(session.id),
  }
  snapshot.session.streamRecoveryPendingState = captureChatStreamRecoveryPendingState(session.id)
  rendererIpc.chat.saveSessionStateSync({
    sessionId: session.id,
    snapshot,
  })
}

/** folder 注册表整表快照：虚拟文件夹元数据的唯一落盘真值。 */
export function serializeFolderRegistry(state: ChatState): ChatFolderRegistrySnapshot {
  const folders = state.folders.filter((folder) => !isEmpty(folder.memberSessionIds))
  const activeFolderId = folders.some((folder) => folder.id === state.activeFolderId)
    ? state.activeFolderId
    : ''
  return {
    version: 1,
    activeFolderId,
    folders: folders.map((folder) => ({
      id: folder.id,
      title: folder.title,
      titleManuallyEdited: folder.titleManuallyEdited,
      isPinned: folder.isPinned,
      sidebarOrder: folder.sidebarOrder,
      archivedAt: folder.archivedAt,
      archivedMembers: folder.archivedMembers.map((entry) => ({ ...entry })),
      createdAt: folder.createdAt,
      updatedAt: folder.updatedAt,
      memberSessionIds: [...folder.memberSessionIds],
      activeMemberSessionId: folder.activeMemberSessionId,
    })),
    updatedAt: Date.now(),
  }
}

export async function saveFolderRegistryToDisk(state: ChatState): Promise<void> {
  try {
    Result.unwrap(
      await rendererIpc.chat.saveFolderRegistry({ snapshot: serializeFolderRegistry(state) })
    )
  } catch (error) {
    Log.tag('chat-persistence').warn('folder registry async write failed', { error })
    throw error
  }
}

export function saveFolderRegistryToDiskSync(state: ChatState): void {
  try {
    Result.unwrap(
      rendererIpc.chat.saveFolderRegistrySync({ snapshot: serializeFolderRegistry(state) })
    )
  } catch (error) {
    Log.tag('chat-persistence').warn('folder registry sync write failed', { error })
    throw error
  }
}

export async function loadFolderRegistryFromDisk(): Promise<Nullable<ChatFolderRegistrySnapshot>> {
  try {
    const result = await rendererIpc.chat.loadFolderRegistry()
    return result.ok ? result.data : null
  } catch (error) {
    Log.tag('chat-persistence').error('loadFolderRegistryFromDisk failed', { error })
    return null
  }
}

function restoreSessionDataFromDisk(data: string): Nullable<ChatSession> {
  try {
    const parsed = JSON.parse(data) as unknown
    if (!isFlatWorkspaceSessionRecord(parsed)) return null

    const session = restoreSessionFromDisk(parsed as StoredChatSession)
    const composer = (
      parsed as {
        composer?: {
          draft: ReturnType<typeof snapshotComposerDraft>
          queue: ReturnType<typeof queuedComposerDraftStore.serialize>
        }
      }
    ).composer
    if (composer) {
      restoreComposerDraft(session.id, composer.draft)
      queuedComposerDraftStore.restore(session.id, composer.queue)
    }
    return session
  } catch (error) {
    Log.tag('chat-persistence').error('failed to parse session from disk', { error })
    return null
  }
}

/**
 * 扁平「一 session = 一工作区」，只要求会话有非空 id。
 */
function isFlatWorkspaceSessionRecord(record: unknown): boolean {
  if (!isPlainObject(record)) return false
  if (Object.hasOwn(record, 'kind')) return false
  if (isPlainObject(record.runtime)) {
    const runtime = record.runtime
    if (
      Object.hasOwn(runtime, 'evidenceLedger') ||
      Object.hasOwn(runtime, 'stickyDockItems') ||
      Object.hasOwn(runtime, 'workspaceAutoApproval')
    )
      return false
  }
  return isString(record.id) && !isBlank(record.id.trim())
}

export async function loadStartupSessionFromDisk(): Promise<
  Nullable<RestoredStartupChatDiskState>
> {
  try {
    markChatStartup('chat-startup-session:request')
    const result = await rendererIpc.chat.loadStartupSessionState()
    markChatStartup('chat-startup-session:response')
    if (!result.ok || !result.data.activeEntry) return null

    const session = restoreSessionDataFromDisk(result.data.activeEntry.data)
    markChatStartup('chat-startup-session:restored')
    if (!session) return null

    const [reconciled] = await reconcileSessionsPendingInteractionWithMain([session])
    markChatStartup('chat-startup-session:pending-reconciled')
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

export async function loadAllSessionsFromDisk(): Promise<Nullable<RestoredChatDiskState>> {
  try {
    markChatStartup('chat-all-sessions:request')
    const result = await rendererIpc.chat.loadAllSessionStates()
    markChatStartup('chat-all-sessions:response')
    if (!result.ok || isEmpty(result.data)) return null

    const sessions = result.data.flatMap(({ data }) => {
      const session = restoreSessionDataFromDisk(data)
      return session ? [session] : []
    })

    const startupSessions = chooseRestoredChatSessionsForStartup(sessions)
    if (isEmpty(startupSessions)) return null

    const reconciled = await reconcileSessionsPendingInteractionWithMain(startupSessions)
    const sorted = sortSessions(reconciled)
    markChatStartup('chat-all-sessions:restored')
    return { sessions: sorted, activeSessionId: sorted[0].id }
  } catch (error) {
    Log.tag('chat-persistence').error('loadAllSessionsFromDisk failed', { error })
    return null
  }
}
