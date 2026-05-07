import { useCallback } from 'react'
import { Result } from '@shared/result'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'

interface UseChatMicrophoneSettingsActionReturn {
  openMicrophoneSettings: () => Promise<void>
}

export function useChatMicrophoneSettingsAction(): UseChatMicrophoneSettingsActionReturn {
  const { t } = useI18n()
  const globalMessage = useGlobalMessage()

  const openMicrophoneSettings = useCallback(async (): Promise<void> => {
    try {
      Result.unwrap(await window.api.openMicrophoneSettings())
    } catch (error) {
      globalMessage.error({
        title: t('chat.voiceInputSettingsOpenFailed'),
        description: error instanceof Error ? error.message : undefined,
      })
    }
  }, [globalMessage, t])

  return {
    openMicrophoneSettings,
  }
}
