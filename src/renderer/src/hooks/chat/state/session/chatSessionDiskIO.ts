import type { ChatSessionStateDiskEntry, TeamCatalog } from '@velaros/ipc'
import type { ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

import { isBlank, isEmpty, isPlainObject, isString, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import {
  assertTeamSessionDescriptor,
  createTeamSessionProjection,
} from '@/features/teams/teamCatalogStore'
import { rendererIpc } from '@/ipc'

import { waitForComposerFiles } from '../../composer/composerPersistence'
import {
  prepareQueuedComposerDrafts,
  queuedComposerDraftStore,
} from '../../composer/QueuedComposerDraftStore'
import {
  installComposerDraft,
  prepareComposerDraft,
  snapshotComposerDraft,
} from '../../composer/useChatComposerDraftState'
import { reconcileSessionsPendingInteractionWithMain } from '../../runtime/ipc/chatSessionPendingInteractionEffects'
import { getChatState } from '../../runtime/models/chatStore'
import { captureChatStreamRecoveryPendingState } from '../../runtime/models/chatStreamingStore'
import type { ChatSession, ChatState, StoredChatSession } from '../../runtime/models/chatTypes'

import { sortSessions } from './chatFolderState'
import { restoreSessionFromDisk, serializeSessionForDiskSnapshot } from './chatSessionPersistence'
import { chooseRestoredChatSessionsForStartup } from './chatSessionPersistencePolicy.pure'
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

export function flushSessionToDisk(sessionId: string): Promise<void> {
  return sessionSaveQueue.flush(sessionId)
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
  Result.unwrap(
    rendererIpc.chat.saveSessionStateSync({
      sessionId: session.id,
      snapshot,
    })
  )
}

/** folder 注册表整表快照：虚拟文件夹元数据的唯一落盘真值。 */
export function serializeFolderRegistry(state: ChatState): ChatFolderRegistrySnapshot {
  const folders = state.folders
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
  const result = await rendererIpc.chat.loadFolderRegistry()
  return Result.unwrap(result)
}

interface RestoredSessionData {
  session: ChatSession
  composer?: {
    draft: ReturnType<typeof prepareComposerDraft>
    queue: ReturnType<typeof prepareQueuedComposerDrafts>
  }
}

interface StoredSessionComposer {
  draft: ReturnType<typeof snapshotComposerDraft>
  queue: ReturnType<typeof queuedComposerDraftStore.serialize>
}

function restoreSessionDataFromDisk(entry: ChatSessionStateDiskEntry): RestoredSessionData {
  const parsed = JSON.parse(entry.data) as unknown
  if (!isFlatWorkspaceSessionRecord(parsed))
    throw new AppError('VALIDATION', 'Unsupported persisted conversation format')

  const session = restoreSessionFromDisk(parsed as StoredChatSession, entry.payloads)
  const composer = (parsed as { composer?: StoredSessionComposer }).composer
  return {
    session,
    composer: composer
      ? {
          draft: prepareComposerDraft(composer.draft),
          queue: prepareQueuedComposerDrafts(composer.queue),
        }
      : undefined,
  }
}

function publishRestoredComposerDrafts(
  entries: RestoredSessionData[],
  isActive: () => boolean
): void {
  if (!isActive()) throw new AppError('EXECUTION_ABORTED', 'Conversation hydration was cancelled')
  for (const { session, composer } of entries) {
    if (!composer) continue
    installComposerDraft(session.id, composer.draft)
    queuedComposerDraftStore.install(session.id, composer.queue)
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

export async function loadStartupSessionFromDisk(
  onInteractionError: (error: unknown) => void,
  isActive: () => boolean,
  teamCatalog: Nullable<TeamCatalog> = null
): Promise<Nullable<RestoredStartupChatDiskState>> {
  markChatStartup('chat-startup-session:request')
  const result = await rendererIpc.chat.loadStartupSessionState()
  markChatStartup('chat-startup-session:response')
  const state = Result.unwrap(result)
  if (!state.activeEntry) return null

  const restored = restoreSessionDataFromDisk(state.activeEntry)
  if (!isAdmittedSession(restored.session, teamCatalog)) return null
  markChatStartup('chat-startup-session:restored')

  const [reconciled] = await reconcileSessionsPendingInteractionWithMain(
    [restored.session],
    onInteractionError
  )
  markChatStartup('chat-startup-session:pending-reconciled')
  publishRestoredComposerDrafts([restored], isActive)

  return {
    session: reconciled,
    activeSessionId: reconciled.id,
    sessionCount: state.sessionCount,
  }
}

export async function loadAllSessionsFromDisk(
  onInteractionError: (error: unknown) => void,
  isActive: () => boolean,
  teamCatalog: Nullable<TeamCatalog> = null
): Promise<Nullable<RestoredChatDiskState>> {
  markChatStartup('chat-all-sessions:request')
  const result = await rendererIpc.chat.loadAllSessionStates()
  markChatStartup('chat-all-sessions:response')
  const entries = Result.unwrap(result)
  const restored = entries
    .map(restoreSessionDataFromDisk)
    .filter((entry) => isAdmittedSession(entry.session, teamCatalog))
  const sessions = restored.map((entry) => entry.session)
  const restoredIds = new Set(sessions.map((session) => session.id))
  if (teamCatalog) {
    for (const team of teamCatalog.teams)
      for (const descriptor of team.sessions)
        if (!restoredIds.has(descriptor.id))
          sessions.push(createTeamSessionProjection(descriptor, teamCatalog))
  }

  const startupSessions = chooseRestoredChatSessionsForStartup(sessions)
  if (isEmpty(startupSessions)) return null

  const reconciled = await reconcileSessionsPendingInteractionWithMain(
    startupSessions,
    onInteractionError
  )
  const sorted = sortSessions(reconciled)
  publishRestoredComposerDrafts(restored, isActive)
  markChatStartup('chat-all-sessions:restored')
  return { sessions: sorted, activeSessionId: sorted[0].id }
}

/** 独立团队会话只能由规范目录认领；目录读取失败不会猜测归属。 */
function isAdmittedSession(session: ChatSession, catalog: Nullable<TeamCatalog>): boolean {
  if (session.folderId !== null) return true
  const descriptor = catalog?.teams
    .flatMap((team) => team.sessions)
    .find((entry) => entry.id === session.id)
  if (!descriptor) return false
  assertTeamSessionDescriptor(session, descriptor)
  return true
}
