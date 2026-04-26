import { useCallback, useEffect, useRef, useState } from 'react'
import { AppError } from '@shared/error'
import type { ChatConfig } from '@shared/types'
import {
  SaveDebounceMs,
  normalizeChatConfig,
  serializeChatConfig,
  type PersistStrategy,
  type ChatConfigSaveState,
} from './chatConfig.shared'
import type { ChatConfigPersistOptions, Translate } from './chatConfigState.shared'

interface UseChatConfigPersistenceOptions {
  t: Translate
  onErrorChange: (error: AppError | null) => void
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
}: UseChatConfigPersistenceOptions): UseChatConfigPersistenceReturn {
  const [isSaving, setIsSaving] = useState(false)
  const [saveState, setSaveState] = useState<ChatConfigSaveState>({
    status: 'idle',
    message: null,
  })
  const pendingSaveTimerRef = useRef<number | null>(null)
  const saveRequestIdRef = useRef(0)
  const lastPersistedConfigRef = useRef('')

  const rememberPersistedConfig = useCallback((config: ChatConfig): void => {
    lastPersistedConfigRef.current = serializeChatConfig(config)
  }, [])

  const persistConfig = useCallback(
    async (nextConfig: ChatConfig, options?: ChatConfigPersistOptions): Promise<boolean> => {
      const normalizedConfig = normalizeChatConfig(nextConfig)
      const serialized = serializeChatConfig(normalizedConfig)

      if (serialized === lastPersistedConfigRef.current) {
        if (!options?.silent) {
          onErrorChange(null)
          setIsSaving(false)
          setSaveState({
            status: 'idle',
            message: null,
          })
        }
        return true
      }

      const requestId = ++saveRequestIdRef.current

      if (!options?.silent) {
        setIsSaving(true)
        setSaveState({
          status: 'saving',
          message: t('common.saving'),
        })
      }

      try {
        const result = await window.api.setChatConfig(normalizedConfig)

        if (requestId !== saveRequestIdRef.current) {
          return result.ok
        }

        if (result.ok) {
          lastPersistedConfigRef.current = serialized
          onErrorChange(null)
          if (!options?.silent) {
            setSaveState({
              status: 'saved',
              message: t('common.saved'),
            })
          }
          return true
        }

        const appError = AppError.fromJSON(result.error)
        onErrorChange(appError)
        if (!options?.silent) {
          setSaveState({
            status: 'error',
            message: appError.message,
          })
        }
        return false
      } catch (persistError: unknown) {
        if (requestId !== saveRequestIdRef.current) {
          return false
        }

        const appError = AppError.from(persistError, 'IPC')
        onErrorChange(appError)
        if (!options?.silent) {
          setSaveState({
            status: 'error',
            message: appError.message,
          })
        }
        return false
      } finally {
        if (requestId === saveRequestIdRef.current) {
          setIsSaving(false)
        }
      }
    },
    [onErrorChange, t]
  )

  const persistByStrategy = useCallback(
    async (nextConfig: ChatConfig, strategy: PersistStrategy): Promise<void> => {
      if (pendingSaveTimerRef.current) {
        window.clearTimeout(pendingSaveTimerRef.current)
        pendingSaveTimerRef.current = null
      }

      if (strategy === 'immediate') {
        await persistConfig(nextConfig)
        return
      }

      pendingSaveTimerRef.current = window.setTimeout(() => {
        pendingSaveTimerRef.current = null
        void persistConfig(nextConfig)
      }, SaveDebounceMs)
    },
    [persistConfig]
  )

  useEffect(
    () => () => {
      if (pendingSaveTimerRef.current) {
        window.clearTimeout(pendingSaveTimerRef.current)
      }
    },
    []
  )

  return {
    isSaving,
    saveState,
    persistConfig,
    persistByStrategy,
    rememberPersistedConfig,
  }
}
