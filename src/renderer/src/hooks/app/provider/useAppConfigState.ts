import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConfigKeyValue, DesktopBrowserConfig, SystemConfig } from '@velaros/ipc'

import type { Result } from '@velaros-ai/core/result'
import { Result as ResultFactory } from '@velaros-ai/core/result'

import { DefaultBrowserConfig, DefaultSystemConfig } from '@shared/constants/config'
import type {
  BrowserConfigUpdater,
  SystemConfigUpdater,
} from '@/hooks/app/provider/appConfig.shared'
import { useMonotonicAsyncRequest } from '@/hooks/generic'
import { rendererIpc, rendererIpcAvailable } from '@/ipc'

type SettingsApi = typeof rendererIpc.settings

interface ConfigDomainAdapter<T> {
  key: ConfigKeyValue
  initial: T
  get: (api: SettingsApi) => Promise<Result<T>>
  set: (api: SettingsApi, value: T) => Promise<Result<void>>
}

const SystemConfigAdapter: ConfigDomainAdapter<SystemConfig> = {
  key: 'system',
  initial: DefaultSystemConfig,
  get: (api) => api.getSystemConfig(),
  set: (api, value) => api.setSystemConfig(value),
}

const BrowserConfigAdapter: ConfigDomainAdapter<DesktopBrowserConfig> = {
  key: 'browser',
  initial: DefaultBrowserConfig,
  get: (api) => api.getBrowserConfig(),
  set: (api, value) => api.setBrowserConfig(value),
}

function useConfigDomainState<T>(adapter: ConfigDomainAdapter<T>): {
  config: T
  persist: (updater: (current: T) => T) => Promise<Result<void>>
} {
  const [config, setConfig] = useState<T>(adapter.initial)
  const configRef = useRef(config)
  const apiRef = useRef<Nullable<SettingsApi>>(null)
  const {
    abandonInFlightRequests: abandonHydration,
    completeIfActive: completeHydration,
    isActive: isHydrationActive,
    start: startHydration,
  } = useMonotonicAsyncRequest()
  const {
    completeIfActive: completePersist,
    isActive: isPersistActive,
    start: startPersist,
  } = useMonotonicAsyncRequest()

  useEffect(() => {
    configRef.current = config
  }, [config])

  useEffect(() => {
    if (!rendererIpcAvailable) return
    const api = rendererIpc.settings
    apiRef.current = api

    const hydrate = (): void => {
      const generation = startHydration()
      void adapter
        .get(api)
        .then((result) => {
          if (!isHydrationActive(generation) || !result.ok) return
          configRef.current = result.data
          setConfig(result.data)
        })
        .finally(() => completeHydration(generation))
    }

    hydrate()
    const unsubscribeConfig = api.onConfigChangedExternally((event) => {
      if (event.key === adapter.key) hydrate()
    })

    return () => {
      unsubscribeConfig()
      abandonHydration()
    }
  }, [abandonHydration, adapter, completeHydration, isHydrationActive, startHydration])

  const persist = useCallback(
    async (updater: (current: T) => T): Promise<Result<void>> => {
      const previous = configRef.current
      const next = updater(previous)
      configRef.current = next
      setConfig(next)

      const generation = startPersist()
      const api = apiRef.current
      if (!api) {
        completePersist(generation)
        return ResultFactory.ok(undefined)
      }

      const result = await adapter.set(api, next)
      if (!result.ok && isPersistActive(generation)) {
        configRef.current = previous
        setConfig(previous)
      }
      completePersist(generation)
      return result
    },
    [adapter, completePersist, isPersistActive, startPersist]
  )

  return { config, persist }
}

export function useAppConfigState(): {
  runtimeConfig: SystemConfig
  browserConfig: DesktopBrowserConfig
  persistConfig: (updater: SystemConfigUpdater) => Promise<Result<void>>
  persistBrowserConfig: (updater: BrowserConfigUpdater) => Promise<Result<void>>
} {
  const system = useConfigDomainState(SystemConfigAdapter)
  const browser = useConfigDomainState(BrowserConfigAdapter)

  return {
    runtimeConfig: system.config,
    browserConfig: browser.config,
    persistConfig: system.persist,
    persistBrowserConfig: browser.persist,
  }
}
