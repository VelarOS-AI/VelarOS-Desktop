import type { TurnContextSourceId } from '@velaros-ai/core/types'

import { buildWorkspaceSpaceRecord, getSpaceDescriptor } from './DesktopCapabilityScopeDescriptors'
import type { WorkspaceSpaceKind } from './DesktopCapabilityScopes'

/** 产品级上下文刷新策略；Kernel 只携带不透明的来源标识。 */
export const TurnContextAnchorHeartbeatUserTurns = 10
export const TurnContextAttachDeltaCap = 12
export const TurnContextSourcesBySpace: Record<WorkspaceSpaceKind, readonly TurnContextSourceId[]> =
  buildWorkspaceSpaceRecord((descriptor) => descriptor.turnContextSourceIds)

export const TurnContextProbeToolNames: readonly string[] = [
  'list_files',
  'browser_get_page_state',
  'browser_list_page_targets',
  'tool_map',
]

export function isTurnContextSourceAllowedInSpace(
  sourceId: TurnContextSourceId,
  space: WorkspaceSpaceKind
): boolean {
  return getSpaceDescriptor(space).turnContextSourceIds.includes(sourceId)
}
