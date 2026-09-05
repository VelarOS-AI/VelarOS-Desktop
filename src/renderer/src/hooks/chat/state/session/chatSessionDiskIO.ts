import type { ChatFolderRegistrySnapshot } from '@velaros-ai/agent/protocol'
import { isBlank, isEmpty, isObject, isString, Log } from '@velaros-ai/core'
import { Result } from '@velaros-ai/core/result'

import { DefaultSystemConfig } from '@shared/constants/config'
import { rendererIpc } from '@/ipc'
import { getChatState } from '../../runtime/models/chatStore'
import { captureChatStreamRecoveryPendingState } from '../../runtime/models/chatStreamingStore'

import { reconcileSessionsPendingInteractionWithMain } from '../../runtime/ipc/chatSessionPendingInteractionEffects'
import type { ChatSession, ChatState, StoredChatSession } from '../../runtime/models/chatTypes'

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

function markChatStartup(name: string): void {
  globalThis.performance?.mark(`velaros:${name}`)
}

export function saveSessionToDisk(
  session: ChatSession,
  options: { truncateTimelines?: boolean } = {}
): void {
  // 事件应用可能同步触发多次 store 订阅；等当前投影步骤提交游标后再取同一份会话。
  void Promise.resolve().then(async () => {
    const latest = getChatState().sessions.find((entry) => entry.id === session.id)
    if (!latest) return
    const snapshot = serializeSessionForDiskSnapshot(latest, options)
    snapshot.session.streamRecoveryPendingState = captureChatStreamRecoveryPendingState(latest.id)
    Result.unwrap(await rendererIpc.chat.saveSessionState({
      sessionId: latest.id,
      snapshot,
    }))
  }).catch((error) => Log.tag('chat-persistence').error('会话快照写入失败，恢复日志尚未确认回收', { error, sessionId: session.id }))
}

export function saveSessionToDiskSync(session: ChatSession): void {
  const snapshot = serializeSessionForDiskSnapshot(session)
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
      memberExecutionBindings: folder.memberExecutionBindings.map((entry) => ({ ...entry })),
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

    return restoreSessionFromDisk(parsed as StoredChatSession)
  } catch (error) {
    Log.tag('chat-persistence').error('failed to parse session from disk', { error })
    return null
  }
}

/**
 * 扁平「一 session = 一工作区」，只要求会话有非空 id。
 */
function isFlatWorkspaceSessionRecord(value: unknown): boolean {
  if (!value || !isObject(value)) return false
  const record = value as Record<string, unknown>
  if (Object.hasOwn(record, 'kind')) return false
  if (isObject(record.runtime)) {
    const runtime = record.runtime as Record<string, unknown>
    if (
      Object.hasOwn(runtime, 'evidenceLedger') ||
      Object.hasOwn(runtime, 'stickyDockItems') ||
      Object.hasOwn(runtime, 'workspaceAutoApproval')
    )
      return false
  }
  return isString(record.id) && !isBlank(record.id.trim())
}

export async function loadStartupSessionFromDisk(
  _defaultRunStrategy = DefaultSystemConfig.thinkingDepth,
  engineMemberSessionIds?: ReadonlySet<string>
): Promise<Nullable<RestoredStartupChatDiskState>> {
  try {
    markChatStartup('chat-startup-session:request')
    const result = await rendererIpc.chat.loadStartupSessionState()
    markChatStartup('chat-startup-session:response')
    if (!result.ok || !result.data.activeEntry) return null

    const session = restoreSessionDataFromDisk(result.data.activeEntry.data)
    markChatStartup('chat-startup-session:restored')
    if (!session) return null

    const [reconciled] = await reconcileSessionsPendingInteractionWithMain(
      [session],
      engineMemberSessionIds
    )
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

export async function loadAllSessionsFromDisk(
  _defaultRunStrategy = DefaultSystemConfig.thinkingDepth,
  engineMemberSessionIds?: ReadonlySet<string>
): Promise<Nullable<RestoredChatDiskState>> {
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

    const reconciled = await reconcileSessionsPendingInteractionWithMain(
      startupSessions,
      engineMemberSessionIds
    )
    const sorted = sortSessions(reconciled)
    markChatStartup('chat-all-sessions:restored')
    return { sessions: sorted, activeSessionId: sorted[0].id }
  } catch (error) {
    Log.tag('chat-persistence').error('loadAllSessionsFromDisk failed', { error })
    return null
  }
}
