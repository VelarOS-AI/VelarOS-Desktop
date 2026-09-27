import { useCallback, useRef } from 'react'
import type { ChatConfig } from '@velaros/ipc'

import type { Result } from '@velaros-ai/core/result'
import type { TimerLease } from '@velaros-ai/core/utils/TimerScope'
import type { AgentProviderRuntimeConfig, ChatProviderId } from '@velaros-ai/model/contracts'

import { useLatest, useTimerScope, useUnmount } from '@/hooks/generic'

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
  const timers = useTimerScope('useChatConfigProviderSync')
  const pendingProviderSyncTimersRef = useRef(new Map<ChatProviderId, TimerLease>())
  const providerRuntimeConfigsRef = useLatest(providerRuntimeConfigs)
  const setProviderRuntimeConfigLatest = useLatest(setProviderRuntimeConfig)

  const scheduleProviderRuntimeSync = useCallback(
    (nextConfig: ChatConfig): void => {
      const pendingTimer = pendingProviderSyncTimersRef.current.get(nextConfig.provider)
      if (pendingTimer) {
        pendingTimer.cancel()
      }

      const timer = timers.after(
        SaveDebounceMs,
        () => {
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

          void setProviderRuntimeConfigLatest.current(nextConfig.provider, {
            apiKey: nextConfig.apiKey,
            baseURL: nextConfig.baseURL,
            defaultModel: nextConfig.model,
          })

          pendingProviderSyncTimersRef.current.delete(nextConfig.provider)
        },
        { label: `chatConfig.providerSync:${nextConfig.provider}` }
      )

      pendingProviderSyncTimersRef.current.set(nextConfig.provider, timer)
    },
    [providerRuntimeConfigsRef, setProviderRuntimeConfigLatest, timers]
  )

  useUnmount(() => {
    pendingProviderSyncTimersRef.current.forEach((timer) => {
      timer.cancel()
    })
    pendingProviderSyncTimersRef.current.clear()
  })

  return scheduleProviderRuntimeSync
}
