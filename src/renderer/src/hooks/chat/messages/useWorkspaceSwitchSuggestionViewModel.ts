import { useState } from 'react'
import useLockFn from 'ahooks/lib/useLockFn'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { ContentBlock } from '@shared/types'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { persistSessionWorkspaceOverview } from '@/hooks/workspace/sessionWorkspacePersistence'

type WorkspaceSwitchSuggestion = Extract<
  ContentBlock,
  { type: 'workspace-switch-suggestion' }
>['suggestion']

export type WorkspaceSwitchSuggestionStatus = 'idle' | 'switching' | 'done' | 'rejected'

interface UseWorkspaceSwitchSuggestionViewModelOptions {
  sessionId: string
  suggestion: WorkspaceSwitchSuggestion
}

interface UseWorkspaceSwitchSuggestionViewModelReturn {
  approve: () => Promise<void>
  reject: () => void
  status: WorkspaceSwitchSuggestionStatus
}

export function useWorkspaceSwitchSuggestionViewModel({
  sessionId,
  suggestion,
}: UseWorkspaceSwitchSuggestionViewModelOptions): UseWorkspaceSwitchSuggestionViewModelReturn {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [status, setStatus] = useState<WorkspaceSwitchSuggestionStatus>('idle')

  const approve = useLockFn(async (): Promise<void> => {
    if (status !== 'idle') {
      return
    }

    setStatus('switching')

    try {
      const overview = Result.unwrap(
        await window.api.setActiveWorkspaceRoot(sessionId, suggestion.path)
      )
      persistSessionWorkspaceOverview(sessionId, overview)
      setStatus('done')
      message.success({
        title: t('workspaceSwitchSuggestion.switchedTitle'),
        description: t('workspaceSwitchSuggestion.switchedDescription', {
          root: suggestion.path,
        }),
        duration: 2600,
      })
    } catch (error) {
      const appError = AppError.from(error)
      setStatus('idle')
      message.open({
        title: t('workspaceSwitchSuggestion.switchFailed'),
        description: appError.message,
        tone: 'error',
        showClose: true,
      })
    }
  })

  const reject = (): void => {
    setStatus('rejected')
  }

  return {
    approve,
    reject,
    status,
  }
}
