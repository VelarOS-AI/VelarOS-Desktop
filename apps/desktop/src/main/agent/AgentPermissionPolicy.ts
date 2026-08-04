import type { ToolPermission } from '@velaros-ai/agent/protocol'

const DesktopAgentPermissions: readonly ToolPermission[] = [
  'network',
  'fs:read',
  'fs:write',
  'process:exec',
  'process:exec:unsafe',
  'system:open',
  'system:app',
  'project:root',
  'screen:capture',
  'window:track',
  'input:control',
  'memory:read',
  'memory:write',
]

/** Desktop 宿主的工具能力授权集合；Kernel 只消费不透明权限标识。 */
class AgentPermissionPolicy {
  public resolveGrantedPermissions(): ToolPermission[] {
    return [...new Set(DesktopAgentPermissions)]
  }
}

export { AgentPermissionPolicy }
