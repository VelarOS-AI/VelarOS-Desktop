import { useCallback } from 'react'
import { rendererIpc } from '@/ipc'

import { Result } from '@shared/result'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

interface UseChatMicrophoneSettingsActionReturn {
  openMicrophoneSettings: () => Promise<void>
}

export function useChatMicrophoneSettingsAction(): UseChatMicrophoneSettingsActionReturn {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()

  const openMicrophoneSettings = useCallback(async (): Promise<void> => {
    try {
      Result.unwrap(await rendererIpc.openMicrophoneSettings())
    } catch (error) {
      messageLatest.current.error({
        title: tLatest.current('chat.voiceInputSettingsOpenFailed'),
        description: error instanceof Error ? error.message : undefined,
      })
    }
  }, [])

  return {
    openMicrophoneSettings,
  }
}
