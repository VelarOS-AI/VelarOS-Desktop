import { lazy, type ReactElement, Suspense } from 'react'

import { buildModOwnedSettingsTabId } from '@velaros/ipc'

import { defineSettingsContribution } from '@/components/settings/registry/settingsContributionRegistry'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { VideoGenerationCredentialSettingKeys, VideoGenerationSettingKeys } from '../contracts'
import { VideoGenerationModId } from '../identity'

const LazyMediaGenerationSettingsSection = lazy(async () =>
  import('../../image-generation/shared/renderer/MediaGenerationSettingsSection').then(
    (module) => ({ default: module.MediaGenerationSettingsSection })
  )
)
const LazyMediaGenerationToolCard = lazy(async () =>
  import('../../image-generation/shared/renderer/MediaGenerationToolCard').then((module) => ({
    default: module.MediaGenerationToolCard,
  }))
)

function VideoGenerationToolCard(
  props: Parameters<typeof LazyMediaGenerationToolCard>[0]
): ReactElement {
  return (
    <Suspense fallback={null}>
      <LazyMediaGenerationToolCard {...props} />
    </Suspense>
  )
}

const ProviderLabels = Object.freeze({
  google: 'Google Veo',
  runway: 'Runway',
})

export const VideoGenerationRendererContribution = {
  modId: VideoGenerationModId,
  pages: [],
  settingsSections: [
    defineSettingsContribution({
      id: 'mod.velaros.video-generation.settings',
      domain: buildModOwnedSettingsTabId(VideoGenerationModId),
      order: 82,
      source: { kind: 'mod', modId: VideoGenerationModId, name: 'Video Generation' },
      tabLabelKey: 'settings.videoGenerationTitle',
      render: () => (
        <Suspense fallback={null}>
          <LazyMediaGenerationSettingsSection
            kind="video"
            modId={VideoGenerationModId}
            providerLabels={ProviderLabels}
            settingKeys={{
              ...VideoGenerationSettingKeys,
              ...VideoGenerationCredentialSettingKeys,
            }}
          />
        </Suspense>
      ),
    }),
  ],
  toolRenderers: [
    {
      toolNames: ['media:generate_video'],
      component: VideoGenerationToolCard,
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
