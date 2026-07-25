import { BrowserCompositionProvider } from '@velaros-ai/browser-composition'
import type { ReactElement, ReactNode } from 'react'

import { desktopBrowserCompositionAdapter } from '@/runtime/browser/desktopBrowserCompositionAdapter'

/**
 * Desktop runtime 到 Browser 产品 composition contract 的唯一根适配器。
 *
 * 原 DesktopWorkbenchProductRuntimeProvider 同时装配 Workbench + Browser 两个产品运行时;
 * 内嵌 workbench 摘除（desktop 项目区终形）后只剩浏览器一面,收编为独立 Provider。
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
