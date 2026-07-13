/**
 * 根运行时：Hash 路由、启动引导序列，以及主应用分包的按需加载。
 */
import { type ReactElement } from 'react'
import { HashRouter } from 'react-router-dom'

import {
  AppShellRenderFailureResult,
  RenderErrorBoundary,
} from '@components/shell/RenderErrorBoundary'
import { I18nProvider } from '@/i18n'

import { AppConfigProvider } from '../hooks/app/provider/AppConfigProvider'

import { CloudAccountProvider } from './account/CloudAccountContext'
import { CloudAuthenticationGate } from './account/CloudAuthenticationGate'
import { ModelPricingProvider } from './pricing/ModelPricingContext'
import { StartupSequence } from './StartupSequence'

function RootRuntime(): ReactElement {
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
