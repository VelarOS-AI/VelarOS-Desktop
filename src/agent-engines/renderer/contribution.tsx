import { lazy, Suspense } from 'react'

import type { AgentEngineId } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { AgentEngineBrandIcon, hasAgentEngineBrandIcon } from './brand/AgentEngineBrandIcon'
import { EngineFolderSetupDialog } from './features/chat/EngineFolderSetupDialog'

const LazyEngineReadinessIndicator = lazy(async () =>
  import('./features/chat/EngineReadinessCard').then((module) => ({
    default: module.EngineReadinessIndicator,
  }))
)

export function renderAgentEngineTopBarStatus(context: {
  readonly sessionId: string
  readonly space: WorkspaceSpaceKind
}) {
  return (
    <Suspense fallback={null}>
      <LazyEngineReadinessIndicator sessionId={context.sessionId} space={context.space} />
    </Suspense>
  )
}

export function renderAgentEngineWorkspaceCreationDialog(context: {
  readonly engineId: AgentEngineId
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onConfirm: (workspaceRoot: string) => Promise<void>
}) {
  return (
    <EngineFolderSetupDialog
      engineId={context.engineId}
      open={context.open}
      onOpenChange={context.onOpenChange}
      onConfirm={context.onConfirm}
    />
  )
}

export function renderAgentEngineBrandIcon(request: {
  readonly engineId: AgentEngineId
  readonly size?: number
}) {
  return hasAgentEngineBrandIcon(request.engineId) ? (
    <AgentEngineBrandIcon engineId={request.engineId} size={request.size} />
  ) : null
}
