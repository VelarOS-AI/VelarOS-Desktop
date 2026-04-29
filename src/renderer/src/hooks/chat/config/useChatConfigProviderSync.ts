import { useCallback, useEffect, useRef } from 'react'
import type { Result } from '@shared/result'
import type { AgentProviderRuntimeConfig, ChatConfig, ChatProviderId } from '@shared/types'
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
  const pendingProviderSyncTimersRef = useRef(new Map<ChatProviderId, number>())
  const providerRuntimeConfigsRef = useRef(providerRuntimeConfigs)

  useEffect(() => {
    providerRuntimeConfigsRef.current = providerRuntimeConfigs
  }, [providerRuntimeConfigs])

  const scheduleProviderRuntimeSync = useCallback(
    (nextConfig: ChatConfig): void => {
      const pendingTimer = pendingProviderSyncTimersRef.current.get(nextConfig.provider)
      if (pendingTimer) {
        window.clearTimeout(pendingTimer)
      }

      const timer = window.setTimeout(() => {
        const runtimeConfig = providerRuntimeConfigsRef.current.find(
          (item) => item.provider === nextConfig.provider
        )

        if (
          runtimeConfig &&
          runtimeConfig.apiKey === nextConfig.apiKey &&
          runtimeConfig.baseURL === nextConfig.baseURL &&
          runtimeConfig.defaultModel === nextConfig.model
        ) {
          pendingProviderSyncTimersRef.current.delete(nextConfig.provider)
          return
        }

        void setProviderRuntimeConfig(nextConfig.provider, {
          enabled: true,
          apiKey: nextConfig.apiKey,
          baseURL: nextConfig.baseURL,
          defaultModel: nextConfig.model,
        })

        pendingProviderSyncTimersRef.current.delete(nextConfig.provider)
      }, SaveDebounceMs)

      pendingProviderSyncTimersRef.current.set(nextConfig.provider, timer)
    },
    [setProviderRuntimeConfig]
  )

  useEffect(
    () => () => {
      pendingProviderSyncTimersRef.current.forEach((timer) => {
        window.clearTimeout(timer)
      })
      pendingProviderSyncTimersRef.current.clear()
    },
    []
  )

  return scheduleProviderRuntimeSync
}
