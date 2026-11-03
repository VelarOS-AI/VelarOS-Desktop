import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConfigKeyValue, DesktopBrowserConfig, SystemConfig } from '@velaros/ipc'

import { AppError, Log } from '@velaros-ai/velaros/core'
import type { Result } from '@velaros-ai/velaros/core/result'
import { Result as ResultFactory } from '@velaros-ai/velaros/core/result'

import { DefaultBrowserConfig, DefaultSystemConfig } from '@shared/constants/config'
import type {
  BrowserConfigUpdater,
  SystemConfigUpdater,
} from '@/hooks/app/provider/appConfig.shared'
import { useMonotonicAsyncRequest } from '@/hooks/useMonotonicAsyncRequest'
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
  isReady: boolean
  persist: (updater: (current: T) => T) => Promise<Result<void>>
} {
  const [config, setConfig] = useState<T>(adapter.initial)
  const [isReady, setIsReady] = useState(false)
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
          setIsReady(true)
        })
        .catch((error) =>
          Log.tag('app-config').warn('Failed to hydrate application settings', error)
        )
        .finally(() => completeHydration(generation))
    }

    hydrate()
    const unsubscribeConfig = api.onConfigChangedExternally((event) => {
      if (event.key === adapter.key || (adapter.key === 'system' && event.key === 'chat')) hydrate()
    })

    return () => {
      unsubscribeConfig()
      abandonHydration()
    }
  }, [abandonHydration, adapter, completeHydration, isHydrationActive, startHydration])

  const persist = useCallback(
    async (updater: (current: T) => T): Promise<Result<void>> => {
      abandonHydration()
      const previous = configRef.current
      const next = updater(previous)
      configRef.current = next
      setConfig(next)
      setIsReady(true)

      const generation = startPersist()
      const api = apiRef.current
      if (!api) {
        completePersist(generation)
        return ResultFactory.ok(undefined)
      }

      const result = await adapter
        .set(api, next)
        .catch((error) => ResultFactory.fail<void>(AppError.from(error, 'IPC')))
      if (!result.ok && isPersistActive(generation)) {
        configRef.current = previous
        setConfig(previous)
      }
      completePersist(generation)
      return result
    },
    [abandonHydration, adapter, completePersist, isPersistActive, startPersist]
  )

  return { config, isReady, persist }
}

export function useAppConfigState(): {
  runtimeConfig: SystemConfig
  runtimeConfigReady: boolean
  browserConfig: DesktopBrowserConfig
  persistConfig: (updater: SystemConfigUpdater) => Promise<Result<void>>
  persistBrowserConfig: (updater: BrowserConfigUpdater) => Promise<Result<void>>
} {
  const system = useConfigDomainState(SystemConfigAdapter)
  const browser = useConfigDomainState(BrowserConfigAdapter)

  return {
    runtimeConfig: system.config,
    runtimeConfigReady: system.isReady,
    browserConfig: browser.config,
    persistConfig: system.persist,
    persistBrowserConfig: browser.persist,
  }
}
