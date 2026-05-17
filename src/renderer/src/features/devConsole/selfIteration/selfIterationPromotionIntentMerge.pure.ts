import type { SelfIterationRunRecord } from '@shared/types'
import type { LatestAssistantPromotionIntent } from '@/features/devConsole/models/devConsolePagePromotionMessages'
import type { SelfIterationVerificationEvidence } from '@/features/devConsole/selfIteration/selfIterationVerification'

export function buildPromotionIntentMergeActionKey(
  runId: string,
  messageId: string
): string {
  return `${runId}:${messageId}`
}

export function promotionIntentMergePrerequisitesMet(input: {
  activeSelfRun: Nullable<SelfIterationRunRecord>
  latestPromotionIntent: Nullable<LatestAssistantPromotionIntent>
  latestVerification: Nullable<SelfIterationVerificationEvidence>
  latestVerificationFailed: boolean
  promotionIntentMergeBaseEligible: boolean
  targetWorkspaceMode?: string
  lockedWorkspaceRoot: Nullable<string>
}): boolean {
  return !!(
    input.activeSelfRun &&
      input.latestPromotionIntent &&
      input.latestVerification &&
      !input.latestVerificationFailed &&
      input.promotionIntentMergeBaseEligible &&
      input.targetWorkspaceMode === 'worktree' &&
      input.lockedWorkspaceRoot
  )
}

export function shouldSkipPromotionIntentMergeAfterHandled(
  promotionMergeHandledForKey: Nullable<string>,
  actionKey: string
): boolean {
  return promotionMergeHandledForKey === actionKey
}
