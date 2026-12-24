import assert from 'node:assert/strict'
import { mock, test } from 'bun:test'
import { createElement, type ComponentProps, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const passthrough = ({ children }: { children: ReactNode }) => children
const empty = () => null

await mock.module('@velaros-ai/ui/conversation', () => ({
  ChatToolRenderCapabilitiesProvider: passthrough,
  useChatScrollNavigatorHidden: () => true,
}))
await mock.module('@/runtime/conversation/DesktopConversationComposerPortProvider', () => ({
  DesktopConversationComposerPortProvider: passthrough,
}))
await mock.module('@/contexts/GlobalMessageContext', () => ({ useGlobalMessage: () => ({}) }))
await mock.module('@/i18n/core/I18nContext', () => ({ useI18n: () => ({}) }))
await mock.module('@/hooks/chat/createLiveChatToolRenderCapabilities', () => ({
  createLiveChatToolRenderCapabilities: () => ({}),
}))
await mock.module('@/features/chat/surfaces/chatScrollNavigatorStore', () => ({
  sideChatScrollNavigatorVisibilityStore: {},
}))
await mock.module('@/features/chat/components/ChatTaskUsageSummary', () => ({
  ChatTaskUsageSummary: empty,
}))
await mock.module('@/components/chat/ChatContextUsageIndicator', () => ({
  ChatContextUsageIndicator: empty,
}))
await mock.module('@/hooks/chat/composer/composerPersistence', () => ({
  resolveComposerFilePath: empty,
}))
await mock.module('@/i18n/core/errorMessage', () => ({ translateAppErrorMessage: empty }))
await mock.module('@/ipc', () => ({ rendererIpc: {} }))
await mock.module('@/features/chat/surfaces/ChatFeatureActions', () => ({
  ChatFeatureActions: () => 'feature-actions',
}))
await mock.module('@velaros-ai/ui/conversation/composer', () => ({
  ChatSurfaceComposer: ({
    variant,
    control,
  }: {
    variant: string
    control: { slots: { afterInput: ReactNode } }
  }) => createElement('span', { 'data-variant': variant }, control.slots.afterInput),
}))
await mock.module('@/features/chat/surfaces/ChatConversationSurface', () => ({
  ChatConversationSurface: ({
    composer,
    scrollNavigatorHidden,
    onAnswerInteraction,
  }: {
    composer: ReactNode
    scrollNavigatorHidden: boolean
    onAnswerInteraction?: unknown
  }) =>
    createElement(
      'section',
      {
        'data-hidden': String(scrollNavigatorHidden),
        'data-writable': String(!!onAnswerInteraction),
      },
      composer
    ),
}))

const { ChatSessionPaneSurface } = await import('@/features/chat/surfaces/ChatSessionPaneSurface')

for (const variant of ['default', 'side'])
  for (const readOnly of [true, false]) {
    test(`${variant} composer preserves host slots and gates actions (readOnly=${readOnly})`, () => {
      const props = {
        capabilities: { composer: { suggestions: {} }, execution: {} },
        composerControl: {
          input: { input: { value: 'draft' }, attachments: {} },
          slots: { afterInput: 'existing' },
        },
        sessionId: 'session',
        variant,
        conversationReadOnly: readOnly,
        scrollRef: { current: null },
      } as unknown as ComponentProps<typeof ChatSessionPaneSurface>
      const markup = renderToStaticMarkup(createElement(ChatSessionPaneSurface, props))
      assert.ok(markup.includes(`data-variant="${variant}"`))
      assert.ok(markup.includes(`data-hidden="${variant === 'side'}"`))
      assert.ok(markup.includes(`data-writable="${!readOnly}"`))
      assert.ok(markup.includes('existing'))
      assert.equal(markup.includes('feature-actions'), !readOnly)
    })
  }
