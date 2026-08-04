import type { SkillSummary } from '@velaros-ai/agent/protocol'

/**
 * Desktop 技能摘要：核心摘要 + **来源标注**。
 *
 * 技能库只有一个，来源有两个：`storage/skills/*.md` 的本地文件技能（`sourceKind='global'`）
 * 与激活 mod 贡献的技能（`sourceKind='plugin'`）。`sourceModId` 只在后者出现——
 * 设置页据此渲染「来自 mod「x」」，用户因此看得出某条技能停用哪个 mod 会带走它。
 */
export interface DesktopSkillSummary extends SkillSummary {
  /** 贡献该技能的 mod id；本地文件技能不带此字段。 */
  sourceModId?: string
}
