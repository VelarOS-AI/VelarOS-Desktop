import type { ToolPermission } from '@velaros/core/types'

/**
 * 默认授予所有 Agent 的全量权限白名单。
 *
 * 注意：当前实现把所有 ToolPermission 一次性下发，意味着 UI 的“权限开关”不会
 * 影响工具暴露面，只有 ToolRegistry 的类别授权/feature 检查仍然生效。如果
 * 未来需要按用户设置动态裁剪权限，应在 resolveGrantedPermissions 内读取
 * 系统配置后再返回。
 */
const BASE_AGENT_PERMISSIONS: readonly ToolPermission[] = [
  'network',
  'fs:read',
  'fs:write',
  'process:exec',
  'process:exec:unsafe',
  'system:open',
  'system:app',
  'workspace:root',
  'screen:capture',
  'window:track',
  'input:control',
  'memory:read',
  'memory:write',
]

/**
 * Agent 权限策略。
 *
 * ChatExecutionCoordinator 在构造 AgentConfig 前调用本类得到
 * grantedPermissions；ToolRegistry 再用这个集合过滤掉缺少权限声明的工具。
 */
class PermissionPolicy {
  /** 返回去重后的权限列表，调用方可直接放进 grantedPermissions Set 中。 */
  public resolveGrantedPermissions(): ToolPermission[] {
    return [...new Set(BASE_AGENT_PERMISSIONS)]
  }
}

export { PermissionPolicy }
export { PermissionPolicy as AgentPermissionPolicy }
