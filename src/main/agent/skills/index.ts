import { SkillFileStore } from '@velaros-ai/agent'
import type { AgentRoleId } from '@velaros-ai/agent/protocol'

import { storagePathService } from '../../storage/core/PathService'

import { BundledSkillProvider } from './BundledSkillProvider'
import { ModSkillProvider } from './ModSkillProvider'

/**
 * 桌面宿主绑定的技能文件仓库单例：技能目录指向 storage/skills。
 *
 * 文件式技能系统本体（providers / repository / catalog / market client）已迁入
 * `@velaros-ai/agent`（Ring 1 扩展宿主）；此处只保留「宿主注入技能目录路径」这一层胶水，
 * 与同目录的 `Ipc.ts`（IPC 传输）、`LegacySkillMigration.ts`（读旧配置）同属 Desktop 装配层。
 */
export const skillFileStore = new SkillFileStore({
  skillsDir: () => storagePathService.getSkillsDir(),
})

/**
 * 技能对哪些角色可见——**两个来源共用同一份**：本地文件技能与 mod 技能平权，
 * 分不出「谁是二等公民」。改这里等于同时改两条来源的可见面。
 */
export const DesktopSkillRoleIds: readonly AgentRoleId[] = [
  'primary-agent',
  'chat',
  'operator',
  'architect',
  'browser',
  'coder',
]

/**
 * mod 技能供应方单例（`skills` 轴的落点）。
 *
 * 与 {@link skillFileStore} 一样是**宿主装配层单例**：mod 投影（主进程 kernel 层）往里灌贡献，
 * 技能库（执行 runtime）与技能 IPC（设置页）从里读——三方共用同一份，免去把技能集合在装配链上传来传去。
 */
export const modSkillProvider = new ModSkillProvider({
  roleIds: DesktopSkillRoleIds,
  listLocalSkillIds: () => skillFileStore.list().map((record) => record.id),
})

/**
 * 随包内置技能供应方单例（`resources/skills/` 的落点）。
 *
 * 启停位刻意接的是 {@link skillFileStore}——随包目录在打包形态下只读（在 asar 内），停用状态
 * 只能落用户技能目录的状态文件；那个文件按 id 记录、不要求同名文件存在，因此技能页现有的
 * 那一个开关口原样覆盖第三条来源，不需要再开一条通道。理由全文见 BundledSkillProvider 的类注释。
 */
export const bundledSkillProvider = new BundledSkillProvider({
  roleIds: DesktopSkillRoleIds,
  isSkillEnabled: (id) => skillFileStore.isSkillEnabled(id),
  enabledStateVersion: () => skillFileStore.version(),
})
