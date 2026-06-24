import type { ChatWorkspaceCrewDebugScope } from '@velaros/core/types'

interface WorkspaceCrewDebugScopeSelection {
  sessionId: string
  workspaceContextId?: string
  scope: ChatWorkspaceCrewDebugScope
}

type WorkspaceCrewDebugScopeSelectionListener = (
  selection: WorkspaceCrewDebugScopeSelection
) => void

const DefaultWorkspaceCrewDebugScope: ChatWorkspaceCrewDebugScope = { kind: 'crew' }
const SelectedWorkspaceCrewDebugScopes = new Map<string, ChatWorkspaceCrewDebugScope>()
const WorkspaceCrewDebugScopeSelectionListeners =
  new Set<WorkspaceCrewDebugScopeSelectionListener>()

function normalizeWorkspaceContextId(workspaceContextId?: LooseOptional<string>): Nullable<string> {
  const normalized = workspaceContextId?.trim()
  return normalized ? normalized : null
}

function createWorkspaceCrewDebugSelectionKey(
  sessionId: string,
  workspaceContextId?: LooseOptional<string>
): string {
  const normalizedWorkspaceContextId = normalizeWorkspaceContextId(workspaceContextId)
  return normalizedWorkspaceContextId
    ? `${sessionId}:workspace:${normalizedWorkspaceContextId}`
    : sessionId
}

function getSelectedWorkspaceCrewDebugScope(
  sessionId: string,
  workspaceContextId?: LooseOptional<string>
): ChatWorkspaceCrewDebugScope {
  return (
    SelectedWorkspaceCrewDebugScopes.get(
      createWorkspaceCrewDebugSelectionKey(sessionId, workspaceContextId)
    ) ?? DefaultWorkspaceCrewDebugScope
  )
}

function selectWorkspaceCrewDebugScopeForSession(
  sessionId: string,
  scope: ChatWorkspaceCrewDebugScope
): void
function selectWorkspaceCrewDebugScopeForSession(
  sessionId: string,
  workspaceContextId: LooseOptional<string>,
  scope: ChatWorkspaceCrewDebugScope
): void
function selectWorkspaceCrewDebugScopeForSession(
  sessionId: string,
  workspaceContextIdOrScope: LooseOptional<string> | ChatWorkspaceCrewDebugScope,
  scope?: ChatWorkspaceCrewDebugScope
): void {
  const hasWorkspaceContextArgument = isString(workspaceContextIdOrScope)
  const workspaceContextId = hasWorkspaceContextArgument
    ? normalizeWorkspaceContextId(workspaceContextIdOrScope)
    : null
  const nextScope: ChatWorkspaceCrewDebugScope = hasWorkspaceContextArgument
    ? scope ?? DefaultWorkspaceCrewDebugScope
    : workspaceContextIdOrScope ?? DefaultWorkspaceCrewDebugScope
  SelectedWorkspaceCrewDebugScopes.set(
    createWorkspaceCrewDebugSelectionKey(sessionId, workspaceContextId),
    nextScope
  )
  const selection = {
    sessionId,
    workspaceContextId: toOptional(workspaceContextId),
    scope: nextScope,
  }
  for (const listener of [...WorkspaceCrewDebugScopeSelectionListeners]) listener(selection)
}

function subscribeWorkspaceCrewDebugScopeSelection(
  listener: WorkspaceCrewDebugScopeSelectionListener
): () => void {
  WorkspaceCrewDebugScopeSelectionListeners.add(listener)
  return () => {
    WorkspaceCrewDebugScopeSelectionListeners.delete(listener)
  }
}

export {
  createWorkspaceCrewDebugSelectionKey,
  getSelectedWorkspaceCrewDebugScope,
  selectWorkspaceCrewDebugScopeForSession,
  subscribeWorkspaceCrewDebugScopeSelection,
}
export type { WorkspaceCrewDebugScopeSelection, WorkspaceCrewDebugScopeSelectionListener }
