import { SkillMarketClient } from '@velaros-ai/agent'

import { customAgentFileStore } from '../../agent/custom-agents/CustomAgentFileStore'
import { CustomAgentMarketClient } from '../../agent/custom-agents/CustomAgentMarketClient'
import { modSkillProvider, skillFileStore } from '../../agent/skills'
import { migrateLegacyConfigSkills } from '../../agent/skills/LegacySkillMigration'
import { modSubAgentTypeProvider } from '../../agent/sub-agents'

/**
 * 技能库两来源 + 自定义子智能体两来源与市场客户端。
 *
 * 技能只有一个库、两个来源：`storage/skills/*.md`（用户手写 / 市场装的本地文件）与
 * 激活 mod 的 `skills` 轴贡献；自定义子智能体同构——`storage/agents/*.md` 与激活 mod 的
 * `subAgentTypes` 轴贡献。四件在此一并出场，装配下游（执行 runtime / IPC）拿到的是同一份。
 */
export function assembleSkillCatalog() {
  // 旧配置式 skill → 技能文件（marker 保证只跑一次）。
  migrateLegacyConfigSkills(skillFileStore)
  const skillMarketClient = new SkillMarketClient({ store: skillFileStore })
  const customAgentMarketClient = new CustomAgentMarketClient({ store: customAgentFileStore })
  return {
    skillFileStore,
    modSkillProvider,
    customAgentFileStore,
    modSubAgentTypeProvider,
    skillMarketClient,
    customAgentMarketClient,
  }
}
