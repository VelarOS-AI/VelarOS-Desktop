import type { TurnContextSourceId } from '@velaros-ai/agent/protocol'

import {
  buildProjectSpaceRecord,
  getSpaceDescriptor,
  spaceRegistry,
} from './DesktopCapabilityScopeDescriptors'
import type { WorkspaceSpaceKind } from './DesktopCapabilityScopes'

/** 产品级上下文刷新策略；Kernel 只携带不透明的来源标识。 */
export const TurnContextAnchorHeartbeatUserTurns = 10
export const TurnContextAttachDeltaCap = 12
export const TurnContextSourcesBySpace: Record<WorkspaceSpaceKind, readonly TurnContextSourceId[]> =
  buildProjectSpaceRecord((descriptor) => descriptor.turnContextSourceIds)

export const TurnContextProbeToolNames: readonly string[] = [
  'list_files',
  'browser:get_page_state',
  'browser:list_page_targets',
  'tooling:map',
]

export function isTurnContextSourceAllowedInSpace(
  sourceId: TurnContextSourceId,
  space: WorkspaceSpaceKind
): boolean {
  return getSpaceDescriptor(space).turnContextSourceIds.includes(sourceId)
}

/**
 * 反查某来源被哪些空间声明，供装配期填 `TurnContextDeltaSource.scopes`。
 *
 * FanIn.peek 有两道门：gate1 = 空间白名单（descriptor.turnContextSourceIds），
 * gate2 = 来源自述 `scopes`。两处各自硬编码就会漂（task.lifecycle 曾漂成 `[]` 恒 false）。
 * 跨空间来源一律用本函数从同一份 descriptor 声明派生，两道门永远同底。
 */
export function resolveTurnContextSourceScopes(
  sourceId: TurnContextSourceId
): readonly WorkspaceSpaceKind[] {
  return spaceRegistry
    .list()
    .filter((descriptor) => descriptor.turnContextSourceIds.includes(sourceId))
    .map((descriptor) => descriptor.id)
}
