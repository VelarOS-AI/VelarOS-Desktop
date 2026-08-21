import { lazy, Suspense } from 'react'

import type { DesktopRendererModContribution } from '../../rendererCatalog'
import { AgentEnginesModId } from '../identity'

import { AgentEngineBrandIcon, hasAgentEngineBrandIcon } from './brand/AgentEngineBrandIcon'
import { EngineFolderSetupDialog } from './features/chat/EngineFolderSetupDialog'

const LazyEngineReadinessIndicator = lazy(async () =>
  import('./features/chat/EngineReadinessCard').then((module) => ({
    default: module.EngineReadinessIndicator,
  }))
)

export const AgentEnginesRendererContribution = {
  modId: AgentEnginesModId,
  pages: [],
  settingsSections: [],
  sidebarSlots: [],
  conversationRenderSlots: {},
  runtimeProviders: [],
  specialWindows: [],
  brand: [
    {
      id: 'agent-engines.runtime',
      renderIcon: (request) =>
        request.kind === 'agent-engine' && hasAgentEngineBrandIcon(request.engineId) ? (
          <AgentEngineBrandIcon engineId={request.engineId} size={request.size} />
        ) : null,
    },
  ],
  workspaceStages: [],
  chatSessionBoundaries: [],
  topBarStatus: [
    {
      id: 'agent-engines.readiness',
      render: ({ sessionId, space }) => (
        <Suspense fallback={null}>
          <LazyEngineReadinessIndicator sessionId={sessionId} space={space} />
        </Suspense>
      ),
    },
  ],
  workspaceCreationDialogs: [
    {
      id: 'agent-engines.folder-setup',
      kind: 'agent-engine',
      render: ({ open, onOpenChange, onConfirm }) => (
        <EngineFolderSetupDialog open={open} onOpenChange={onOpenChange} onConfirm={onConfirm} />
      ),
    },
  ],
  workspaceSetupPlaceholders: [],
  browserWorkspaceSurfaces: [],
  navigationEffects: [],
  codeViewerPreviewRenderers: [],
} satisfies DesktopRendererModContribution
