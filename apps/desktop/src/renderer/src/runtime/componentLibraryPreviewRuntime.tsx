import { lazy, type ReactElement, Suspense } from 'react'
import { emptyChatToolRenderCapabilities } from '@velaros-ai/conversation-ui'
import { ChatToolRenderCapabilitiesProvider } from '@velaros-ai/conversation-ui'
import {
  ConversationComposerPortProvider,
  emptyConversationComposerPort,
} from '@velaros-ai/conversation-ui/composer'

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
              <ConversationComposerPortProvider value={emptyConversationComposerPort}>
                <Suspense fallback={null}>
                  <LazyComponentLibraryPage />
                </Suspense>
              </ConversationComposerPortProvider>
            </ChatToolRenderCapabilitiesProvider>
          </ModelPricingProvider>
        </GlobalMessageProvider>
      </I18nProvider>
    </AppConfigProvider>
  )
}
