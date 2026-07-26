import type { WorkspaceSpaceKind as WorkspaceSpaceKindValue } from '@shared/capabilities/DesktopCapabilityScopes'
import { isUnboundSpace } from '@components/business/workspace/workspaceSpaceDescriptors'

export interface WorkspaceSessionRenameTarget {
  space: WorkspaceSpaceKindValue
}

export function isWorkspaceSessionRenameAllowed(
  target: WorkspaceSessionRenameTarget
): boolean {
  // 只有无绑定实体的空间成员可自由重命名（root/site 成员标题跟随绑定实体，查 descriptor.binding）。
  return isUnboundSpace(target.space)
}
