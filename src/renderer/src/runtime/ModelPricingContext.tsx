import { createContext, type ReactNode, useContext, useEffect, useState } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'
import type { ModelPricingCatalog } from '@velaros-ai/velaros/model/contracts'

import { rendererIpc, rendererIpcAvailable } from '@/ipc'

interface ModelPricingContextValue {
  readonly catalog: Nullable<ModelPricingCatalog>
}

const ModelPricingContext = createContext<Nullable<ModelPricingContextValue>>(null)

export function ModelPricingProvider({
  children,
}: {
  readonly children: ReactNode
}): React.JSX.Element {
  const [catalog, setCatalog] = useState<Nullable<ModelPricingCatalog>>(null)
  useEffect(() => {
    if (!rendererIpcAvailable) return
    let active = true
    void rendererIpc.app.account
      .getPublicModelCostCatalog()
      .then((result) => {
        const nextCatalog = Result.unwrap(result)
        if (active) setCatalog(nextCatalog)
      })
      .catch((error) => {
        if (active)
          Log.tag('model-pricing').warn('Failed to load the server model pricing catalog', error)
      })
    return () => {
      active = false
    }
  }, [])

  const value: ModelPricingContextValue = { catalog }

  return <ModelPricingContext.Provider value={value}>{children}</ModelPricingContext.Provider>
}

export function useModelPricing(): ModelPricingContextValue {
  const value = useContext(ModelPricingContext)
  if (!value) {
    throw new AppError('INVARIANT', 'useModelPricing 必须在 ModelPricingProvider 内使用。')
  }
  return value
}
