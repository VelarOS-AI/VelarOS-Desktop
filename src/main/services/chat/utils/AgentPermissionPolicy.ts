import type { ToolPermission } from '@shared/types'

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

class AgentPermissionPolicy {
  resolveGrantedPermissions(): ToolPermission[] {
    return [...new Set(BASE_AGENT_PERMISSIONS)]
  }
}

export { AgentPermissionPolicy }
