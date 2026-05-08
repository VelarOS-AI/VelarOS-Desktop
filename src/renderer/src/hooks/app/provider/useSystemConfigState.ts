import { useCallback, useEffect, useRef, useState } from 'react'
import type { SystemConfig } from '@shared/types'
import { DefaultSystemConfig } from '@shared/constants/config'
import type { Result } from '@shared/result'
import { Result as ResultFactory } from '@shared/result'
import type { SystemConfigUpdater } from '@/hooks/app/provider/appConfig.shared'

interface UseSystemConfigStateReturn {
  runtimeConfig: SystemConfig
  persistConfig: (updater: SystemConfigUpdater) => Promise<Result<void>>
}

type SystemConfigApi = Pick<Window['api'], 'getSystemConfig' | 'setSystemConfig'>

function getSystemConfigApi(): SystemConfigApi | null {
  const api = window.api

  if (!api?.getSystemConfig || !api?.setSystemConfig) {
    return null
  }

  return api
}

export function useSystemConfigState(): UseSystemConfigStateReturn {
  const [runtimeConfig, setRuntimeConfig] = useState<SystemConfig>(DefaultSystemConfig)
  const runtimeConfigRef = useRef(runtimeConfig)
  const persistRequestIdRef = useRef(0)
  const systemConfigApiRef = useRef<SystemConfigApi | null>(null)

  useEffect(() => {
    runtimeConfigRef.current = runtimeConfig
  }, [runtimeConfig])

  useEffect(() => {
    const systemConfigApi = getSystemConfigApi()
    systemConfigApiRef.current = systemConfigApi

    if (!systemConfigApi) {
      return
    }

    void systemConfigApi.getSystemConfig().then((result) => {
      if (result.ok) {
        runtimeConfigRef.current = result.data
        setRuntimeConfig(result.data)
      }
    })
  }, [])

  const persistConfig = useCallback(async (updater: SystemConfigUpdater): Promise<Result<void>> => {
    const previousConfig = runtimeConfigRef.current
    const nextConfig = updater(previousConfig)

    runtimeConfigRef.current = nextConfig
    setRuntimeConfig(nextConfig)

    const requestId = ++persistRequestIdRef.current
    const systemConfigApi = systemConfigApiRef.current ?? getSystemConfigApi()

    if (!systemConfigApi) {
      return ResultFactory.ok(undefined)
    }

    const result = await systemConfigApi.setSystemConfig(nextConfig)

    if (!result.ok && persistRequestIdRef.current === requestId) {
      runtimeConfigRef.current = previousConfig
      setRuntimeConfig(previousConfig)
    }

    return result
  }, [])

  return {
    runtimeConfig,
    persistConfig,
  }
}
