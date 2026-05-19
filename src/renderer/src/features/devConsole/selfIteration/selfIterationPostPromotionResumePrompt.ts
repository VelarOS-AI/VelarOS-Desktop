import type { SelfIterationPromotionResult } from '@shared/types'
import {
  buildSelfIterationRestartResumePrompt,
  type BuildSelfIterationRestartResumePromptInput,
} from '@/features/devConsole/selfIteration/selfIterationRestartResume'

export interface BuildSelfIterationPostPromotionResumePromptInput
  extends BuildSelfIterationRestartResumePromptInput {
  promotion: SelfIterationPromotionResult
  promotionReason: Nullable<string>
}

export function buildSelfIterationPromotionSummaryBlock(input: {
  promotion: SelfIterationPromotionResult
  promotionReason: Nullable<string>
}): string {
  const { promotion, promotionReason } = input
  return [
    '',
    '[Target Branch Promotion]',
    `Reason: ${promotionReason ?? 'Model requested promotion.'}`,
    `Branch: ${promotion.branchName}`,
    `Commit: ${promotion.commitSha ?? '-'}`,
    `Merged into: ${promotion.sourceBranch ?? 'current branch'}`,
    !promotion.changedFiles.isEmpty
      ? `Changed files:\n${promotion.changedFiles.map((file) => `- ${file}`).join('\n')}`
      : 'Changed files: none',
    promotion.mergeOutput ? `Merge output:\n${promotion.mergeOutput}` : null,
  ]
    .filter((line): line is string => isPresent(line))
    .join('\n')
}

export function buildSelfIterationPostPromotionResumePrompt(
  input: BuildSelfIterationPostPromotionResumePromptInput
): string {
  const { promotion, promotionReason, ...base } = input
  const body = buildSelfIterationRestartResumePrompt(base)
  const block = buildSelfIterationPromotionSummaryBlock({ promotion, promotionReason })
  return [body, block].filter((value) => !!value).join('\n')
}
