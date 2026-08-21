import { lazy } from 'react'
import { AppError } from '@velaros-ai/core/error'

import type { ChatMessageRunMarker } from '@hooks/chat/runtime/models/chatTypes'
import { MessageFileChangeSummary } from '@/components/chat/conversation/files/MessageFileChangeSummary'
import { restoreConversationMessageForProduct } from '@/runtime/conversation/projectProductConversationForUi'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { ProjectModId } from '../identity'

import { ProjectAutoApprovalNoticeCard } from './components/business/session/ProjectAutoApprovalNoticeCard'
import { ProjectWorkspaceSetupPlaceholder } from './features/chat/ProjectWorkspaceSetupPlaceholder'

const LazyChatProjectWorkspaceStage = lazy(async () =>
  import('./features/chat/ChatProjectWorkspaceStage').then((module) => ({
    default: module.ChatProjectWorkspaceStage,
  }))
)

export const ProjectRendererContribution = {
  modId: ProjectModId,
  pages: [],
  settingsSections: [],
  sidebarSlots: [],
  conversationRenderSlots: {
    messageFileChangeSummary: ({ runMarker, message, ...rest }) => (
      <MessageFileChangeSummary
        {...rest}
        message={restoreConversationMessageForProduct(message)}
        runMarker={runMarker as Nullable<ChatMessageRunMarker>}
      />
    ),
    stickyDockItemContent: (content) =>
      content.kind === 'project-auto-approval' ? (
        <ProjectAutoApprovalNoticeCard notice={content.notice} onDismiss={content.onDismiss} />
      ) : null,
  },
  runtimeProviders: [],
  specialWindows: [],
  brand: [],
  workspaceStages: [
    {
      id: 'project.workspace-stage',
      kind: 'project',
      render: (context) => {
        if (!context.workspaceRootPath) {
          throw new AppError('VALIDATION', 'Project workspace stage 缺少 workspaceRootPath')
        }
        return (
          <LazyChatProjectWorkspaceStage
            key={context.instanceKey}
            sessionId={context.sessionId}
            workspaceRootPath={context.workspaceRootPath}
            activeWorkspacePath={context.requestedWorkspacePath}
            auxiliaryTabs={context.auxiliaryTabs}
            requestedFileChangeEntry={context.requestedFileChangeEntry}
            requestedReviewFileChangeEntries={context.requestedReviewFileChangeEntries}
            requestedWorkspacePath={context.requestedWorkspacePath}
            embeddedChrome={context.embeddedChrome}
            onFileActionsChange={context.onFileActionsChange}
            onRequestedFileChangeConsumed={context.onRequestedFileChangeConsumed}
            onRequestedReviewFileChangesConsumed={context.onRequestedReviewFileChangesConsumed}
            onStageHasEditorTabsChange={context.onStageHasEditorTabsChange}
            onStageAuxiliaryTabsInactive={context.onStageAuxiliaryTabsInactive}
            onRequestedWorkspacePathConsumed={context.onRequestedWorkspacePathConsumed}
          />
        )
      },
    },
  ],
  chatSessionBoundaries: [],
  topBarStatus: [],
  workspaceCreationDialogs: [],
  workspaceSetupPlaceholders: [
    {
      id: 'project.workspace-setup',
      kind: 'project',
      render: ({ onCreateFolder, onOpenFolder }) => (
        <ProjectWorkspaceSetupPlaceholder
          onCreateFolder={onCreateFolder}
          onOpenFolder={onOpenFolder}
        />
      ),
    },
  ],
  browserWorkspaceSurfaces: [],
  navigationEffects: [],
  codeViewerPreviewRenderers: [],
} satisfies DesktopRendererModContribution
