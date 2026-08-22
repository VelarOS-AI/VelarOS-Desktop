import { useCallback, useMemo } from 'react'
import type { SystemBackgroundTaskRecord } from '@velaros-ai/system/contracts'

import { useChatSessionList } from '@hooks/chat/runtime/hooks/useChat'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

import { getSidebarBackgroundTaskSessionIds } from './backgroundTaskPresentation'
import { useBackgroundTasks } from './useBackgroundTasks'

interface BackgroundTasksPageModel {
  tasks: SystemBackgroundTaskRecord[]
  loading: boolean
  refresh: () => Promise<void>
  terminate: (task: SystemBackgroundTaskRecord, force?: boolean) => Promise<boolean>
}

export function useBackgroundTasksPageModel(): BackgroundTasksPageModel {
  const { messageLatest } = useStableGlobalMessageTranslate()
  const chatSessionList = useChatSessionList()
  const reportError = useCallback(
    (message: string): void => {
      messageLatest.current.error({ title: message, showClose: true })
    },
    [messageLatest]
  )
  const sessionIds = useMemo(
    () => getSidebarBackgroundTaskSessionIds(chatSessionList.folderGroups),
    [chatSessionList.folderGroups]
  )

  return useBackgroundTasks({ onError: reportError, sessionIds })
}
