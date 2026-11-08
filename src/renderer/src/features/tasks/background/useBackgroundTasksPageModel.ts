import { useCallback, useMemo } from 'react'

import { useChatSessionList } from '@/hooks/chat/runtime/hooks/useChat'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'

import { getSidebarBackgroundTaskSessionIds } from './backgroundTaskPresentation'
import { useBackgroundTasks } from './useBackgroundTasks'

export function useBackgroundTasksPageModel(): ReturnType<typeof useBackgroundTasks> {
  const { locale, messageLatest } = useStableGlobalMessageTranslate()
  const chatSessionList = useChatSessionList()
  const reportError = useCallback(
    (error: unknown): void => {
      messageLatest.current.error({
        title: translateAppErrorMessage(locale, error),
        showClose: true,
      })
    },
    [locale, messageLatest]
  )
  const sessionIds = useMemo(
    () => getSidebarBackgroundTaskSessionIds(chatSessionList.folderGroups),
    [chatSessionList.folderGroups]
  )

  return useBackgroundTasks({ onError: reportError, sessionIds })
}
