import { useEffect, useState } from 'react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type { ContentBlock } from '@velaros/core/types'

import { useLatest, useLockFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { persistSessionWorkspaceOverview } from '@hooks/workspace/sessionWorkspacePersistence'
import { rendererIpc } from '@/ipc'
type WorkspaceSwitchSuggestion = Extract<
  ContentBlock,
  { type: 'workspace-switch-suggestion' }
>['suggestion']

export type WorkspaceSwitchSuggestionStatus = 'idle' | 'switching' | 'done' | 'rejected'

interface UseWorkspaceSwitchSuggestionViewModelOptions {
  sessionId: string
  suggestion: WorkspaceSwitchSuggestion
}

export interface UseWorkspaceSwitchSuggestionViewModelReturn {
  approve: () => Promise<void>
  reject: () => void
  status: WorkspaceSwitchSuggestionStatus
}

export function useWorkspaceSwitchSuggestionViewModel({
  sessionId,
  suggestion,
}: UseWorkspaceSwitchSuggestionViewModelOptions): UseWorkspaceSwitchSuggestionViewModelReturn {
  const [status, setStatus] = useState<WorkspaceSwitchSuggestionStatus>('idle')
  const sessionIdRef = useLatest(sessionId)
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()

  useEffect(() => {
    setStatus('idle')
  }, [sessionId, suggestion.path])

  const approve = useLockFn(async (): Promise<void> => {
    if (status !== 'idle') return

    const owningSessionId = sessionId
    const targetPath = suggestion.path

    setStatus('switching')

    try {
      const overview = Result.unwrap(
        await rendererIpc.workspace.setActiveWorkspaceRoot(owningSessionId, targetPath)
      )

      if (sessionIdRef.current !== owningSessionId) {
        setStatus('idle')
        return
      }

      persistSessionWorkspaceOverview(owningSessionId, overview)
      setStatus('done')
      messageLatest.current.success({
        title: tLatest.current('workspaceSwitchSuggestion.switchedTitle'),
        description: tLatest.current('workspaceSwitchSuggestion.switchedDescription', {
          root: targetPath,
        }),
        duration: 2600,
      })
    } catch (error) {
      if (sessionIdRef.current !== owningSessionId) {
        setStatus('idle')
        return
      }

      const appError = AppError.from(error)
      setStatus('idle')
      messageLatest.current.open({
        title: tLatest.current('workspaceSwitchSuggestion.switchFailed'),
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
