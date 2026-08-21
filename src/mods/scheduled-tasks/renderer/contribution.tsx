import { lazy, Suspense } from 'react'
import { ListChecksIcon } from '@phosphor-icons/react'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { ScheduledTasksModId } from '../identity'

const LazyTasksPage = lazy(() => import('./pages/TasksPage'))
const LazyScheduledTaskProposalCard = lazy(async () =>
  import('./components/chat/ScheduledTaskProposalCard').then((module) => ({
    default: module.ScheduledTaskProposalCard,
  }))
)

export const ScheduledTasksRendererContribution = {
  modId: ScheduledTasksModId,
  pages: [
    {
      id: 'tasks',
      path: '/tasks',
      labelKey: 'common.tasks',
      icon: ListChecksIcon,
      order: 25,
      showInSidebar: true,
      render: () => (
        <Suspense fallback={null}>
          <LazyTasksPage />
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
