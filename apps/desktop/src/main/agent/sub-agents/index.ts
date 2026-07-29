import { customAgentFileStore } from '../custom-agents/CustomAgentFileStore'
import {
  AllDesktopToolCategoryIds,
  DesktopSubAgentTypeProvider,
  ReadonlyWorkspaceBoundary,
  WorkspaceMutateLeaseScope,
} from '../DesktopAgentRuntimePolicy'

import { CompositeSubAgentTypeProvider } from './CompositeSubAgentTypeProvider'
import { ModSubAgentTypeProvider } from './ModSubAgentTypeProvider'

/** 内置子 agent 类型表（宿主产品语义：路由 / 阶段 / 安全边界文案的家）。 */
const builtinSubAgentTypeProvider = new DesktopSubAgentTypeProvider()

/**
 * mod 子 agent 类型供应方单例（`subAgentTypes` 轴的落点）。
 *
 * 与 `modSkillProvider` 一样是**宿主装配层单例**：mod 投影（主进程 kernel 层）往里灌贡献，
 * 派发器（执行 runtime）与自定义 agent IPC（设置页）从里读——三方共用同一份。
 */
export const modSubAgentTypeProvider = new ModSubAgentTypeProvider({
  builtinTypes: builtinSubAgentTypeProvider,
  toolCategoryIds: AllDesktopToolCategoryIds,
  readonlyBoundary: ReadonlyWorkspaceBoundary,
  workspaceMutateLeaseScope: WorkspaceMutateLeaseScope,
  listLocalCustomAgentIds: () =>
    customAgentFileStore.listDescriptors().map((descriptor) => descriptor.id),
})

/**
 * 派发器看到的那张类型表：内置在前、mod 在后，本地文件自定义 agent 由派发器兜底回落。
 *
 * 三来源的裁决顺序因此是 **内置 > 本地文件 > mod**：前两者是宿主与用户的东西，mod 只在没人占坑时生效。
 */
export const desktopSubAgentTypeProvider = new CompositeSubAgentTypeProvider(
  builtinSubAgentTypeProvider,
  modSubAgentTypeProvider
)
