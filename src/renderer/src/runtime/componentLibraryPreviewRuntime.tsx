import { lazy, type ReactElement, Suspense } from 'react'

import { emptyChatToolRenderCapabilities } from '@hooks/chat/toolRender/chatToolRenderCapabilities.shared'
import { ChatToolRenderCapabilitiesProvider } from '@hooks/chat/toolRender/chatToolRenderCapabilitiesContext'
import { GlobalMessageProvider } from '@/contexts/GlobalMessageContext'
import { ComponentLibraryPreferencesProvider } from '@/features/componentLibrary/providers/ComponentLibraryPreferencesProvider'
import { I18nProvider } from '@/i18n'

const LazyComponentLibraryPage = lazy(() => import('../pages/ComponentLibraryPage'))

export function ComponentLibraryPreviewRuntime(): ReactElement {
  return (
    <ComponentLibraryPreferencesProvider>
      <I18nProvider>
        <GlobalMessageProvider>
          <ChatToolRenderCapabilitiesProvider value={emptyChatToolRenderCapabilities}>
            <Suspense fallback={null}>
              <LazyComponentLibraryPage />
            </Suspense>
          </ChatToolRenderCapabilitiesProvider>
        </GlobalMessageProvider>
      </I18nProvider>
    </ComponentLibraryPreferencesProvider>
  )
}
