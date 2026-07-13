/**
 * 根运行时：Hash 路由、启动引导序列，以及主应用分包的按需加载。
 */
import { type ReactElement } from 'react'
import { HashRouter } from 'react-router-dom'

import type { AppLocale } from '@velaros/core/types'

import {
  AppShellRenderFailureResult,
  RenderErrorBoundary,
} from '@components/shell/RenderErrorBoundary'
import { I18nProvider, StaticI18nProvider } from '@/i18n'
import { BrowserPreviewWindowPage } from '@/pages/BrowserPreviewWindowPage'

import { AppConfigProvider } from '../hooks/app/provider/AppConfigProvider'

import { CloudAccountProvider } from './account/CloudAccountContext'
import { CloudAuthenticationGate } from './account/CloudAuthenticationGate'
import { ModelPricingProvider } from './pricing/ModelPricingContext'
import { StartupSequence } from './StartupSequence'

function resolveBrowserPreviewWindowLocale(): Nullable<AppLocale> {
  const route = new URL(globalThis.location.hash.slice(1) || '/', 'http://velaros.local')
  if (route.pathname !== '/browser-preview') return null
  return route.searchParams.get('locale') === 'en-US' ? 'en-US' : 'zh-CN'
}

function RootRuntime(): ReactElement {
  const browserPreviewLocale = resolveBrowserPreviewWindowLocale()

  if (browserPreviewLocale)
    return (
      <HashRouter>
        <StaticI18nProvider locale={browserPreviewLocale}>
          <BrowserPreviewWindowPage />
        </StaticI18nProvider>
      </HashRouter>
    )

  return (
    <HashRouter>
      <AppConfigProvider>
        <I18nProvider>
          <CloudAccountProvider>
            {/* 全局渲染兜底：连登录门禁也在边界内，避免账户页异常导致白屏。 */}
            <RenderErrorBoundary
              scope="app-shell"
              fallback={(error) => <AppShellRenderFailureResult error={error} />}
            >
              <CloudAuthenticationGate>
                <ModelPricingProvider>
                  <StartupSequence />
                </ModelPricingProvider>
              </CloudAuthenticationGate>
            </RenderErrorBoundary>
          </CloudAccountProvider>
        </I18nProvider>
      </AppConfigProvider>
    </HashRouter>
  )
}

export { RootRuntime }
