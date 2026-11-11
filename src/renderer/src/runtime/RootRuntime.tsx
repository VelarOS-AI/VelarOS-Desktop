/**
 * 根运行时：Hash 路由、启动引导序列，以及主应用分包的按需加载。
 */
import { lazy, type ReactElement, Suspense } from 'react'
import { HashRouter } from 'react-router-dom'

import {
  AppShellRenderFailureResult,
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { I18nProvider } from '@/i18n/core/I18nProvider'

import { AppConfigProvider } from '../hooks/app/provider/AppConfigProvider'

import { CloudAccountProvider } from './account/CloudAccountContext'
import { ModelPricingProvider } from './ModelPricingContext'
import { StartupSequence } from './StartupSequence'

const LazyBrowserWindowPage = lazy(async () =>
  import('@/features/browser/BrowserWindowPage').then((module) => ({
    default: module.BrowserWindowPage,
  }))
)

/** 当前会话的独立浏览器窗口走 `#/browser` 路由。 */
function isBrowserWindow(location: Location): boolean {
  const route = new URL(location.hash.slice(1) || '/', 'http://velaros.local')
  return route.pathname === '/browser' && !!route.searchParams.get('sessionId')
}

function RootRuntime(): ReactElement {
  if (isBrowserWindow(globalThis.location))
    return (
      <HashRouter>
        <AppConfigProvider>
          <I18nProvider>
            <RenderErrorBoundary
              scope="browser-window"
              selfHeal={renderErrorSelfHealPort}
              fallback={(error) => <AppShellRenderFailureResult error={error} />}
            >
              <Suspense fallback={null}>
                <LazyBrowserWindowPage />
              </Suspense>
            </RenderErrorBoundary>
          </I18nProvider>
        </AppConfigProvider>
      </HashRouter>
    )

  return (
    <HashRouter>
      <AppConfigProvider>
        <I18nProvider>
          <CloudAccountProvider>
            {/* 账号按能力使用时再登录；应用壳、项目与本地能力始终可以匿名启动。 */}
            <RenderErrorBoundary
              scope="app-shell"
              selfHeal={renderErrorSelfHealPort}
              fallback={(error) => <AppShellRenderFailureResult error={error} />}
            >
              <ModelPricingProvider>
                <StartupSequence />
              </ModelPricingProvider>
            </RenderErrorBoundary>
          </CloudAccountProvider>
        </I18nProvider>
      </AppConfigProvider>
    </HashRouter>
  )
}

export { RootRuntime }
