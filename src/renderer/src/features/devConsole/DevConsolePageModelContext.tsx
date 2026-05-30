import { createContext, type ReactElement, type ReactNode, useContext } from 'react'

import type { DevConsolePageSnapshot } from '@/features/devConsole/hooks/useDevConsolePageModel'

/**
 * 由开发控制台页面模型钩子构造、通过上下文供应方提供的运行时载荷；
 * 展示层通过页面上下文读取。
 */

export const DevConsolePageModelContext = createContext<Nullable<DevConsolePageSnapshot>>(null)

export function useDevConsolePageContext(): DevConsolePageSnapshot {
  const ctx = useContext(DevConsolePageModelContext)

  if (!isPresent(ctx) || !isObject(ctx)) {
    throw new RendererError('DevConsolePageModelContext: missing Provider')
  }

  return ctx
}

export function DevConsolePageModelProvider({
  model,
  children,
}: {
  model: DevConsolePageSnapshot
  children: ReactNode
}): ReactElement {
  return <DevConsolePageModelContext.Provider value={model}>{children}</DevConsolePageModelContext.Provider>
}
