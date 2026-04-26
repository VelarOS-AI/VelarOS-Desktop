import { useCallback, useEffect, useRef } from 'react'
import type { Result } from '@shared/result'
import type { AgentProviderRuntimeConfig, ChatConfig } from '@shared/types'
import { SaveDebounceMs } from './chatConfig.shared'

interface UseChatConfigProviderSyncOptions {
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<AgentProviderRuntimeConfig>
  ) => Promise<Result<void>>
}

export function useChatConfigProviderSync({
  providerRuntimeConfigs,
  setProviderRuntimeConfig,
}: UseChatConfigProviderSyncOptions): (nextConfig: ChatConfig) => void {
  const pendingProviderSyncTimerRef = useRef<number | null>(null)

  const scheduleProviderRuntimeSync = useCallback(
    (nextConfig: ChatConfig): void => {
      if (pendingProviderSyncTimerRef.current) {
        window.clearTimeout(pendingProviderSyncTimerRef.current)
      }

      pendingProviderSyncTimerRef.current = window.setTimeout(() => {
        const runtimeConfig = providerRuntimeConfigs.find(
          (item) => item.provider === nextConfig.provider
        )

        if (!runtimeConfig) {
          pendingProviderSyncTimerRef.current = null
          return
        }

        if (
          runtimeConfig.apiKey === nextConfig.apiKey &&
          runtimeConfig.baseURL === nextConfig.baseURL &&
          runtimeConfig.defaultModel === nextConfig.model
        ) {
          pendingProviderSyncTimerRef.current = null
          return
        }

        void setProviderRuntimeConfig(runtimeConfig.provider, {
          enabled: true,
          apiKey: nextConfig.apiKey,
          baseURL: nextConfig.baseURL,
          defaultModel: nextConfig.model,
        })

        pendingProviderSyncTimerRef.current = null
      }, SaveDebounceMs)
    },
    [providerRuntimeConfigs, setProviderRuntimeConfig]
  )

  useEffect(
    () => () => {
      if (pendingProviderSyncTimerRef.current) {
        window.clearTimeout(pendingProviderSyncTimerRef.current)
      }
    },
    []
  )

  return scheduleProviderRuntimeSync
}
