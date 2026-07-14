import type { ToolPermission } from '@velaros/core/types'

/**
 * 默认授予所有 Agent 的全量权限白名单。
 *
 * 注意：ToolPermission 现在表示工具的底层能力/风险标签，不再作为默认 ToolOS
 * 或 ToolRegistry 可见性门槛。真正的硬阻断由角色、能力、运行态、插件用户动作和
 * 高风险审批承担；未来如果引入 hard-deny 配置，应在执行策略层明确处理。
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
 * ChatExecutionCoordinator 在构造 AgentConfig 前调用本类得到 grantedPermissions；
 * 调用方可把它作为底层能力审计信息传入工具上下文。
 */
class PermissionPolicy {
  /** 返回去重后的权限列表，调用方可直接放进 grantedPermissions Set 中。 */
  public resolveGrantedPermissions(): ToolPermission[] {
    return [...new Set(BASE_AGENT_PERMISSIONS)]
  }
}

export { PermissionPolicy }
export { PermissionPolicy as AgentPermissionPolicy }
