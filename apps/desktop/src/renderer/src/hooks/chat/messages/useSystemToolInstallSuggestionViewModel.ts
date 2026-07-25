import { useEffect, useState } from 'react'
import type {
  SystemToolInstallSuggestionStatus,
  SystemToolInstallSuggestionView,
} from '@velaros-ai/conversation-ui'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type { ContentBlock } from '@velaros-ai/core/types'

import { useLatest, useLockFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

export type { SystemToolInstallSuggestionStatus }

type SystemToolInstallSuggestion = Extract<
  ContentBlock,
  { type: 'system-tool-install-suggestion' }
>['suggestion']

interface UseSystemToolInstallSuggestionViewModelOptions {
  suggestion: SystemToolInstallSuggestion
}

/** 宿主 hook 的输出即投影层 `SystemToolInstallSuggestionView`（单源）。 */
export type UseSystemToolInstallSuggestionViewModelReturn = SystemToolInstallSuggestionView

export function useSystemToolInstallSuggestionViewModel({
  suggestion,
}: UseSystemToolInstallSuggestionViewModelOptions): UseSystemToolInstallSuggestionViewModelReturn {
  const [status, setStatus] = useState<SystemToolInstallSuggestionStatus>('idle')
  const suggestionIdRef = useLatest(suggestion.id)
  const suggestionLatest = useLatest(suggestion)
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()

  useEffect(() => {
    setStatus('idle')
  }, [suggestion.id])

  const canInstall = suggestion.installAvailable && !!suggestion.installCommand

  const install = useLockFn(async (): Promise<void> => {
    if (!canInstall || status === 'installing' || status === 'installed') return

    setStatus('installing')

    const owningSuggestionId = suggestion.id

    try {
      const result = Result.unwrap(
        await rendererIpc.settings.installSystemTool({
          suggestionId: owningSuggestionId,
        })
      )

      if (suggestionIdRef.current !== owningSuggestionId) {
        setStatus('idle')
        return
      }

      if (result.installed) {
        setStatus('installed')
        const label = suggestionLatest.current.label
        messageLatest.current.success({
          title: tLatest.current('systemToolInstall.readyTitle'),
          description: tLatest.current('systemToolInstall.installedSummary', { label }),
          duration: 3200,
        })
        return
      }

      setStatus('failed')
      messageLatest.current.open({
        title: tLatest.current('systemToolInstall.commandStillMissingTitle'),
        description: tLatest.current('systemToolInstall.commandStillMissingDescription', {
          label: suggestionLatest.current.label,
        }),
        tone: 'warning',
        showClose: true,
      })
    } catch (error) {
      if (suggestionIdRef.current !== owningSuggestionId) {
        setStatus('idle')
        return
      }

      const appError = AppError.from(error)
      setStatus('failed')
      messageLatest.current.open({
        title: tLatest.current('systemToolInstall.installFailed'),
        description: appError.message,
        tone: 'error',
        showClose: true,
      })
    }
  })

  return {
    canInstall,
    install,
    status,
  }
}
