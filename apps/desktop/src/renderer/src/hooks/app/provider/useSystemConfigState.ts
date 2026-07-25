import { useCallback, useEffect, useRef, useState } from 'react'
import { registerProviderScriptManifests } from '@velaros-ai/core/constants/chat'
import { DefaultSystemConfig } from '@velaros-ai/core/constants/config'
import type { Result } from '@velaros-ai/core/result'
import { Result as ResultFactory } from '@velaros-ai/core/result'
import type { SystemConfig } from '@velaros-ai/core/types'

import type { SystemConfigUpdater } from '@hooks/app/provider/appConfig.shared'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { rendererIpc, rendererIpcAvailable } from '@/ipc'

export interface UseSystemConfigStateReturn {
  runtimeConfig: SystemConfig
  persistConfig: (updater: SystemConfigUpdater) => Promise<Result<void>>
}

type SystemConfigApi = Pick<
  typeof rendererIpc.settings,
  'getSystemConfig' | 'setSystemConfig' | 'onAppResourcePluginsChanged'
>

function getSystemConfigApi(): Nullable<SystemConfigApi> {
  if (!rendererIpcAvailable) return null

  return rendererIpc.settings
}

export function useSystemConfigState(): UseSystemConfigStateReturn {
  const [runtimeConfig, setRuntimeConfig] = useState<SystemConfig>(DefaultSystemConfig)
  const runtimeConfigRef = useRef(runtimeConfig)

  const {
    abandonInFlightRequests: abandonHydrate,
    completeIfActive: completeHydrateIfActive,
    isActive: isHydrateGenerationActive,
    start: startHydrate,
  } = useMonotonicAsyncRequest()

  const {
    completeIfActive: completePersistIfActive,
    isActive: isPersistGenerationActive,
    start: startPersist,
  } = useMonotonicAsyncRequest()

  const systemConfigApiRef = useRef<SystemConfigApi>(null)

  useEffect(() => {
    runtimeConfigRef.current = runtimeConfig
  }, [runtimeConfig])

  useEffect(() => {
    const systemConfigApi = getSystemConfigApi()
    systemConfigApiRef.current = systemConfigApi || null

    if (!systemConfigApi) return

    const hydrate = (): void => {
      const generation = startHydrate()
      void systemConfigApi
        .getSystemConfig()
        .then((result) => {
          if (!isHydrateGenerationActive(generation)) return

          if (result.ok) {
            registerProviderScriptManifests(
              result.data.providerRuntimeConfigs.flatMap((config) =>
                config.providerScript ? [config.providerScript] : []
              )
            )
            runtimeConfigRef.current = result.data
            setRuntimeConfig(result.data)
          }
        })
        .finally(() => {
          completeHydrateIfActive(generation)
        })
    }

    hydrate()
    const unsubscribe = systemConfigApi.onAppResourcePluginsChanged(hydrate)

    return () => {
      unsubscribe()
      abandonHydrate()
    }
  }, [abandonHydrate, completeHydrateIfActive, isHydrateGenerationActive, startHydrate])

  const persistConfig = useCallback(
    async (updater: SystemConfigUpdater): Promise<Result<void>> => {
      const previousConfig = runtimeConfigRef.current
      const nextConfig = updater(previousConfig)

      runtimeConfigRef.current = nextConfig
      setRuntimeConfig(nextConfig)

      const generation = startPersist()
      const systemConfigApi = systemConfigApiRef.current ?? getSystemConfigApi()

      if (!systemConfigApi) {
        completePersistIfActive(generation)
        return ResultFactory.ok(undefined)
      }

      const result = await systemConfigApi.setSystemConfig(nextConfig)

      if (!result.ok && isPersistGenerationActive(generation)) {
        runtimeConfigRef.current = previousConfig
        setRuntimeConfig(previousConfig)
      }

      completePersistIfActive(generation)

      return result
    },
    [completePersistIfActive, isPersistGenerationActive, startPersist]
  )

  return {
    runtimeConfig,
    persistConfig,
  }
}
