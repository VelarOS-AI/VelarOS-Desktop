import { customAgentFileStore } from '../../agent/custom-agents/CustomAgentFileStore'
import { modSkillProvider, skillFileStore } from '../../agent/skills'
import { migrateLegacyConfigSkills } from '../../agent/skills/LegacySkillMigration'
import { modSubAgentTypeProvider } from '../../agent/sub-agents'
import { ModMarketClient, type ModMarketInstallerPort } from '../../kernel/ModMarketClient'
import { storagePathService } from '../../storage/core/PathService'

/**
 * 技能库两来源 + 自定义子智能体两来源。
 *
 * 技能只有一个库、两个来源：`storage/skills/*.md`（用户手写 / 本地导入）与激活 mod 的 `skills`
 * 轴贡献；自定义子智能体同构——`storage/agents/*.md` 与激活 mod 的 `subAgentTypes` 轴贡献。
 * 市场装来的产物走**后者**（mod pack 形态，见 {@link assembleModMarkets}）。
 */
export function assembleSkillCatalog() {
  // 旧配置式 skill → 技能文件（marker 保证只跑一次）。
  migrateLegacyConfigSkills(skillFileStore)
  return {
    skillFileStore,
    modSkillProvider,
    customAgentFileStore,
    modSubAgentTypeProvider,
  }
}

/**
 * 两个市场，一个机制（蓝图 §8.4 收敛表）。
 *
 * 技能市场与自定义 agent 市场从此共用 {@link ModMarketClient}：清单与下载按领域配置，落盘统一
 * 交唯一安装器（版本化寻址 + 一档回滚 + 两段式卸载 + 声明 signed 时过签名门）。构造要等
 * `modService` 就位，因此与仓库装配分成两支——市场是安装器的**消费者**，不是它的兄弟。
 */
export function assembleModMarkets(installer: ModMarketInstallerPort) {
  const stagingRoot = (): string => storagePathService.getModStagingDir()
  return {
    skillMarketClient: new ModMarketClient({ area: 'skill', installer, stagingRoot }),
    customAgentMarketClient: new ModMarketClient({ area: 'agent', installer, stagingRoot }),
  }
}
