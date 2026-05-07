import { useState } from 'react'
import useLockFn from 'ahooks/lib/useLockFn'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { ContentBlock } from '@shared/types'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'

type SystemToolInstallSuggestion = Extract<
  ContentBlock,
  { type: 'system-tool-install-suggestion' }
>['suggestion']

export type SystemToolInstallSuggestionStatus = 'idle' | 'installing' | 'installed' | 'failed'

interface UseSystemToolInstallSuggestionViewModelOptions {
  suggestion: SystemToolInstallSuggestion
}

interface UseSystemToolInstallSuggestionViewModelReturn {
  canInstall: boolean
  install: () => Promise<void>
  status: SystemToolInstallSuggestionStatus
}

export function useSystemToolInstallSuggestionViewModel({
  suggestion,
}: UseSystemToolInstallSuggestionViewModelOptions): UseSystemToolInstallSuggestionViewModelReturn {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [status, setStatus] = useState<SystemToolInstallSuggestionStatus>('idle')
  const canInstall = suggestion.installAvailable && !!suggestion.installCommand

  const install = useLockFn(async (): Promise<void> => {
    if (!canInstall || status === 'installing' || status === 'installed') {
      return
    }

    setStatus('installing')

    try {
      const result = Result.unwrap(
        await window.api.installSystemTool({
          suggestionId: suggestion.id,
        })
      )

      if (result.installed) {
        setStatus('installed')
        message.success({
          title: t('systemToolInstall.readyTitle'),
          description: t('systemToolInstall.installedSummary', { label: suggestion.label }),
          duration: 3200,
        })
        return
      }

      setStatus('failed')
      message.open({
        title: t('systemToolInstall.commandStillMissingTitle'),
        description: t('systemToolInstall.commandStillMissingDescription', {
          label: suggestion.label,
        }),
        tone: 'warning',
        showClose: true,
      })
    } catch (error) {
      const appError = AppError.from(error)
      setStatus('failed')
      message.open({
        title: t('systemToolInstall.installFailed'),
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
