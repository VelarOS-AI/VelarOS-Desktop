import { WorkspaceSpaceKind } from '../constants/workspaceSpaces'
import { getSpaceDescriptor } from '../spaces/spaceDescriptors'

/**
 * 记忆作用域 id（序列化字符串）——空间自然实体的归集键，取代旧的
 * session / workspaceContextId 作用域轴。跨会话共享、按实体/相关性召回。
 *
 * - `global`         —— 跨一切的全局证据
 * - `project:<root>` —— project 空间，按项目根聚
 * - `site:<origin>`  —— browser 空间，按站点 origin 聚
 * - `system`         —— system 空间共享池，靠相关性召回（taskKey 仅可选聚类标签）
 */
export type MemoryScopeId = string

export const GLOBAL_MEMORY_SCOPE = 'global'
export const SYSTEM_MEMORY_SCOPE = 'system'

/**
 * 由 scopeId 前缀确定性派生 scopeType。只有真正的 `global` 才是「跨一切可见」类型；
 * `site:`/`system` 必须归各自类型而不是塌陷成 global，否则召回的 `scope_type = 'global'`
 * 逃逸分支会让站点/系统记忆泄漏进任意会话。
 */
export function scopeTypeForScopeId(
  scopeId: LooseOptional<string>
): 'global' | 'workspace' | 'site' | 'system' {
  const normalized = scopeId?.trim() ?? ''
  if (normalized.startsWith('project:')) return 'workspace'
  if (normalized.startsWith('site:')) return 'site'
  if (normalized === SYSTEM_MEMORY_SCOPE) return 'system'
  return 'global'
}

/** project 空间 scope：`project:<root>`；无根回退 system 池。 */
export function buildProjectMemoryScope(root: LooseOptional<string>): MemoryScopeId {
  const normalized = root?.trim()
  return normalized ? `project:${normalized}` : SYSTEM_MEMORY_SCOPE
}

/** browser 空间 scope：`site:<origin>`；无 origin 回退 system 池。 */
export function buildSiteMemoryScope(origin: LooseOptional<string>): MemoryScopeId {
  const normalized = origin?.trim()
  return normalized ? `site:${normalized}` : SYSTEM_MEMORY_SCOPE
}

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
 * 由当前空间 + 实体键派生 scopeId。声明式 space 优先，缺省回退运行态推断
 * （与 AgentSurfaceProfile.resolveActiveWorkspaceSpace 判定顺序一致）。
 * 空间实体键缺失（如 project 无根 / browser 无 origin）时回退 `system` 共享池。
 */
export function resolveActiveMemoryScope(input: {
  space?: LooseOptional<WorkspaceSpaceKind>
  browserModeActive?: boolean
  browserSiteUrl?: LooseOptional<string>
  activeProjectRoot?: LooseOptional<string>
}): MemoryScopeId {
  const space =
    input.space ??
    (input.browserModeActive
      ? WorkspaceSpaceKind.Browser
      : input.activeProjectRoot?.trim()
        ? WorkspaceSpaceKind.Project
        : WorkspaceSpaceKind.System)

  // 阶段①查表化（宪章 §2）：记忆归集策略读空间 descriptor 的 `memoryScope` 派生轴，不再 switch 枚举。
  // 新空间声明 memoryScope 即自动接入,零改本函数。逐字节等价于按 space switch。
  switch (getSpaceDescriptor(space).memoryScope) {
    case 'site-origin':
      return buildSiteMemoryScope(safeOrigin(input.browserSiteUrl))
    case 'project-root':
      return buildProjectMemoryScope(input.activeProjectRoot)
    case 'system':
      return SYSTEM_MEMORY_SCOPE
  }
}
