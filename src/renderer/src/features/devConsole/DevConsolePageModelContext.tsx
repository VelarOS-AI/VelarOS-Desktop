import { createContext, type ReactElement, type ReactNode, useContext } from 'react'

import type { DevConsolePageSnapshot } from '@/features/devConsole/hooks/useDevConsolePageModel'

/**
 * Runtime payload built by {@link useDevConsolePageModel} (hooks) and supplied via Provider; presentation reads it with {@link useDevConsolePageContext}.
 */

export const DevConsolePageModelContext = createContext<Nullable<DevConsolePageSnapshot>>(null)

export function useDevConsolePageContext(): DevConsolePageSnapshot {
  const ctx = useContext(DevConsolePageModelContext)

  if (ctx == null || typeof ctx !== 'object') {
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
