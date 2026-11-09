import type { ReactElement, ReactNode } from 'react'

import { browserComposition } from '@velaros-ai/capabilities/browser/renderer'

import { desktopBrowserCompositionAdapter } from './desktopBrowserCompositionAdapter'

/**
 * Desktop runtime 到 Browser 产品 composition contract 的唯一根适配器。
 */
export function DesktopBrowserProductRuntimeProvider({
  children,
}: {
  children: ReactNode
}): ReactElement {
  // Provider 是合成边界实例上的方法，按方法调用才绑得上它的 context。
  return browserComposition.Provider({ adapter: desktopBrowserCompositionAdapter, children })
}
