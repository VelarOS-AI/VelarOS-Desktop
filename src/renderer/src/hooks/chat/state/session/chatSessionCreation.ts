// 工作区与人员共用会话登记，完整落盘后才发布可见分组。

import { isPresent } from '@velaros-ai/velaros/core'

import { userFacingError } from '@shared/UserFacingError'
import {
  bumpChatConversationVersion,
  chatStore,
  getDisplayedChatSession,
  setChatState,
} from '@/hooks/chat/runtime/models/chatStore'
import type { ChatState } from '@/hooks/chat/runtime/models/chatTypes'
import {
  saveFolderRegistryToDiskSync,
  saveSessionToDiskSync,
} from '@/hooks/chat/state/session/chatSessionDiskIO'

import { createFolder, createSession, type CreateSessionOptions } from './chatSessionFactories'

/** 不按目录或工具环境复用会话；每次开始工作都创建新的执行上下文。 */
export function startChatSession(
  options: CreateSessionOptions & { personId: Nullable<string> }
): string {
  const folderId = options.folderId
  const snapshot = chatStore.getState()
  if (!snapshot.diskSessionHydrated)
    throw userFacingError('VALIDATION', 'Cannot start work before the team registry is hydrated.', {
      key: 'errors.people.workStartFailed',
    })

  const state = snapshot.chat
  const existingFolder = isPresent(folderId)
    ? state.folders.find((folder) => folder.id === folderId)
    : undefined
  if (isPresent(folderId) && (!existingFolder || isPresent(existingFolder.archivedAt)))
    throw userFacingError('VALIDATION', 'The selected team is missing or archived.', {
      key: 'errors.people.teamUnavailable',
    })

  const folder = existingFolder ?? createFolder()
  const previousSession = getDisplayedChatSession(snapshot)
  const session = createSession({
    ...options,
    folderId: folder.id,
    selectedProvider: options.selectedProvider ?? previousSession.selectedProvider,
    selectedModel: options.selectedModel ?? previousSession.selectedModel,
  })
  const nextFolder = {
    ...folder,
    memberSessionIds: [...folder.memberSessionIds, session.id],
    activeMemberSessionId: session.id,
    updatedAt: session.createdAt,
  }
  const next: ChatState = {
    ...state,
    folders: existingFolder
      ? state.folders.map((entry) => (entry.id === folder.id ? nextFolder : entry))
      : [nextFolder, ...state.folders],
    sessions: [session, ...state.sessions],
    activeFolderId: folder.id,
  }

  // 先保存新会话，再原子登记成员；任一写入失败都保留现有可见结构。
  saveSessionToDiskSync(session)
  saveFolderRegistryToDiskSync(next)
  setChatState(next)
  bumpChatConversationVersion()
  return session.id
}
