import type { ChatWorkspaceCrewDebugScope } from '@velaros/core/types'

interface WorkspaceCrewDebugScopeSelection {
  sessionId: string
  scope: ChatWorkspaceCrewDebugScope
}

type WorkspaceCrewDebugScopeSelectionListener = (
  selection: WorkspaceCrewDebugScopeSelection
) => void

const DefaultWorkspaceCrewDebugScope: ChatWorkspaceCrewDebugScope = { kind: 'crew' }
const SelectedWorkspaceCrewDebugScopes = new Map<string, ChatWorkspaceCrewDebugScope>()
const WorkspaceCrewDebugScopeSelectionListeners =
  new Set<WorkspaceCrewDebugScopeSelectionListener>()

function getSelectedWorkspaceCrewDebugScope(sessionId: string): ChatWorkspaceCrewDebugScope {
  return SelectedWorkspaceCrewDebugScopes.get(sessionId) ?? DefaultWorkspaceCrewDebugScope
}

function selectWorkspaceCrewDebugScopeForSession(
  sessionId: string,
  scope: ChatWorkspaceCrewDebugScope
): void {
  SelectedWorkspaceCrewDebugScopes.set(sessionId, scope)
  const selection = { sessionId, scope }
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
  getSelectedWorkspaceCrewDebugScope,
  selectWorkspaceCrewDebugScopeForSession,
  subscribeWorkspaceCrewDebugScopeSelection,
}
export type { WorkspaceCrewDebugScopeSelection, WorkspaceCrewDebugScopeSelectionListener }
