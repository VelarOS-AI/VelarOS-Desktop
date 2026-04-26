import { useCallback, useEffect, useRef, useState } from 'react'
import type { SystemConfig } from '@shared/types'
import { DefaultSystemConfig } from '@shared/constants/config'
import type { Result } from '@shared/result'
import type { SystemConfigUpdater } from './appConfig.shared'

interface UseSystemConfigStateReturn {
  runtimeConfig: SystemConfig
  persistConfig: (updater: SystemConfigUpdater) => Promise<Result<void>>
}

export function useSystemConfigState(): UseSystemConfigStateReturn {
  const [runtimeConfig, setRuntimeConfig] = useState<SystemConfig>(DefaultSystemConfig)
  const runtimeConfigRef = useRef(runtimeConfig)
  const persistRequestIdRef = useRef(0)

  useEffect(() => {
    runtimeConfigRef.current = runtimeConfig
  }, [runtimeConfig])

  useEffect(() => {
    void window.api.getSystemConfig().then((result) => {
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
    const result = await window.api.setSystemConfig(nextConfig)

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
