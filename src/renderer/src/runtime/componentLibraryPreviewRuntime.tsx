import { lazy, type ReactElement, Suspense } from 'react'

import { rendererIpcAvailable } from '@/ipc'

import { GlobalMessageProvider } from '../contexts/GlobalMessageContext'
import { AppConfigProvider } from '../hooks/app/provider/AppConfigProvider'
import { I18nProvider } from '../i18n'

const LazyComponentLibraryPage = lazy(async () => {
  const module = await import('../pages/ComponentLibraryPage')
  return { default: module.ComponentLibraryPage }
})

/** 本地开发缺少 preload IPC 时，单独打开组件库供设计走查。 */
export function isComponentLibraryPreviewRuntime(): boolean {
  if (!import.meta.env.DEV || rendererIpcAvailable) {
    return false
  }

  return (
    window.location.hash.startsWith('#/component-library') ||
    window.location.pathname === '/component-library'
  )
}

export function ComponentLibraryPreviewRuntime(): ReactElement {
  return (
    <AppConfigProvider>
      <I18nProvider>
        <GlobalMessageProvider>
          <Suspense fallback={null}>
            <LazyComponentLibraryPage />
          </Suspense>
        </GlobalMessageProvider>
      </I18nProvider>
    </AppConfigProvider>
  )
}
