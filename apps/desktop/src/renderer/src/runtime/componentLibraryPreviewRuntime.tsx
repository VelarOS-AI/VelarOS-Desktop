import { lazy, type ReactElement, Suspense } from 'react'

import { emptyChatToolRenderCapabilities } from '@velaros/conversation-ui'
import { ChatToolRenderCapabilitiesProvider } from '@velaros/conversation-ui'

import { AppConfigProvider } from '@hooks/app/provider/AppConfigProvider'
import { GlobalMessageProvider } from '@/contexts/GlobalMessageContext'
import { I18nProvider } from '@/i18n'
import { ModelPricingProvider } from '@/runtime/pricing/ModelPricingContext'

const LazyComponentLibraryPage = lazy(() => import('../pages/ComponentLibraryPage'))

export function ComponentLibraryPreviewRuntime(): ReactElement {
  return (
    <AppConfigProvider>
      <I18nProvider>
        <GlobalMessageProvider>
          <ModelPricingProvider>
            <ChatToolRenderCapabilitiesProvider value={emptyChatToolRenderCapabilities}>
              <Suspense fallback={null}>
                <LazyComponentLibraryPage />
              </Suspense>
            </ChatToolRenderCapabilitiesProvider>
          </ModelPricingProvider>
        </GlobalMessageProvider>
      </I18nProvider>
    </AppConfigProvider>
  )
}
