import { SkillFileStore } from '@velaros-ai/agent-runtime'

import { storagePathService } from '../../storage/core/PathService'

/**
 * 桌面宿主绑定的技能文件仓库单例：技能目录指向 storage/skills。
 *
 * 文件式技能系统本体（providers / repository / catalog / market client）已迁入
 * `@velaros-ai/agent-runtime`（Ring 1 扩展宿主）；此处只保留「宿主注入技能目录路径」这一层胶水，
 * 与同目录的 `Ipc.ts`（IPC 传输）、`LegacySkillMigration.ts`（读旧配置）同属 Desktop 装配层。
 */
export const skillFileStore = new SkillFileStore({
  skillsDir: () => storagePathService.getSkillsDir(),
})
