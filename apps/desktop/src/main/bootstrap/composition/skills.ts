import { SkillMarketClient } from '@velaros-ai/agent-runtime'

import { customAgentFileStore } from '../../agent/custom-agents/CustomAgentFileStore'
import { CustomAgentMarketClient } from '../../agent/custom-agents/CustomAgentMarketClient'
import { skillFileStore } from '../../agent/skills'
import { migrateLegacyConfigSkills } from '../../agent/skills/LegacySkillMigration'

/** 文件式技能 / 自定义子智能体仓库与市场客户端。 */
export function assembleSkillCatalog() {
  // 旧配置式 skill → 技能文件（marker 保证只跑一次）。
  migrateLegacyConfigSkills(skillFileStore)
  const skillMarketClient = new SkillMarketClient({ store: skillFileStore })
  const customAgentMarketClient = new CustomAgentMarketClient({ store: customAgentFileStore })
  return { skillFileStore, customAgentFileStore, skillMarketClient, customAgentMarketClient }
}
