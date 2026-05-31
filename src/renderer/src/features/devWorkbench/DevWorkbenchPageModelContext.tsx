import { createContext, type ReactElement, type ReactNode, useContext } from 'react'

import type { DevWorkbenchPageSnapshot } from '@/features/devWorkbench/hooks/useDevWorkbenchPageModel'

/**
 * 由开发控制台页面模型钩子构造、通过上下文供应方提供的运行时载荷；
 * 展示层通过页面上下文读取。
 */

export const DevWorkbenchPageModelContext = createContext<Nullable<DevWorkbenchPageSnapshot>>(null)

export function useDevWorkbenchPageContext(): DevWorkbenchPageSnapshot {
  const ctx = useContext(DevWorkbenchPageModelContext)

  if (!isPresent(ctx) || !isObject(ctx)) {
    throw new RendererError('DevWorkbenchPageModelContext: missing Provider')
  }

  return ctx
}

export function DevWorkbenchPageModelProvider({
  model,
  children,
}: {
  model: DevWorkbenchPageSnapshot
  children: ReactNode
}): ReactElement {
  return <DevWorkbenchPageModelContext.Provider value={model}>{children}</DevWorkbenchPageModelContext.Provider>
}
