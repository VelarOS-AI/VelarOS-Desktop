/**
 * 根运行时：Hash 路由、启动引导序列，以及主应用分包的按需加载。
 */
import { type ReactElement } from 'react'
import type { AppLocale } from '@velaros-ai/agent/protocol'
import { HashRouter } from 'react-router-dom'

import {
  AppShellRenderFailureResult,
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@components/shell/RenderErrorBoundary'
import { PetWindowPage } from '@/features/pet/PetWindowPage'
import { I18nProvider, StaticI18nProvider } from '@/i18n/provider'
import { BrowserPreviewWindowPage } from '@/pages/BrowserPreviewWindowPage'

import { AppConfigProvider } from '../hooks/app/provider/AppConfigProvider'

import { CloudAccountProvider } from './account/CloudAccountContext'
import { CloudAuthenticationGate } from './account/CloudAuthenticationGate'
import { DesktopBrowserProductRuntimeProvider } from './browser/DesktopBrowserProductRuntimeProvider'
import { ModelPricingProvider } from './pricing/ModelPricingContext'
import { StartupSequence } from './StartupSequence'

function resolveBrowserPreviewWindowLocale(): Nullable<AppLocale> {
  const route = new URL(globalThis.location.hash.slice(1) || '/', 'http://velaros.local')
  if (route.pathname !== '/browser-preview') return null
  return route.searchParams.get('locale') === 'en-US' ? 'en-US' : 'zh-CN'
}

/** 桌面宠物窗：独立透明小窗，只挂静态 i18n，不进主应用运行时。 */
interface PetWindowRuntimeConfig {
  locale: AppLocale
  greeting: Nullable<{ text: string; autoDismissMs?: number; speak?: boolean }>
  startRealtimeOnboarding: boolean
  modIntroduction: boolean
}

function resolvePetWindowConfig(): Nullable<PetWindowRuntimeConfig> {
  const route = new URL(globalThis.location.hash.slice(1) || '/', 'http://velaros.local')
  if (route.pathname !== '/pet') return null

  const greetingText = route.searchParams.get('greeting')?.trim()
  const rawAutoDismissMs = route.searchParams.get('greetingAutoDismissMs')
  const parsedAutoDismissMs = rawAutoDismissMs ? +rawAutoDismissMs : Number.NaN
  return {
    locale: route.searchParams.get('locale') === 'en-US' ? 'en-US' : 'zh-CN',
    greeting: greetingText
      ? {
          text: greetingText,
          ...(Number.isFinite(parsedAutoDismissMs) && parsedAutoDismissMs > 0
            ? { autoDismissMs: parsedAutoDismissMs }
            : {}),
          ...(route.searchParams.get('speakGreeting') === 'true' ? { speak: true } : {}),
        }
      : null,
    startRealtimeOnboarding: route.searchParams.get('startRealtimeOnboarding') === 'true',
    modIntroduction: route.searchParams.get('modIntroduction') === 'true',
  }
}

function RootRuntime(): ReactElement {
  const browserPreviewLocale = resolveBrowserPreviewWindowLocale()
  const petWindowConfig = resolvePetWindowConfig()

  if (petWindowConfig)
    return (
      <HashRouter>
        <StaticI18nProvider locale={petWindowConfig.locale}>
          {/* 透明小窗渲染崩溃时至少露出错误文本，不许静默隐身。 */}
          <RenderErrorBoundary
            scope="pet-window"
            selfHeal={renderErrorSelfHealPort}
            fallback={(error) => <AppShellRenderFailureResult error={error} />}
          >
            <PetWindowPage
              initialGreeting={petWindowConfig.greeting}
              initialRealtimeOnboarding={petWindowConfig.startRealtimeOnboarding}
              initialModIntroduction={petWindowConfig.modIntroduction}
            />
          </RenderErrorBoundary>
        </StaticI18nProvider>
      </HashRouter>
    )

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
        <DesktopBrowserProductRuntimeProvider>
          <I18nProvider>
            <CloudAccountProvider>
              {/* 全局渲染兜底：连登录门禁也在边界内，避免账户页异常导致白屏。 */}
              <RenderErrorBoundary
                scope="app-shell"
                selfHeal={renderErrorSelfHealPort}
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
        </DesktopBrowserProductRuntimeProvider>
      </AppConfigProvider>
    </HashRouter>
  )
}

export { RootRuntime }
