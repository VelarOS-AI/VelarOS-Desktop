import { lazy } from 'react'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { SystemModId } from '../identity'

const LazyChatSystemWorkspaceStage = lazy(async () =>
  import('./features/chat/ChatSystemWorkspaceStage').then((module) => ({
    default: module.ChatSystemWorkspaceStage,
  }))
)
export const SystemRendererContribution = {
  modId: SystemModId,
  pages: [],
  settingsSections: [],
  sidebarSlots: [],
  conversationRenderSlots: {},
  runtimeProviders: [],
  specialWindows: [],
  brand: [],
  workspaceStages: [
    {
      id: 'system.workspace-stage',
      kind: 'system',
      render: (context) => (
        <LazyChatSystemWorkspaceStage
          sessionId={context.sessionId}
          auxiliaryTabs={context.auxiliaryTabs}
          requestedWorkspacePath={context.requestedSystemWorkspacePath}
          onFileActionsChange={context.onFileActionsChange}
          onStageHasEditorTabsChange={context.onStageHasEditorTabsChange}
          onStageAuxiliaryTabsInactive={context.onStageAuxiliaryTabsInactive}
          onRequestedWorkspacePathConsumed={context.onRequestedSystemWorkspacePathConsumed}
        />
      ),
    },
  ],
  chatSessionBoundaries: [],
  topBarStatus: [],
  workspaceCreationDialogs: [],
  workspaceSetupPlaceholders: [],
  browserWorkspaceSurfaces: [],
  navigationEffects: [],
  codeViewerPreviewRenderers: [],
} satisfies DesktopRendererModContribution
