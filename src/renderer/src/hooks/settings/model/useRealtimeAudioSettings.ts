import { useEffect, useState } from 'react'

import { DefaultSystemConfig } from '@velaros/core/constants/config'
import type {
  RealtimeAudioSettingsSnapshot,
  SystemDirectRealtimeAudioProviderId,
  SystemRealtimeAudioConfig,
  SystemRealtimeAudioProviderConfig,
  SystemRealtimeAudioProviderId,
} from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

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
  saving: boolean
  message: Nullable<string>
  setEnabled: (enabled: boolean) => void
  setProvider: (provider: SystemRealtimeAudioProviderId) => void
  setProviderConfig: (patch: Partial<SystemRealtimeAudioProviderConfig>) => void
  setAPIKey: (value: string) => void
  save: () => Promise<void>
  clearAPIKey: () => Promise<void>
}

export function useRealtimeAudioSettings(): RealtimeAudioSettingsModel {
  const [config, setConfigState] = useState<SystemRealtimeAudioConfig>(
    DefaultSystemConfig.realtimeAudio
  )
  const [apiKey, setAPIKeyState] = useState('')
  const [apiKeyConfiguredByProvider, setAPIKeyConfiguredByProvider] = useState(EmptyConfiguredState)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<Nullable<string>>(null)

  const applySnapshot = useMemoizedFn((snapshot: RealtimeAudioSettingsSnapshot): void => {
    const { apiKeyConfigured, ...nextConfig } = snapshot
    setConfigState(nextConfig)
    setAPIKeyConfiguredByProvider(apiKeyConfigured)
  })

  useEffect(() => {
    let alive = true
    void rendererIpc.settings
      .getRealtimeAudioSettings()
      .then((result) => {
        if (!alive) return
        if (result.ok) applySnapshot(result.data)
        else setMessage(result.error.message)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [applySnapshot])

  const setEnabled = useMemoizedFn((enabled: boolean): void => {
    setConfigState((current) => ({ ...current, enabled }))
    setMessage(null)
  })

  const setProvider = useMemoizedFn((provider: SystemRealtimeAudioProviderId): void => {
    setConfigState((current) => ({ ...current, provider }))
    setAPIKeyState('')
    setMessage(null)
  })

  const setProviderConfig = useMemoizedFn(
    (patch: Partial<SystemRealtimeAudioProviderConfig>): void => {
      setConfigState((current) => {
        if (current.provider === 'velar') return current
        return {
          ...current,
          providers: {
            ...current.providers,
            [current.provider]: {
              ...current.providers[current.provider],
              ...patch,
            },
          },
        }
      })
      setMessage(null)
    }
  )

  const setAPIKey = useMemoizedFn((value: string): void => {
    setAPIKeyState(value)
    setMessage(null)
  })

  const save = useMemoizedFn(async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    setMessage(null)
    try {
      const directProvider = config.provider === 'velar' ? undefined : config.provider
      const result = await rendererIpc.settings.updateRealtimeAudioSettings({
        config,
        apiKey: directProvider ? apiKey.trim() || undefined : undefined,
        apiKeyProvider: directProvider,
      })
      if (!result.ok) {
        setMessage(result.error.message)
        return
      }
      applySnapshot(result.data)
      setAPIKeyState('')
      setMessage('saved')
    } finally {
      setSaving(false)
    }
  })

  const clearAPIKey = useMemoizedFn(async (): Promise<void> => {
    if (saving || config.provider === 'velar') return
    setSaving(true)
    setMessage(null)
    try {
      const result = await rendererIpc.settings.updateRealtimeAudioSettings({
        config,
        apiKeyProvider: config.provider,
        clearApiKey: true,
      })
      if (!result.ok) {
        setMessage(result.error.message)
        return
      }
      applySnapshot(result.data)
      setAPIKeyState('')
      setMessage('cleared')
    } finally {
      setSaving(false)
    }
  })

  const activeProfile = config.provider === 'velar' ? null : config.providers[config.provider]
  return {
    config,
    activeProfile,
    apiKey,
    apiKeyConfigured:
      config.provider === 'velar' ? false : apiKeyConfiguredByProvider[config.provider],
    loading,
    saving,
    message,
    setEnabled,
    setProvider,
    setProviderConfig,
    setAPIKey,
    save,
    clearAPIKey,
  }
}
