import { useCallback } from 'react'

interface SkillLike {
  id: string
}

interface UseComposerSkillSelectionArgs {
  availableSkills: readonly SkillLike[]
  selectedSkillIds: readonly string[]
  onSelectedSkillIdsChange?: (skillIds: string[]) => void
}

interface UseComposerSkillSelectionResult {
  updateSelectedSkill: (skillId: string, enabled: boolean) => void
}

export function useComposerSkillSelection({
  availableSkills,
  selectedSkillIds,
  onSelectedSkillIdsChange,
}: UseComposerSkillSelectionArgs): UseComposerSkillSelectionResult {
  const updateSelectedSkill = useCallback(
    (skillId: string, enabled: boolean): void => {
      if (!onSelectedSkillIdsChange) {
        return
      }

      const nextSkillIds = new Set(selectedSkillIds)

      if (enabled) {
        nextSkillIds.add(skillId)
      } else {
        nextSkillIds.delete(skillId)
      }

      onSelectedSkillIdsChange(
        availableSkills.map((skill) => skill.id).filter((candidate) => nextSkillIds.has(candidate)),
      )
    },
    [availableSkills, onSelectedSkillIdsChange, selectedSkillIds],
  )

  return { updateSelectedSkill }
}
