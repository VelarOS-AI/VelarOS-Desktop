import { toNullable } from '@velaros-ai/core'

import type { OnboardingOptionalFeature } from './onboardingOptionalFeatures'
import type {
  TourStepDefinition,
  TourTopicChoiceDefinition,
  TourTopicPromptEnhancementDefinition,
} from './tourTypes'

/** 按当前运行时分支解析本次应展示的推荐任务。 */
export function resolveTourTopicChoices(
  step: TourStepDefinition,
  branchSelections: Readonly<Record<string, string>>
): readonly TourTopicChoiceDefinition[] {
  const variant = step.topicChoiceVariants?.find(
    ({ branch }) => branchSelections[branch.group] === branch.value
  )
  return variant?.topicChoices ?? step.topicChoices ?? []
}

/** 根据用户开场勾选的能力，选择该话题最合适的第一个展示方式。 */
export function resolveTourTopicPromptEnhancement(
  choice: TourTopicChoiceDefinition,
  selectedFeatures: Nullable<readonly OnboardingOptionalFeature[]>
): Nullable<TourTopicPromptEnhancementDefinition> {
  if (!selectedFeatures || !choice.promptEnhancements) return null

  const selectedFeatureSet = new Set(selectedFeatures)
  return toNullable(
    choice.promptEnhancements.find((enhancement) => selectedFeatureSet.has(enhancement.feature))
  )
}
