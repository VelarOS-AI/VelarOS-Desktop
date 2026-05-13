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
  activeSelfRun: SelfIterationRunRecord | null
  latestPromotionIntent: LatestAssistantPromotionIntent | null
  latestVerification: SelfIterationVerificationEvidence | null
  latestVerificationFailed: boolean
  promotionIntentMergeBaseEligible: boolean
  targetWorkspaceMode: string | undefined
  lockedWorkspaceRoot: string | null
}): boolean {
  return Boolean(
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
  promotionMergeHandledForKey: string | null,
  actionKey: string
): boolean {
  return promotionMergeHandledForKey === actionKey
}
