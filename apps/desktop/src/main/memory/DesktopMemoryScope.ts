import {
  buildProjectMemoryScope,
  buildSiteMemoryScope,
  type MemoryScopeId,
  scopeTypeForScopeId,
  SYSTEM_MEMORY_SCOPE,
} from '@velaros-ai/memory'

import {
  WorkspaceSpaceKind as Scope,
  type WorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'

function safeOrigin(url: LooseOptional<string>): string {
  const raw = url?.trim()
  if (!raw) return ''
  try {
    return new URL(raw).origin
  } catch {
    return ''
  }
}

export function resolveDesktopMemoryScope(input: {
  scope?: LooseOptional<WorkspaceSpaceKind>
  browserModeActive?: boolean
  browserSiteUrl?: LooseOptional<string>
  activeProjectRoot?: LooseOptional<string>
}): MemoryScopeId {
  const scope =
    input.scope ??
    (input.browserModeActive
      ? Scope.Browser
      : input.activeProjectRoot?.trim()
        ? Scope.Project
        : Scope.System)

  if (scope === Scope.Browser) return buildSiteMemoryScope(safeOrigin(input.browserSiteUrl))
  if (scope === Scope.Project) return buildProjectMemoryScope(input.activeProjectRoot)
  return SYSTEM_MEMORY_SCOPE
}

export function resolveDesktopMemoryHostScope(
  input: Parameters<typeof resolveDesktopMemoryScope>[0]
) {
  const scopeId = resolveDesktopMemoryScope(input)
  return {
    scopeId,
    scopeType: scopeTypeForScopeId(scopeId),
  }
}
