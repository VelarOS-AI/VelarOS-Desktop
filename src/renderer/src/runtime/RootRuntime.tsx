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
import { ModelPricingProvider } from './pricing/ModelPricingContext'
import { StartupSequence } from './StartupSequence'

function RootRuntime(): ReactElement {
  return (
    <HashRouter>
      <AppConfigProvider>
        <I18nProvider>
          <CloudAccountProvider>
            <ModelPricingProvider>
              {/* 全局渲染兜底：任何页面子树渲染异常降级为整页错误结果，避免白屏。 */}
              <RenderErrorBoundary
                scope="app-shell"
                fallback={(error) => <AppShellRenderFailureResult error={error} />}
              >
                <StartupSequence />
              </RenderErrorBoundary>
            </ModelPricingProvider>
          </CloudAccountProvider>
        </I18nProvider>
      </AppConfigProvider>
    </HashRouter>
  )
}

export { RootRuntime }
