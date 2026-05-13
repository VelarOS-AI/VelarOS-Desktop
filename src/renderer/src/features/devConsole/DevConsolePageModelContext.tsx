import { createContext, useContext, type ReactElement, type ReactNode } from 'react'

/**
 * Runtime payload built by {@link useDevConsolePageModel} (hooks) and supplied via Provider; presentation reads it with {@link useDevConsolePageContext}.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DevConsolePageSnapshot = Record<string, any>

export const DevConsolePageModelContext = createContext<DevConsolePageSnapshot | null>(null)

export function useDevConsolePageContext(): DevConsolePageSnapshot {
  const ctx = useContext(DevConsolePageModelContext)

  if (ctx === null || typeof ctx !== 'object') {
    throw new Error('DevConsolePageModelContext: missing Provider')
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
