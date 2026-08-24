import { lazy, Suspense } from 'react'
import { FlagPennantIcon } from '@phosphor-icons/react'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { FlaggedTasksModId } from '../identity'

const LazyFlaggedTaskSuggestionCard = lazy(async () =>
  import('./components/FlaggedTaskSuggestionCard').then((module) => ({
    default: module.FlaggedTaskSuggestionCard,
  }))
)
const LazyFlaggedTasksPage = lazy(() => import('./pages/FlaggedTasksPage'))

export const FlaggedTasksRendererContribution = {
  modId: FlaggedTasksModId,
  pages: [
    {
      id: 'flagged-tasks',
      path: '/flagged-tasks',
      labelKey: 'flaggedTasksPage.title',
      icon: FlagPennantIcon,
      order: 23,
      showInSidebar: true,
      render: () => (
        <Suspense fallback={null}>
          <LazyFlaggedTasksPage />
        </Suspense>
      ),
    },
  ],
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
