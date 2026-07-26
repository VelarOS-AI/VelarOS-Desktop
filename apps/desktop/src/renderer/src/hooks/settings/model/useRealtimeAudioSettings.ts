import { useEffect, useRef, useState } from 'react'
import { isBlank, Log } from '@velaros-ai/core'

import type { RealtimeAudioSettingsSnapshot } from '@velaros/ipc'
import { type RealtimeAudioSettingsUpdateRequest, type SystemDirectRealtimeAudioProviderId, type SystemRealtimeAudioConfig, type SystemRealtimeAudioProviderConfig, type SystemRealtimeAudioProviderId } from '@velaros/ipc'

import { DefaultSystemConfig } from '@shared/constants/config'
import { useMemoizedFn } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

const log = Log.tag('realtime-audio-settings')

const EmptyConfiguredState: Record<SystemDirectRealtimeAudioProviderId, boolean> = {
  openai: false,
  google: false,
}

export interface RealtimeAudioSettingsModel {
  config: SystemRealtimeAudioConfig
  activeProfile: Nullable<SystemRealtimeAudioProviderConfig>
  apiKey: string
  apiKeyConfigured: boolean
  loading: boolean
  setEnabled: (enabled: boolean) => void
  setProvider: (provider: SystemRealtimeAudioProviderId) => void
  setProviderConfig: (patch: Partial<SystemRealtimeAudioProviderConfig>) => void
  commitProviderConfig: (patch?: Partial<SystemRealtimeAudioProviderConfig>) => void
  setAPIKey: (value: string) => void
  commitAPIKey: () => void
  clearAPIKey: () => void
}

export function useRealtimeAudioSettings(): RealtimeAudioSettingsModel {
  const [config, setConfigState] = useState<SystemRealtimeAudioConfig>(
    DefaultSystemConfig.realtimeAudio
  )
  const [apiKey, setAPIKeyState] = useState('')
  const [apiKeyConfiguredByProvider, setAPIKeyConfiguredByProvider] = useState(EmptyConfiguredState)
  const [loading, setLoading] = useState(true)
  const configRef = useRef(config)
  const apiKeyRef = useRef('')
  const mutationSequenceRef = useRef(0)
  const mutationQueueRef = useRef<Promise<void>>(Promise.resolve())

  const applySnapshot = useMemoizedFn((snapshot: RealtimeAudioSettingsSnapshot): void => {
    const { apiKeyConfigured, ...nextConfig } = snapshot
    configRef.current = nextConfig
    setConfigState(nextConfig)
    setAPIKeyConfiguredByProvider(apiKeyConfigured)
  })

  const refreshAfterFailure = useMemoizedFn(async (sequence: number): Promise<void> => {
    if (sequence !== mutationSequenceRef.current) return
    try {
      const result = await rendererIpc.settings.getRealtimeAudioSettings()
      if (sequence !== mutationSequenceRef.current) return
      if (result.ok) applySnapshot(result.data)
      else log.warn('刷新哈基米实时语音设置失败', result.error)
    } catch (error) {
      log.warn('刷新哈基米实时语音设置失败', error)
    }
  })

  const enqueueUpdate = useMemoizedFn(
    (request: RealtimeAudioSettingsUpdateRequest, onSuccess?: () => void): void => {
      const sequence = ++mutationSequenceRef.current
      mutationQueueRef.current = mutationQueueRef.current.then(async () => {
        try {
          const result = await rendererIpc.settings.updateRealtimeAudioSettings(request)
          if (!result.ok) {
            log.warn('自动保存哈基米实时语音设置失败', result.error)
            await refreshAfterFailure(sequence)
            return
          }
          onSuccess?.()
          if (sequence === mutationSequenceRef.current) applySnapshot(result.data)
        } catch (error) {
          log.warn('自动保存哈基米实时语音设置失败', error)
          await refreshAfterFailure(sequence)
        }
      })
    }
  )

  const setLocalConfig = useMemoizedFn((nextConfig: SystemRealtimeAudioConfig): void => {
    configRef.current = nextConfig
    setConfigState(nextConfig)
  })

  const persistConfig = useMemoizedFn((nextConfig: SystemRealtimeAudioConfig): void => {
    setLocalConfig(nextConfig)
    enqueueUpdate({ config: nextConfig })
  })

  useEffect(() => {
    let alive = true
    void rendererIpc.settings
      .getRealtimeAudioSettings()
      .then((result) => {
        if (!alive) return
        if (result.ok) applySnapshot(result.data)
        else log.warn('读取哈基米实时语音设置失败', result.error)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [applySnapshot])

  const setEnabled = useMemoizedFn((enabled: boolean): void => {
    persistConfig({ ...configRef.current, enabled })
  })

  const setProvider = useMemoizedFn((provider: SystemRealtimeAudioProviderId): void => {
    persistConfig({ ...configRef.current, provider })
    apiKeyRef.current = ''
    setAPIKeyState('')
  })

  const setProviderConfig = useMemoizedFn(
    (patch: Partial<SystemRealtimeAudioProviderConfig>): void => {
      const current = configRef.current
      if (current.provider === 'velar') return
      setLocalConfig({
        ...current,
        providers: {
          ...current.providers,
          [current.provider]: {
            ...current.providers[current.provider],
            ...patch,
          },
        },
      })
    }
  )

  const commitProviderConfig = useMemoizedFn(
    (patch?: Partial<SystemRealtimeAudioProviderConfig>): void => {
      if (patch) setProviderConfig(patch)
      enqueueUpdate({ config: configRef.current })
    }
  )

  const setAPIKey = useMemoizedFn((value: string): void => {
    apiKeyRef.current = value
    setAPIKeyState(value)
  })

  const commitAPIKey = useMemoizedFn((): void => {
    const provider = configRef.current.provider
    const nextAPIKey = apiKeyRef.current.trim()
    if (provider === 'velar' || isBlank(nextAPIKey)) return
    enqueueUpdate(
      {
        config: configRef.current,
        apiKey: nextAPIKey,
        apiKeyProvider: provider,
      },
      () => {
        if (apiKeyRef.current.trim() !== nextAPIKey) return
        apiKeyRef.current = ''
        setAPIKeyState('')
      }
    )
  })

  const clearAPIKey = useMemoizedFn((): void => {
    const provider = configRef.current.provider
    if (provider === 'velar') return
    enqueueUpdate({
      config: configRef.current,
      apiKeyProvider: provider,
      clearApiKey: true,
    })
  })

  const activeProfile = config.provider === 'velar' ? null : config.providers[config.provider]
  return {
    config,
    activeProfile,
    apiKey,
    apiKeyConfigured:
      config.provider === 'velar' ? false : apiKeyConfiguredByProvider[config.provider],
    loading,
    setEnabled,
    setProvider,
    setProviderConfig,
    commitProviderConfig,
    setAPIKey,
    commitAPIKey,
    clearAPIKey,
  }
}
