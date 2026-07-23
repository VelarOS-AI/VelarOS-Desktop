import { useCallback } from 'react'

import { optionalWhenLazy } from '@velaros/core'
import { Result } from '@velaros/core/result'

import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

export interface UseChatMicrophoneSettingsActionReturn {
  openMicrophoneSettings: () => Promise<void>
}

export function useChatMicrophoneSettingsAction(): UseChatMicrophoneSettingsActionReturn {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()

  const openMicrophoneSettings = useCallback(async (): Promise<void> => {
    try {
      Result.unwrap(await rendererIpc.settings.openMicrophoneSettings())
    } catch (error) {
      messageLatest.current.error({
        title: tLatest.current('chat.voiceInputSettingsOpenFailed'),
        description: optionalWhenLazy(error instanceof Error, () => (error as Error).message),
      })
    }
  }, [])

  return {
    openMicrophoneSettings,
  }
}
