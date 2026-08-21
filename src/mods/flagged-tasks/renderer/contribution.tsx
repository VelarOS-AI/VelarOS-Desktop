import { lazy, Suspense } from 'react'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { FlaggedTasksModId } from '../identity'

const LazyFlaggedTaskSuggestionCard = lazy(async () =>
  import('./components/FlaggedTaskSuggestionCard').then((module) => ({
    default: module.FlaggedTaskSuggestionCard,
  }))
)

export const FlaggedTasksRendererContribution = {
  modId: FlaggedTasksModId,
  pages: [],
  settingsSections: [],
  sidebarSlots: [],
  conversationRenderSlots: {
    flaggedTaskSuggestion: ({ block, sessionId }) => (
      <Suspense fallback={null}>
        <LazyFlaggedTaskSuggestionCard block={block} sessionId={sessionId} />
      </Suspense>
    ),
  },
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
