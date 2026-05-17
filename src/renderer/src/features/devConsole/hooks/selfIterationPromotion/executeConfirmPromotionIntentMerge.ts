import { Result } from '@shared/result'
import type { UseDevConsoleSelfIterationPromotionActionsInput } from '@/features/devConsole/hooks/useDevConsoleSelfIterationPromotionActions.types'
import {
  buildPromotionIntentMergeActionKey,
  promotionIntentMergePrerequisitesMet,
  shouldSkipPromotionIntentMergeAfterHandled,
} from '@/features/devConsole/selfIteration/selfIterationPromotionIntentMerge.pure'
import { rendererIpc } from '@/ipc'

export async function executeConfirmPromotionIntentMerge(
  input: UseDevConsoleSelfIterationPromotionActionsInput,
  restartSelfAndResume: (
    promotionReason?: string,
    options?: {
      modelRequiresHostRestart?: boolean
      modelRestartReason?: LooseOptional<string>
    }
  ) => Promise<boolean>
): Promise<void> {
    const objectAssemblySource20 = input
  const { mergeDevConsole, sessionId, lockedWorkspaceRoot, activeSelfRun, latestPromotionIntent, latestVerification, latestVerificationFailed, promotionIntentMergeBaseEligible, targetWorkspaceMode, selfIteration } = objectAssemblySource20
  const { promotionMergeHandledForKey, finishSupervisorLoop, supervisorLoopIsActive, currentSupervisorLoopPlan, messageLatest, tLatest } = objectAssemblySource20

  if (
    !promotionIntentMergePrerequisitesMet({
      activeSelfRun,
      latestPromotionIntent,
      latestVerification,
      latestVerificationFailed,
      promotionIntentMergeBaseEligible,
      targetWorkspaceMode,
      lockedWorkspaceRoot,
    })
  ) {
    return
  }

  const actionKey = buildPromotionIntentMergeActionKey(
    activeSelfRun!.id,
    latestPromotionIntent!.messageId
  )
  if (shouldSkipPromotionIntentMergeAfterHandled(promotionMergeHandledForKey, actionKey)) {
    return
  }

  const stillPending = Result.unwrap(
    await rendererIpc.selfIteration.getSelfIterationTargetWorktreeHasPendingChanges({
      workspaceRoot: lockedWorkspaceRoot!,
      chatSessionId: sessionId,
    })
  )
  if (!stillPending) {
    messageLatest.current.open({
      title: tLatest.current('devConsole.promotionIntentMergeNoChangesTitle'),
      description: tLatest.current('devConsole.promotionIntentMergeNoChangesDescription'),
      tone: 'info',
      showClose: true,
    })
    return
  }

  await selfIteration
    .appendEvent({
      kind: 'note',
      title: 'Promotion intent accepted',
      summary: latestPromotionIntent!.intent.reason,
      payload: {
        messageId: latestPromotionIntent!.messageId,
        verificationTraceId: latestVerification!.traceId,
      },
    })
    .catch(() => null)

  if (
    supervisorLoopIsActive &&
    currentSupervisorLoopPlan &&
    currentSupervisorLoopPlan.runId === activeSelfRun!.id
  ) {
    await finishSupervisorLoop(
      currentSupervisorLoopPlan,
      'completed',
      latestPromotionIntent!.intent.reason
    )
  }

  const promoted = await restartSelfAndResume(latestPromotionIntent!.intent.reason, {
    modelRequiresHostRestart: latestPromotionIntent!.intent.requiresHostRestart,
    modelRestartReason: latestPromotionIntent!.intent.restartReason,
  })
  if (promoted) {
    mergeDevConsole({ promotionMergeHandledForKey: actionKey })
  }
}
