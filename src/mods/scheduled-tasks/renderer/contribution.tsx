import { lazy, Suspense } from 'react'
import { CalendarCheckIcon } from '@phosphor-icons/react'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { ScheduledTasksModId } from '../identity'

const LazyScheduledTasksPage = lazy(() => import('./pages/ScheduledTasksPage'))
const LazyScheduledTaskProposalCard = lazy(async () =>
  import('./components/chat/ScheduledTaskProposalCard').then((module) => ({
    default: module.ScheduledTaskProposalCard,
  }))
)

export const ScheduledTasksRendererContribution = {
  modId: ScheduledTasksModId,
  pages: [
    {
      id: 'scheduled-tasks',
      path: '/scheduled-tasks',
      labelKey: 'tasksPage.scheduledTitle',
      icon: CalendarCheckIcon,
      order: 25,
      showInSidebar: true,
      render: () => (
        <Suspense fallback={null}>
          <LazyScheduledTasksPage />
        </Suspense>
      ),
    },
  ],
  settingsSections: [],
  sidebarSlots: [],
  conversationRenderSlots: {
    scheduledTaskProposal: ({ block, sessionId }) => (
      <Suspense fallback={null}>
        <LazyScheduledTaskProposalCard block={block} sessionId={sessionId} />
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
