import type { SkillRecord, SkillSelection } from '@velaros-ai/velaros/skills/contracts'

/** 用户显式选择新代次时替换同名旧选择；列表刷新本身不会扩大已有授权。 */
export function resolveSkillSelection(
  installed: readonly SkillRecord[],
  previous: readonly SkillSelection[],
  ids: readonly string[]
): SkillSelection[] {
  const chosen = installed
    .filter((skill) => ids.includes(skill.generation))
    .map((skill) => ({
      name: skill.manifest.name,
      generation: skill.generation,
      grants: [
        ...skill.manifest.contribution.capabilities.map((item) => item.module),
        ...(skill.manifest.contribution.hostCapabilities ?? []),
      ],
    }))
  return [
    ...chosen,
    ...previous.filter(
      (skill) => ids.includes(skill.generation) && !chosen.some((item) => item.name === skill.name)
    ),
  ]
}
