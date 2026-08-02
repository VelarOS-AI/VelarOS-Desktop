import { AppError } from '@velaros-ai/core/error'
import { GameModId } from '@velaros-ai/game/contracts'

import type { SystemModOverview } from '@velaros/ipc'

import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

const gameSpaceDescriptor = spaceRegistry
  .list()
  .find((descriptor) => descriptor.toolScope === 'game')

if (!gameSpaceDescriptor) {
  throw new AppError('INVARIANT', 'Desktop 能力作用域注册表缺少 game 工具空间')
}

/** game 工具空间的唯一声明式身份。 */
export const GameWorkspaceSpace: WorkspaceSpaceKind = gameSpaceDescriptor.id

/** 判断空间是否承载 game 工具，不把 renderer 绑到枚举字面量。 */
export function isGameWorkspaceSpace(space: WorkspaceSpaceKind): boolean {
  return spaceRegistry.get(space).toolScope === 'game'
}

/** main 进程激活真值在 renderer 的唯一投影。 */
export function isGameModActive(overview: SystemModOverview | null | undefined): boolean {
  return (
    overview?.packs.some(
      (pack) =>
        pack.id === GameModId &&
        pack.enabled &&
        (pack.status === 'active' || pack.status === 'partial')
    ) ?? false
  )
}
