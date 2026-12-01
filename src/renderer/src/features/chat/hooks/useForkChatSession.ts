/** 保存所选回答并在主进程发布新会话后登记到侧边栏。 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { getChatState, setChatState, useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { sortSessions } from '@/hooks/chat/state/session/chatFolderState'
import {
  flushSessionToDisk,
  restoreSessionDataFromDisk,
} from '@/hooks/chat/state/session/chatSessionDiskIO'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

export function useForkChatSession(
  sessionId: string,
  messageId: string
): {
  canFork: boolean
  isForking: boolean
  fork: () => Promise<void>
} {
  const { locale, t } = useI18n()
  const globalMessage = useGlobalMessage()
  const navigate = useNavigate()
  const [isForking, setIsForking] = useState(false)
  const canFork = useChatStore((state) => {
    if (!state.diskSessionHydrated) return false
    const session = state.chat.sessions.find((entry) => entry.id === sessionId)
    return Boolean(
      session &&
        !session.corrupted &&
        session.archivedAt === null &&
        session.messageRunMarkers.some(
          (marker) => marker.messageId === messageId && marker.status === 'completed'
        )
    )
  })

  const fork = async (): Promise<void> => {
    if (!canFork || isForking) return
    const previousSelection = getChatState().activeSessionId
    setIsForking(true)
    try {
      await flushSessionToDisk(sessionId)
      const entry = Result.unwrap(await rendererIpc.chat.forkSession({ sessionId, messageId }))
      const { session } = restoreSessionDataFromDisk(entry)
      const select = getChatState().activeSessionId === previousSelection
      setChatState((state) => {
        const folderId = state.folders.some(
          (folder) => folder.id === session.folderId && folder.archivedAt === null
        )
          ? session.folderId
          : null
        return {
          ...state,
          sessions: sortSessions([{ ...session, folderId }, ...state.sessions]),
          activeSessionId: select ? session.id : state.activeSessionId,
          folders: state.folders.map((folder) =>
            folder.id === folderId
              ? { ...folder, memberSessionIds: [...folder.memberSessionIds, session.id] }
              : folder
          ),
        }
      })
      if (select) void navigate('/chat')
    } catch (error) {
      Log.tag('ChatFork').caught('创建会话分支失败', error)
      globalMessage.error({
        title: t('workspace.operationFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    } finally {
      setIsForking(false)
    }
  }
  return { canFork, isForking, fork }
}
