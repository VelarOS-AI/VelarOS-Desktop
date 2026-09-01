import { lazy, type ReactElement, Suspense } from 'react'

import { buildModOwnedSettingsTabId } from '@velaros/ipc'

import { defineSettingsContribution } from '@/components/settings/registry/settingsContributionRegistry'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { ImageGenerationCredentialSettingKeys, ImageGenerationSettingKeys } from '../contracts'
import { ImageGenerationModId } from '../identity'

const LazyMediaGenerationSettingsSection = lazy(async () =>
  import('../shared/renderer/MediaGenerationSettingsSection').then((module) => ({
    default: module.MediaGenerationSettingsSection,
  }))
)
const LazyMediaGenerationToolCard = lazy(async () =>
  import('../shared/renderer/MediaGenerationToolCard').then((module) => ({
    default: module.MediaGenerationToolCard,
  }))
)

function ImageGenerationToolCard(
  props: Parameters<typeof LazyMediaGenerationToolCard>[0]
): ReactElement {
  return (
    <Suspense fallback={null}>
      <LazyMediaGenerationToolCard {...props} />
    </Suspense>
  )
}

const ProviderLabels = Object.freeze({
  openai: 'OpenAI',
  google: 'Google Gemini',
  runway: 'Runway',
  stability: 'Stability AI',
})

export const ImageGenerationRendererContribution = {
  modId: ImageGenerationModId,
  pages: [],
  settingsSections: [
    defineSettingsContribution({
      id: 'mod.velaros.image-generation.settings',
      domain: buildModOwnedSettingsTabId(ImageGenerationModId),
      order: 81,
      source: { kind: 'mod', modId: ImageGenerationModId, name: 'Image Generation' },
      tabLabelKey: 'settings.imageGenerationTitle',
      render: () => (
        <Suspense fallback={null}>
          <LazyMediaGenerationSettingsSection
            kind="image"
            modId={ImageGenerationModId}
            providerLabels={ProviderLabels}
            settingKeys={{
              ...ImageGenerationSettingKeys,
              ...ImageGenerationCredentialSettingKeys,
            }}
          />
        </Suspense>
      ),
    }),
  ],
  toolRenderers: [
    {
      toolNames: ['media:generate_image'],
      component: ImageGenerationToolCard,
    },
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
