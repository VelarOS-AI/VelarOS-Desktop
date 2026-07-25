import type { ChatWorkspaceCrewDebugScope } from '@velaros-ai/core/types'

// member=session：crew debug 选择按 sessionId 分区（一个会话即一个工作区）。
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

function createWorkspaceCrewDebugSelectionKey(sessionId: string): string {
  return sessionId
}

function getSelectedWorkspaceCrewDebugScope(sessionId: string): ChatWorkspaceCrewDebugScope {
  return (
    SelectedWorkspaceCrewDebugScopes.get(createWorkspaceCrewDebugSelectionKey(sessionId)) ??
    DefaultWorkspaceCrewDebugScope
  )
}

function selectWorkspaceCrewDebugScopeForSession(
  sessionId: string,
  scope: ChatWorkspaceCrewDebugScope
): void {
  const nextScope = scope ?? DefaultWorkspaceCrewDebugScope
  SelectedWorkspaceCrewDebugScopes.set(
    createWorkspaceCrewDebugSelectionKey(sessionId),
    nextScope
  )
  const selection = { sessionId, scope: nextScope }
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
