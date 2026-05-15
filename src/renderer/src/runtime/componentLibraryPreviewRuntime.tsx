import { lazy, type ReactElement,Suspense } from 'react'

import { GlobalMessageProvider } from '../contexts/GlobalMessageContext'
import { AppConfigProvider } from '../hooks/app/provider/AppConfigProvider'
import { I18nProvider } from '../i18n'

const LazyComponentLibraryPage = lazy(async () => {
  const module = await import('../pages/ComponentLibraryPage')
  return { default: module.ComponentLibraryPage }
})

/** Local dev without preload API: open component library alone for design review. */
export function isComponentLibraryPreviewRuntime(): boolean {
  if (!import.meta.env.DEV || typeof window === 'undefined' || window.api) {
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
