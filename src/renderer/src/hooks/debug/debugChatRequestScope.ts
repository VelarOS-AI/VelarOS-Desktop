type DebugChatRequestScopeRunner<T> = () => Promise<T>

let activeDebugChatRequestSessionId: Nullable<string> = null
const activeDebugChatRequestSessionStack: string[] = []

function normalizeSessionId(sessionId: string): Nullable<string> {
  const normalized = sessionId.trim()
  return normalized ? normalized : null
}

export function getActiveDebugChatRequestSessionId(): Nullable<string> {
  return activeDebugChatRequestSessionId
}

export async function runInDebugChatRequestScope<T>(
  sessionId: string,
  runner: DebugChatRequestScopeRunner<T>
): Promise<T> {
  const normalizedSessionId = normalizeSessionId(sessionId)
  if (!normalizedSessionId) return runner()

  activeDebugChatRequestSessionStack.push(normalizedSessionId)
  activeDebugChatRequestSessionId = normalizedSessionId

  try {
    return await runner()
  } finally {
    activeDebugChatRequestSessionStack.pop()
    activeDebugChatRequestSessionId = toNullable(
      activeDebugChatRequestSessionStack[activeDebugChatRequestSessionStack.length - 1]
    )
  }
}
