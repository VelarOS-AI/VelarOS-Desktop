import { lazy, Suspense } from 'react'

import { defineSettingsContribution } from '@/components/settings/registry/settingsContributionRegistry'
import { restoreConversationBlockForProduct } from '@/runtime/conversation/projectProductConversationForUi'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { BrowserModId } from '../identity'

import { ChromeBrowserIcon } from './brand/ChromeBrowserIcon'
import { BrowserScreenshotGroup } from './components/chat/BrowserScreenshotGroup'
import { DesktopBrowserProductRuntimeProvider } from './runtime/browser/DesktopBrowserProductRuntimeProvider'

const LazyBrowserPreviewWindowPage = lazy(async () =>
  import('./pages/BrowserPreviewWindowPage').then((module) => ({
    default: module.BrowserPreviewWindowPage,
  }))
)
const LazyChatBrowserStageEntryPoint = lazy(async () =>
  import('./features/chat/ChatBrowserStageEntryPoint').then((module) => ({
    default: module.ChatBrowserStageEntryPoint,
  }))
)
const LazyBrowserPreferencesSettingsSection = lazy(async () =>
  import('./components/settings/BrowserPreferencesSettingsSection').then((module) => ({
    default: module.BrowserPreferencesSettingsSection,
  }))
)

export const BrowserRendererContribution = {
  modId: BrowserModId,
  pages: [],
  settingsSections: [
    defineSettingsContribution({
      id: 'mod.velaros.browser.preferences',
      domain: 'preferences',
      order: 120,
      source: { kind: 'mod', modId: BrowserModId, name: 'Browser Workspace' },
      render: () => (
        <Suspense fallback={null}>
          <LazyBrowserPreferencesSettingsSection />
        </Suspense>
      ),
    }),
  ],
  sidebarSlots: [],
  conversationRenderSlots: {
    browserScreenshotGroup: ({ blocks, displayMode, sessionId }) => (
      <BrowserScreenshotGroup
        key="browser-screenshots"
        blocks={blocks.map(restoreConversationBlockForProduct)}
        displayMode={displayMode}
        sessionId={sessionId}
      />
    ),
  },
  runtimeProviders: [
    {
      id: 'browser.product-runtime',
      Provider: DesktopBrowserProductRuntimeProvider,
    },
  ],
  specialWindows: [
    {
      id: 'browser.preview-window',
      match: (location) => {
        const route = new URL(location.hash.slice(1) || '/', 'http://velaros.local')
        if (route.pathname !== '/browser-preview') return null
        return { locale: route.searchParams.get('locale') === 'en-US' ? 'en-US' : 'zh-CN' }
      },
      Component: LazyBrowserPreviewWindowPage,
    },
  ],
  brand: [
    {
      id: 'browser.chrome',
      renderIcon: (request) =>
        request.kind === 'browser' ? <ChromeBrowserIcon size={request.size} /> : null,
    },
  ],
  workspaceStages: [],
  chatSessionBoundaries: [],
  topBarStatus: [],
  workspaceCreationDialogs: [],
  workspaceSetupPlaceholders: [],
  browserWorkspaceSurfaces: [
    {
      id: 'browser.workspace-surface',
      kind: 'browser',
      Component: LazyChatBrowserStageEntryPoint,
    },
  ],
  navigationEffects: [],
  codeViewerPreviewRenderers: [],
} satisfies DesktopRendererModContribution
