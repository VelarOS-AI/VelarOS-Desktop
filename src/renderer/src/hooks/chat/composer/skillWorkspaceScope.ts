import type { SkillSummary } from '@velaros-ai/agent/protocol'
import type { ChatInputSkillOption } from '@velaros-ai/ui/conversation/composer'

import type { WorkspaceSpaceKind } from '../../../../../shared/capabilities/DesktopCapabilityScopes'

interface UserSelectableSkillOptions {
  availableSkillOptions: ChatInputSkillOption[]
  /** `null` = 技能目录还没到，本空间哪些技能可选尚未知（不是「一个都不可选」）。 */
  enabledSkillIds: Nullable<string[]>
}

function isSkillAllowedInWorkspace(
  skill: SkillSummary,
  workspaceSpace: WorkspaceSpaceKind
): boolean {
  return skill.capabilityScopes.includes(workspaceSpace)
}

function isUserSelectableSkill(skill: SkillSummary, workspaceSpace: WorkspaceSpaceKind): boolean {
  return skill.systemKind !== 'system-bound' && isSkillAllowedInWorkspace(skill, workspaceSpace)
}

function buildUserSelectableSkillOptions(
  skills: Nullable<readonly SkillSummary[]>,
  workspaceSpace: WorkspaceSpaceKind
): UserSelectableSkillOptions {
  if (!skills) return { availableSkillOptions: [], enabledSkillIds: null }

  const userSelectableSkills = skills.filter((skill) =>
    isUserSelectableSkill(skill, workspaceSpace)
  )
  return {
    enabledSkillIds: userSelectableSkills.map((skill) => skill.id),
    availableSkillOptions: userSelectableSkills.map((skill) => ({
      id: skill.id,
      label: skill.name,
      description: skill.description,
      builtIn: skill.sourceKind === 'builtin',
    })),
  }
}

/**
 * 输入区已选技能按本空间可选集收敛：停用、卸载或不属于本空间的技能摘掉。
 *
 * 可选集未知（`null`）时原样保留。聊天页每次挂载都要等主进程把技能目录送来，这段空窗里把
 * 「未知」当成「一个都不可选」，会在首帧清掉个人页「让 Agent 反馈问题」预置的技能和用户离开
 * 聊天页前手选的技能，目录到了也回不来。
 */
function retainSelectableSkillIds(
  selectedSkillIds: readonly string[],
  enabledSkillIds: Nullable<readonly string[]>
): string[] {
  if (!enabledSkillIds) return [...selectedSkillIds]

  const enabledIds = new Set(enabledSkillIds)
  return selectedSkillIds.filter((id) => enabledIds.has(id))
}

export { buildUserSelectableSkillOptions, retainSelectableSkillIds }
