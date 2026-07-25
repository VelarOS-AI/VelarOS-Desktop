interface ResolveChatCommandConsoleProjectRootInput {
  activeProjectRootPath: Nullable<string>
  sessionRootPath: Nullable<string>
}

function normalizeCommandConsoleProjectRoot(rootPath: Nullable<string>): Nullable<string> {
  const normalized = rootPath?.trim()
  return normalized ? normalized : null
}

export function resolveChatCommandConsoleProjectRoot({
  activeProjectRootPath,
  sessionRootPath,
}: ResolveChatCommandConsoleProjectRootInput): Nullable<string> {
  return (
    normalizeCommandConsoleProjectRoot(activeProjectRootPath) ??
    normalizeCommandConsoleProjectRoot(sessionRootPath)
  )
}
