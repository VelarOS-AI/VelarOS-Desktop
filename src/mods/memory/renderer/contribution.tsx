import { defineSettingsContribution } from '@/components/settings/registry/settingsContributionRegistry'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { MemoryModId } from '../identity'

import { MemorySettingsSection } from './components/MemorySettingsSection'

export const MemoryRendererContribution = {
  modId: MemoryModId,
  pages: [],
  settingsSections: [
    defineSettingsContribution({
      id: 'memory.settings',
      domain: 'memory',
      source: { kind: 'mod', modId: MemoryModId, name: '记忆' },
      render: () => <MemorySettingsSection />,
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
  codeViewerPreviewRenderers: [],
  navigationEffects: [],
} satisfies DesktopRendererModContribution
