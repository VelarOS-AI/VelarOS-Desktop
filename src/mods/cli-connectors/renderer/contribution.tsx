import { lazy, Suspense } from 'react'

import { defineSettingsContribution } from '@/components/settings/registry/settingsContributionRegistry'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { CliConnectorsModId } from '../identity'

const LazyCliConnectorMarketplacePanel = lazy(async () =>
  import('./components/CliConnectorMarketplacePanel').then((module) => ({
    default: module.CliConnectorMarketplacePanel,
  }))
)

export const CliConnectorsRendererContribution = {
  modId: CliConnectorsModId,
  pages: [],
  settingsSections: [
    defineSettingsContribution({
      id: 'mod.velaros.cli-connectors.settings',
      domain: 'extensions',
      order: 120,
      source: { modId: CliConnectorsModId, modName: 'CLI Connectors' },
      render: () => (
        <Suspense fallback={null}>
          <LazyCliConnectorMarketplacePanel />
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
