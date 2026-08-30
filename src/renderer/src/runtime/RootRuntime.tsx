/**
 * 根运行时：Hash 路由、启动引导序列，以及主应用分包的按需加载。
 */
import { type ReactElement, Suspense } from 'react'
import { DesktopModRuntimeProviders, resolveDesktopModSpecialWindow } from '@mods/rendererCatalog'
import { HashRouter } from 'react-router-dom'

import {
  AppShellRenderFailureResult,
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@components/shell/RenderErrorBoundary'
import { useShellModOverview } from '@/features/shell/contributions/useShellContributions'
import { I18nProvider, StaticI18nProvider } from '@/i18n/provider'

import { AppConfigProvider } from '../hooks/app/provider/AppConfigProvider'

import { CloudAccountProvider } from './account/CloudAccountContext'
import { ModelPricingProvider } from './pricing/ModelPricingContext'
import { StartupSequence } from './StartupSequence'

function RootRuntime(): ReactElement {
  const modOverview = useShellModOverview()
  const specialWindow = resolveDesktopModSpecialWindow(modOverview)

  if (specialWindow)
    return (
      <HashRouter>
        <StaticI18nProvider locale={specialWindow.locale}>
          <Suspense fallback={null}>{specialWindow.element}</Suspense>
        </StaticI18nProvider>
      </HashRouter>
    )

  return (
    <HashRouter>
      <AppConfigProvider>
        <DesktopModRuntimeProviders>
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
        </DesktopModRuntimeProviders>
      </AppConfigProvider>
    </HashRouter>
  )
}

export { RootRuntime }
