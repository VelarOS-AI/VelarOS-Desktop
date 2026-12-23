import { ChatFolderRegistryVersion, type ChatSessionStateDiskEntry } from '@velaros/ipc'
import type { ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'
import type { AppLocale } from '@velaros/ipc/protocol'

import {
  isBlank,
  isEmpty,
  isArray,
  isFiniteNumber,
  isNonBlankString,
  isPlainObject,
  isString,
  Log,
} from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { translateMessage } from '@/i18n/core/i18n.shared'
import { rendererIpc } from '@/ipc'

import { waitForComposerFiles } from '../../composer/composerPersistence'
import {
  prepareQueuedComposerDrafts,
  queuedComposerDraftStore,
} from '../../composer/QueuedComposerDraftStore'
import {
  getComposerDraftFiles,
  installComposerDraft,
  prepareComposerDraft,
  snapshotComposerDraft,
} from '../../composer/useChatComposerDraftState'
import { reconcileSessionsPendingInteractionWithMain } from '../../runtime/ipc/chatSessionPendingInteractionEffects'
import { getChatState } from '../../runtime/models/chatStore'
import { captureChatStreamRecoveryPendingState } from '../../runtime/models/chatStreamingStore'
import type { ChatSession, ChatState, StoredChatSession } from '../../runtime/models/chatTypes'

import { sortSessions } from './chatFolderState'
import { createSession, makeTextBlock } from './chatSessionFactories'
import { restoreSessionFromDisk, serializeSessionForDiskSnapshot } from './chatSessionPersistence'
import { shouldPersistChatSessionToDisk } from './chatSessionPersistencePolicy.pure'
import { ChatSessionSaveQueue } from './ChatSessionSaveQueue'

const sessionSaveQueue = new ChatSessionSaveQueue(writeLatestSessionToDisk, (error, sessionId) => {
  Log.tag('chat-persistence').error('会话快照写入失败，恢复日志尚未确认回收', {
    error,
    sessionId,
  })
})

interface RestoredChatDiskState {
  sessions: ChatSession[]
}

interface RestoredStartupChatDiskState {
  session: ChatSession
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
  await waitForComposerFiles([
    ...getComposerDraftFiles(sessionId),
    ...queuedComposerDraftStore.snapshot(sessionId).drafts.flatMap((draft) => draft.files),
  ])
  const latest = getChatState().sessions.find((entry) => entry.id === sessionId)
  if (!latest) return
  if (!shouldPersistChatSessionToDisk(latest)) return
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
  if (!shouldPersistChatSessionToDisk(session)) return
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
  const activeSessionId = state.sessions.some((session) => session.id === state.activeSessionId)
    ? state.activeSessionId
    : null
  return {
    version: ChatFolderRegistryVersion,
    activeSessionId,
    folders: folders.map((folder) => ({
      id: folder.id,
      title: folder.title,
      isPinned: folder.isPinned,
      sidebarOrder: folder.sidebarOrder,
      archivedAt: folder.archivedAt,
      createdAt: folder.createdAt,
      updatedAt: folder.updatedAt,
      memberSessionIds: [...folder.memberSessionIds],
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

export function restoreSessionDataFromDisk(entry: ChatSessionStateDiskEntry): RestoredSessionData {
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

function restoreVisibleSession(
  entry: ChatSessionStateDiskEntry,
  locale: AppLocale
): Nullable<RestoredSessionData> {
  try {
    if (!entry.corrupted) return restoreSessionDataFromDisk(entry)
  } catch (error) {
    Log.tag('chat-persistence').warn('会话正文无法恢复，改为损坏摘要。', {
      sessionId: entry.sessionId,
      error,
    })
  }
  try {
    const value: unknown = JSON.parse(entry.data)
    if (!isPlainObject(value) || value.id !== entry.sessionId) return null
    const session = createSession({
      id: entry.sessionId,
      title: isNonBlankString(value.title)
        ? translateMessage(locale, 'chat.corruptedSessionTitle', { title: value.title })
        : translateMessage(locale, 'chat.damagedSession'),
      createdAt: isFiniteNumber(value.createdAt) ? value.createdAt : 0,
    })
    session.corrupted = true
    session.updatedAt = isFiniteNumber(value.updatedAt) ? value.updatedAt : session.createdAt
    session.messages = isArray(value.messages)
      ? value.messages.flatMap((message): ChatSession['messages'] => {
          if (
            !isPlainObject(message) ||
            !isString(message.id) ||
            !isFiniteNumber(message.timestamp) ||
            (message.role !== 'user' && message.role !== 'assistant') ||
            !isArray(message.blocks)
          )
            return []
          const blocks = message.blocks.flatMap((block) =>
            isPlainObject(block) && block.type === 'text' && isNonBlankString(block.text)
              ? [makeTextBlock(block.text)]
              : []
          )
          return blocks.length
            ? [{ id: message.id, timestamp: message.timestamp, role: message.role, blocks }]
            : []
        })
      : []
    return { session }
  } catch (error) {
    Log.tag('chat-persistence').warn('会话摘要无法显示，已隐藏。', {
      sessionId: entry.sessionId,
      error,
    })
    return null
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
  locale: AppLocale = 'zh-CN'
): Promise<Nullable<RestoredStartupChatDiskState>> {
  markChatStartup('chat-startup-session:request')
  const result = await rendererIpc.chat.loadStartupSessionState()
  markChatStartup('chat-startup-session:response')
  const state = Result.unwrap(result)
  if (!state.activeEntry) return null

  const restored = restoreVisibleSession(state.activeEntry, locale)
  if (!restored || restored.session.corrupted) return null
  markChatStartup('chat-startup-session:restored')

  const [reconciled] = await reconcileSessionsPendingInteractionWithMain(
    [restored.session],
    onInteractionError
  )
  markChatStartup('chat-startup-session:pending-reconciled')
  publishRestoredComposerDrafts([restored], isActive)

  return {
    session: reconciled,
    sessionCount: state.sessionCount,
  }
}

export async function loadAllSessionsFromDisk(
  onInteractionError: (error: unknown) => void,
  isActive: () => boolean,
  locale: AppLocale = 'zh-CN'
): Promise<Nullable<RestoredChatDiskState>> {
  markChatStartup('chat-all-sessions:request')
  const result = await rendererIpc.chat.loadAllSessionStates()
  markChatStartup('chat-all-sessions:response')
  const entries = Result.unwrap(result)
  const restored = entries.flatMap((entry) => {
    const visible = restoreVisibleSession(entry, locale)
    return visible ? [visible] : []
  })
  const sessions = restored.map((entry) => entry.session)
  if (isEmpty(sessions)) return null

  const reconciled = await reconcileSessionsPendingInteractionWithMain(
    sessions.filter((session) => !session.corrupted),
    onInteractionError
  )
  const sorted = sortSessions([...reconciled, ...sessions.filter((session) => session.corrupted)])
  publishRestoredComposerDrafts(restored, isActive)
  markChatStartup('chat-all-sessions:restored')
  return { sessions: sorted }
}
