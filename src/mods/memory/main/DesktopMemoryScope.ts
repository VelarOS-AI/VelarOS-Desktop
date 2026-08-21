import {
  buildProjectMemoryScope,
  buildSiteMemoryScope,
  type MemoryScopeId,
  scopeTypeForScopeId,
  SYSTEM_MEMORY_SCOPE,
} from '@velaros-ai/memory'

import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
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

/**
 * 空间 → 记忆作用域的唯一映射。分派轴是空间 descriptor 声明的 `memoryScope` 语义名，
 * 不是空间枚举：未注册/未识别空间回落共享 system 池（与改造前的 if 链真值表逐字节一致）。
 * 新空间声明 `memoryScope` 即接入，本函数零改动。
 */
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

  switch (spaceRegistry.resolve(scope)?.memoryScope) {
    case 'site-origin':
      return buildSiteMemoryScope(safeOrigin(input.browserSiteUrl))
    case 'project-root':
      return buildProjectMemoryScope(input.activeProjectRoot)
    default:
      return SYSTEM_MEMORY_SCOPE
  }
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
