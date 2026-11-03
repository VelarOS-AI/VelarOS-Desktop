import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { ModelPricingCatalog } from '@velaros-ai/velaros/model/contracts'

import { readCloudAccountBridge } from '@/runtime/account/CloudAccountContext'

interface ModelPricingContextValue {
  readonly catalog: Nullable<ModelPricingCatalog>
  readonly status: 'loading' | 'ready' | 'unavailable'
  readonly refresh: () => Promise<void>
}

const ModelPricingContext = createContext<Nullable<ModelPricingContextValue>>(null)

export function ModelPricingProvider({
  children,
}: {
  readonly children: ReactNode
}): React.JSX.Element {
  const [catalog, setCatalog] = useState<Nullable<ModelPricingCatalog>>(null)
  const [status, setStatus] = useState<ModelPricingContextValue['status']>('loading')

  const refresh = useCallback(async (): Promise<void> => {
    const bridge = readCloudAccountBridge()
    if (!bridge) {
      setCatalog(null)
      setStatus('unavailable')
      return
    }

    setStatus('loading')
    try {
      const nextCatalog = await bridge.getPublicModelCostCatalog()
      setCatalog(nextCatalog)
      setStatus('ready')
    } catch (error) {
      Log.tag('model-pricing').warn('Failed to load the server model pricing catalog', error)
      setStatus('unavailable')
    }
  }, [])

  useEffect((): void => {
    void refresh()
  }, [refresh])

  const value: ModelPricingContextValue = { catalog, status, refresh }

  return <ModelPricingContext.Provider value={value}>{children}</ModelPricingContext.Provider>
}

export function useModelPricing(): ModelPricingContextValue {
  const value = useContext(ModelPricingContext)
  if (!value) {
    throw new AppError('INVARIANT', 'useModelPricing 必须在 ModelPricingProvider 内使用。')
  }
  return value
}
