export interface ChatStreamScope {
  sourceSessionId: string
  sourceWorkspaceContextId?: LooseOptional<string>
}

const WorkspaceContextScopeSeparator = '::workspace-context::'

function normalizeWorkspaceContextId(
  workspaceContextId?: LooseOptional<string>
): Nullable<string> {
  const normalized = workspaceContextId?.trim()
  return normalized ? normalized : null
}

export function createChatStreamScopeKey(
  sourceSessionId: string,
  sourceWorkspaceContextId?: LooseOptional<string>
): string {
  const contextId = normalizeWorkspaceContextId(sourceWorkspaceContextId)
  return contextId
    ? `${sourceSessionId}${WorkspaceContextScopeSeparator}${contextId}`
    : sourceSessionId
}

export function readChatStreamScopeKey(scope: ChatStreamScope): string {
  return createChatStreamScopeKey(scope.sourceSessionId, scope.sourceWorkspaceContextId)
}

export function readChatStreamSourceSessionId(scopeKey: string): string {
  const separatorIndex = scopeKey.indexOf(WorkspaceContextScopeSeparator)
  return separatorIndex >= 0 ? scopeKey.slice(0, separatorIndex) : scopeKey
}

export { normalizeWorkspaceContextId as normalizeChatStreamWorkspaceContextId }
