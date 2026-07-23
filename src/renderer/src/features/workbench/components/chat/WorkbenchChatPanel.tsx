import { type ReactElement } from 'react'

import { AppError } from '@velaros/core/error'
import {
  WorkbenchChatPanel as WorkbenchProductChatPanel,
  type WorkbenchChatPanelProps,
} from '@velaros/workbench/components/chat/WorkbenchChatPanel'

import { useStableWorkbenchMessageTranslate } from '@/runtime/workbench/useStableWorkbenchMessaging'

export function WorkbenchChatPanel(props: WorkbenchChatPanelProps): ReactElement {
  const { tLatest, messageLatest } = useStableWorkbenchMessageTranslate()

  return (
    <WorkbenchProductChatPanel
      {...props}
      onArchiveError={(error) => {
        const appError = AppError.from(error)
        messageLatest.current.open({
          title: tLatest.current('sidebar.archiveErrorTitle'),
          description: appError.message.trim() || tLatest.current('sidebar.archiveErrorFallback'),
          tone:
            appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
          showClose: true,
        })
      }}
    />
  )
}
