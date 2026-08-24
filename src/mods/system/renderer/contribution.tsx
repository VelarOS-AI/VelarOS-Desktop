import { lazy, Suspense } from 'react'

import { defineSettingsContribution } from '@/components/settings/registry/settingsContributionRegistry'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { SystemModId } from '../identity'

import { SystemToolInstallSuggestionCard } from './components/chat/SystemToolInstallSuggestionCard'

const LazyChatSystemWorkspaceStage = lazy(async () =>
  import('./features/chat/ChatSystemWorkspaceStage').then((module) => ({
    default: module.ChatSystemWorkspaceStage,
  }))
)
const LazySystemSettingsSection = lazy(async () =>
  import('./components/settings/SystemSettingsSection').then((module) => ({
    default: module.SystemSettingsSection,
  }))
)

export const SystemRendererContribution = {
  modId: SystemModId,
  pages: [],
  settingsSections: [
    defineSettingsContribution({
      id: 'builtin.system',
      domain: 'system',
      source: { modId: SystemModId, modName: '系统' },
      render: () => (
        <Suspense fallback={null}>
          <LazySystemSettingsSection />
        </Suspense>
      ),
    }),
  ],
  sidebarSlots: [],
  conversationRenderSlots: {
    systemToolInstall: ({ block }) => <SystemToolInstallSuggestionCard block={block} />,
  },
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
