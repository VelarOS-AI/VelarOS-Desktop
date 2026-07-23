import { createContext, type ReactElement, type ReactNode, useContext } from 'react'

import { isObject,isPresent } from '@velaros/core'

import type { StandaloneWorkbenchPageModel } from '@/features/workbench/hooks/useStandaloneWorkbenchPageModel'

/**
 * 由独立工作台页面 model 钩子构造、通过上下文供应方提供的运行时载荷；
 * 展示层通过页面上下文读取。
 */

export const WorkbenchPageModelContext = createContext<Nullable<StandaloneWorkbenchPageModel>>(null)

export function useWorkbenchPageContext(): StandaloneWorkbenchPageModel {
  const ctx = useContext(WorkbenchPageModelContext)

  if (!isPresent(ctx) || !isObject(ctx)) {
    throw new RendererError('WorkbenchPageModelContext: missing Provider')
  }

  return ctx
}

export function WorkbenchPageModelProvider({
  model,
  children,
}: {
  model: StandaloneWorkbenchPageModel
  children: ReactNode
}): ReactElement {
  return (
    <WorkbenchPageModelContext.Provider value={model}>{children}</WorkbenchPageModelContext.Provider>
  )
}
