/**
 * Chat stream scope key。
 *
 * v5 / member=session 模型下，一个成员会话即一个工作区（sessionId === 旧 workspaceContextId）。
 * scope key 就是 sourceSessionId 本身，不再编码独立的 workspaceContextId。
 */
export interface ChatStreamScope {
  sourceSessionId: string
}

export function createChatStreamScopeKey(sourceSessionId: string): string {
  return sourceSessionId
}

export function readChatStreamScopeKey(scope: ChatStreamScope): string {
  return createChatStreamScopeKey(scope.sourceSessionId)
}

export function readChatStreamSourceSessionId(scopeKey: string): string {
  return scopeKey
}
