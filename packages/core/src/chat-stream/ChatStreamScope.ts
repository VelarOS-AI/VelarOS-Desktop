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

/**
 * 从 scope key 解析其编码的 workspaceContextId（无则返回 null）。
 *
 * contextId 始终编码在 scope key 中（见 createChatStreamScopeKey），因此这是
 * stream→context 归属的唯一真实来源，不需要任何并行 Map 旁路。
 */
export function readChatStreamWorkspaceContextId(scopeKey: string): Nullable<string> {
  const separatorIndex = scopeKey.indexOf(WorkspaceContextScopeSeparator)
  if (separatorIndex < 0) return null
  const contextId = scopeKey.slice(separatorIndex + WorkspaceContextScopeSeparator.length).trim()
  return contextId ? contextId : null
}

export { normalizeWorkspaceContextId as normalizeChatStreamWorkspaceContextId }
