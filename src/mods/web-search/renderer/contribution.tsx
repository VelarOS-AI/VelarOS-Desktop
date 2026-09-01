import { lazy, Suspense } from 'react'

import { buildModOwnedSettingsTabId } from '@velaros/ipc'

import { defineSettingsContribution } from '@/components/settings/registry/settingsContributionRegistry'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { WebSearchModId } from '../identity'

const LazyWebSearchSettingsSection = lazy(async () =>
  import('./components/WebSearchSettingsSection').then((module) => ({
    default: module.WebSearchSettingsSection,
  }))
)

export const WebSearchRendererContribution = {
  modId: WebSearchModId,
  pages: [],
  settingsSections: [
    defineSettingsContribution({
      id: 'mod.velaros.web-search.settings',
      domain: buildModOwnedSettingsTabId(WebSearchModId),
      order: 80,
      source: { kind: 'mod', modId: WebSearchModId, name: 'Web Search' },
      tabLabelKey: 'settings.webSearchTitle',
      render: () => (
        <Suspense fallback={null}>
          <LazyWebSearchSettingsSection />
        </Suspense>
      ),
    }),
  ],
  sidebarSlots: [],
  conversationRenderSlots: {},
  runtimeProviders: [],
  specialWindows: [],
  brand: [],
  workspaceStages: [],
  chatSessionBoundaries: [],
  topBarStatus: [],
  workspaceCreationDialogs: [],
  workspaceSetupPlaceholders: [],
  browserWorkspaceSurfaces: [],
  navigationEffects: [],
  codeViewerPreviewRenderers: [],
} satisfies DesktopRendererModContribution
