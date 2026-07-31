import { AppError } from '@velaros-ai/core/error'

import type { SystemModOverview } from '@velaros/ipc'

import {
  GameSpaceAgentModId,
  spaceRegistry,
} from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

/**
 * 转出口，不是第二份声明：Desktop 侧的 mod id 单源在空间注册表（那里同时被 main 的运行期
 * 空间门读，并在 `bootstrap/Composition.ts` 与 game 包自报的 id 做编译期对表）。
 */
export const GameModId = GameSpaceAgentModId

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
