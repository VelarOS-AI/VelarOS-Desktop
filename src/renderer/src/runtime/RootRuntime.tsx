/**
 * 根运行时：Hash 路由、启动引导序列，以及主应用分包的按需加载。
 */
import { lazy, type ReactElement, Suspense } from 'react'
import type { AppLocale } from '@velaros/ipc/protocol'
import { HashRouter } from 'react-router-dom'

import {
  AppShellRenderFailureResult,
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { DesktopBrowserProductRuntimeProvider } from '@/features/browser/runtime/DesktopBrowserProductRuntimeProvider'
import { I18nProvider, StaticI18nProvider } from '@/i18n/core/I18nProvider'

import { AppConfigProvider } from '../hooks/app/provider/AppConfigProvider'

import { CloudAccountProvider } from './account/CloudAccountContext'
import { ModelPricingProvider } from './ModelPricingContext'
import { StartupSequence } from './StartupSequence'

const LazyBrowserPreviewWindowPage = lazy(async () =>
  import('@/features/browser/BrowserPreviewWindowPage').then((module) => ({
    default: module.BrowserPreviewWindowPage,
  }))
)

/** 浏览器预览窗口走 `#/browser-preview` 路由。 */
function resolveBrowserPreviewWindowLocale(location: Location): Nullable<AppLocale> {
  const route = new URL(location.hash.slice(1) || '/', 'http://velaros.local')
  if (route.pathname !== '/browser-preview') return null
  return route.searchParams.get('locale') === 'en-US' ? 'en-US' : 'zh-CN'
}

function RootRuntime(): ReactElement {
  const browserPreviewLocale = resolveBrowserPreviewWindowLocale(globalThis.location)

  if (browserPreviewLocale)
    return (
      <HashRouter>
        <StaticI18nProvider locale={browserPreviewLocale}>
          <RenderErrorBoundary
            scope="browser-preview"
            selfHeal={renderErrorSelfHealPort}
            fallback={(error) => <AppShellRenderFailureResult error={error} />}
          >
            <Suspense fallback={null}>
              <LazyBrowserPreviewWindowPage />
            </Suspense>
          </RenderErrorBoundary>
        </StaticI18nProvider>
      </HashRouter>
    )

  return (
    <HashRouter>
      <AppConfigProvider>
        <DesktopBrowserProductRuntimeProvider>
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
        </DesktopBrowserProductRuntimeProvider>
      </AppConfigProvider>
    </HashRouter>
  )
}

export { RootRuntime }
