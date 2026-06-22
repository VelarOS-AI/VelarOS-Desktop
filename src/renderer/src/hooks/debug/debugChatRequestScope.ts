type DebugChatRequestScopeRunner<T> = () => Promise<T>

export interface DebugChatRequestScope {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
}

let activeDebugChatRequestScope: Nullable<DebugChatRequestScope> = null
const activeDebugChatRequestScopeStack: DebugChatRequestScope[] = []

function normalizeSessionId(sessionId: string): Nullable<string> {
  const normalized = sessionId.trim()
  return normalized ? normalized : null
}

function normalizeWorkspaceContextId(workspaceContextId?: LooseOptional<string>): Nullable<string> {
  const normalized = workspaceContextId?.trim()
  return normalized ? normalized : null
}

function normalizeScope(input: string | DebugChatRequestScope): Nullable<DebugChatRequestScope> {
  const normalizedSessionId = normalizeSessionId(isString(input) ? input : input.sessionId)
  if (!normalizedSessionId) return null

  const workspaceContextId = isString(input)
    ? null
    : normalizeWorkspaceContextId(input.workspaceContextId)
  return {
    sessionId: normalizedSessionId,
    workspaceContextId: toOptional(workspaceContextId),
  }
}

export function getActiveDebugChatRequestScope(): Nullable<DebugChatRequestScope> {
  return activeDebugChatRequestScope
}

export function getActiveDebugChatRequestSessionId(): Nullable<string> {
  return toNullable(activeDebugChatRequestScope?.sessionId)
}

export async function runInDebugChatRequestScope<T>(
  input: string | DebugChatRequestScope,
  runner: DebugChatRequestScopeRunner<T>
): Promise<T> {
  const scope = normalizeScope(input)
  if (!scope) return runner()

  activeDebugChatRequestScopeStack.push(scope)
  activeDebugChatRequestScope = scope

  try {
    return await runner()
  } finally {
    activeDebugChatRequestScopeStack.pop()
    activeDebugChatRequestScope = toNullable(
      activeDebugChatRequestScopeStack[activeDebugChatRequestScopeStack.length - 1]
    )
  }
}
