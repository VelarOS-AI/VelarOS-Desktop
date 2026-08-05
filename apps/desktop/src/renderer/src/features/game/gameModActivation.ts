import { GameModId } from '@velaros-ai/game/contracts'

import type { SystemModOverview } from '@velaros/ipc'

import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { isAgentModActiveInOverview } from '@/features/shell/contributions/useShellContributions'

/** 判断空间是否承载 game 工具，不把 renderer 绑到枚举字面量。 */
export function isGameWorkspaceSpace(space: WorkspaceSpaceKind): boolean {
  return spaceRegistry.get(space).toolScope === 'game'
}

/**
 * game mod 的激活投影 —— 只是通用投影的一次具名调用。
 *
 * 「game 空间此刻能不能新建/能不能起舞台」不该问这里：那条判定的声明源是 descriptor 的
 * `runtimeGate`，装配口在 `useSpaceRuntimeGates`。本函数留给还需要直接问「game mod 开没开」
 * 的舞台/工具卡通道。
 */
export function isGameModActive(overview: LooseOptional<SystemModOverview>): boolean {
  return isAgentModActiveInOverview(overview, GameModId)
}
