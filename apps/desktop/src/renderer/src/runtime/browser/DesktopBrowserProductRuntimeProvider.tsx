import { BrowserCompositionProvider } from '@velaros-ai/browser/composition'
import type { ReactElement, ReactNode } from 'react'

import { desktopBrowserCompositionAdapter } from '@/runtime/browser/desktopBrowserCompositionAdapter'

/**
 * Desktop runtime 到 Browser 产品 composition contract 的唯一根适配器。
 */
export function DesktopBrowserProductRuntimeProvider({
  children,
}: {
  children: ReactNode
}): ReactElement {
  return (
    <BrowserCompositionProvider adapter={desktopBrowserCompositionAdapter}>
      {children}
    </BrowserCompositionProvider>
  )
}
