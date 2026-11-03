import { useCallback, useRef, useState } from 'react'
import type { ChatConfig } from '@velaros/ipc'
import { useDebounceFn, useLatest, useMemoizedFn, useUnmount } from 'ahooks'

import { AppError } from '@velaros-ai/velaros/core/error'
import type { AgentProviderRuntimeConfig } from '@velaros-ai/velaros/model/contracts'

import { useMonotonicAsyncRequest } from '@/hooks/useMonotonicAsyncRequest'
import { rendererIpc } from '@/ipc'

import {
  type ChatConfigSaveState,
  normalizeChatConfig,
  type PersistStrategy,
  SaveDebounceMs,
  serializeChatConfig,
} from './chatConfig.shared'
import type { ChatConfigPersistOptions, Translate } from './chatConfigState.shared'

interface UseChatConfigPersistenceOptions {
  t: Translate
  onErrorChange: (error: Nullable<AppError>) => void
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
}

interface UseChatConfigPersistenceReturn {
  isSaving: boolean
  saveState: ChatConfigSaveState
  persistConfig: (nextConfig: ChatConfig, options?: ChatConfigPersistOptions) => Promise<boolean>
  persistByStrategy: (nextConfig: ChatConfig, strategy: PersistStrategy) => Promise<void>
  rememberPersistedConfig: (config: ChatConfig) => void
}

export function useChatConfigPersistence({
  t,
  onErrorChange,
  providerRuntimeConfigs,
}: UseChatConfigPersistenceOptions): UseChatConfigPersistenceReturn {
  const [isSaving, setIsSaving] = useState(false)
  const [saveState, setSaveState] = useState<ChatConfigSaveState>({
    status: 'idle',
    message: null,
  })
  const { start, isActive, completeIfActive } = useMonotonicAsyncRequest()
  const lastPersistedConfigRef = useRef('')
  const debouncedPersistConfigRef = useRef<ChatConfig>(null)
  const onErrorChangeLatest = useLatest(onErrorChange)

  const rememberPersistedConfig = useCallback((config: ChatConfig): void => {
    lastPersistedConfigRef.current = serializeChatConfig(config)
  }, [])

  const persistConfig = useCallback(
    async (nextConfig: ChatConfig, options?: ChatConfigPersistOptions): Promise<boolean> => {
      const normalizedConfig = normalizeChatConfig(nextConfig, providerRuntimeConfigs)
      const serialized = serializeChatConfig(normalizedConfig)

      if (serialized === lastPersistedConfigRef.current) {
        if (!options?.silent) {
          onErrorChangeLatest.current(null)
          setIsSaving(false)
          setSaveState({
            status: 'idle',
            message: null,
          })
        }
        return true
      }

      const generation = start()

      if (!options?.silent) {
        setIsSaving(true)
        setSaveState({
          status: 'saving',
          message: t('common.saving'),
        })
      }

      try {
        const result = await rendererIpc.settings.setChatConfig(normalizedConfig)

        if (!isActive(generation)) return result.ok

        if (result.ok) {
          lastPersistedConfigRef.current = serialized
          onErrorChangeLatest.current(null)
          if (!options?.silent) {
            setSaveState({
              status: 'saved',
              message: t('common.saved'),
            })
          }
          return true
        }

        const appError = AppError.fromJSON(result.error)
        onErrorChangeLatest.current(appError)
        if (!options?.silent) {
          setSaveState({
            status: 'error',
            message: appError.message,
          })
        }
        return false
      } catch (persistError: any) {
        if (!isActive(generation)) return false

        const appError = AppError.from(persistError, 'IPC')
        onErrorChangeLatest.current(appError)
        if (!options?.silent) {
          setSaveState({
            status: 'error',
            message: appError.message,
          })
        }
        return false
      } finally {
        completeIfActive(generation, () => setIsSaving(false))
      }
    },
    [completeIfActive, isActive, onErrorChangeLatest, providerRuntimeConfigs, start, t]
  )

  const persistConfigLatest = useLatest(persistConfig)

  const flushDebouncedPersist = useMemoizedFn(() => {
    const next = debouncedPersistConfigRef.current
    debouncedPersistConfigRef.current = null
    if (next) {
      void persistConfigLatest.current(next)
    }
  })

  const { run: scheduleDebouncedPersist, cancel: cancelDebouncedPersist } = useDebounceFn(
    flushDebouncedPersist,
    { wait: SaveDebounceMs }
  )

  useUnmount(cancelDebouncedPersist)

  const persistByStrategy = useCallback(
    async (nextConfig: ChatConfig, strategy: PersistStrategy): Promise<void> => {
      cancelDebouncedPersist()

      if (strategy === 'immediate') {
        await persistConfig(nextConfig)
        return
      }

      debouncedPersistConfigRef.current = nextConfig
      scheduleDebouncedPersist()
    },
    [cancelDebouncedPersist, persistConfig, scheduleDebouncedPersist]
  )

  return {
    isSaving,
    saveState,
    persistConfig,
    persistByStrategy,
    rememberPersistedConfig,
  }
}
