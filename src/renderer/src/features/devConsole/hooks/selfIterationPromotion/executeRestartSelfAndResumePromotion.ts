import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { SelfIterationTargetRuntimeSnapshot } from '@shared/types'
import { sleepMs } from '@utils/async/sleepMs'
import { DEV_CONSOLE_CLOSED_LOOP_TARGET_READY_TIMEOUT_MS } from '@/features/devConsole/devConsoleRunClosedLoopPass'
import type { UseDevConsoleSelfIterationPromotionActionsInput } from '@/features/devConsole/hooks/useDevConsoleSelfIterationPromotionActions.types'
import {
  clearSelfIterationHostRestartRequest,
  createSelfIterationHostRestartRequest,
  saveSelfIterationHostRestartRequest,
} from '@/features/devConsole/selfIteration/selfIterationHostRestart'
import { buildSelfIterationPostPromotionResumePrompt } from '@/features/devConsole/selfIteration/selfIterationPostPromotionResumePrompt'
import { assertSelfIterationPromotionRestartInspectionOk } from '@/features/devConsole/selfIteration/selfIterationPromotionRestartInspection.pure'
import {
  clearPendingSelfIterationRestartResume,
  savePendingSelfIterationRestartResume,
} from '@/features/devConsole/selfIteration/selfIterationRestartResume'
import {
  buildTargetSnapshotLedgerPayload,
  buildTargetSnapshotSummary,
} from '@/features/devConsole/selfIteration/selfIterationRuntimeSnapshot'
import { rendererIpc } from '@/ipc'

function buildPromotionRestartLedgerAppend(
  restartSnapshot: Nullable<SelfIterationTargetRuntimeSnapshot>,
  promotionReason?: string
): {
  kind: 'error' | 'note'
  title: string
  summary: string
  payload: Record<string, unknown>
} {
  return {
    kind: restartSnapshot?.error ? 'error' : 'note',
    title: restartSnapshot?.error
      ? 'Promotion runtime restart failed'
      : 'Promotion runtime restart verified',
    summary: buildTargetSnapshotSummary(restartSnapshot),
    payload: {
      ...buildTargetSnapshotLedgerPayload(restartSnapshot),
      promotionReason: promotionReason || null,
    },
  }
}

export async function executeRestartSelfAndResumePromotion(
  input: UseDevConsoleSelfIterationPromotionActionsInput,
  promotionReason?: string,
  options: {
    modelRequiresHostRestart?: boolean
    modelRestartReason?: LooseOptional<string>
  } = {}
): Promise<boolean> {
  const {
    mergeDevConsole,
    sessionId,
    draftObjective,
    targetCommand,
    lockedWorkspaceRoot,
    activeSelfRun,
    latestVerification,
    latestVerificationFailed,
    ledgerSnapshot,
    targetDiagnostic,
    targetRuntimeSnapshot,
    selfTarget,
    targetInspection,
    workspaceLock,
    selfIteration,
    t,
  } = input

  mergeDevConsole({ isRestartingSelf: true })
  const objective =
    draftObjective.trim() ||
    activeSelfRun?.objective ||
    t('devConsole.closedLoopDefaultObjective')
  const run = activeSelfRun ?? (await selfIteration.ensureRun(objective))

  if (!latestVerification || latestVerificationFailed) {
    throw new AppError(
      'VALIDATION',
      'Cannot promote the self-iteration target without a passing verification result.'
    )
  }

  const diagnosticBeforeRestart = await selfTarget.refresh()
  if (diagnosticBeforeRestart?.target.workspace?.mode !== 'worktree') {
    throw new AppError(
      'VALIDATION',
      'Cannot promote because the runtime target is not running from an isolated branch worktree.'
    )
  }

  await selfTarget.stop(true)
  await sleepMs(800)
  const restartedTarget = await selfTarget.start(targetCommand.trim() || undefined, {
    runId: run.id,
    objective,
    useWorktree: true,
  })
  if (restartedTarget?.workspace?.targetRoot) {
    mergeDevConsole({ iterationWorkspaceRoot: restartedTarget.workspace.targetRoot })
    await workspaceLock.ensureActiveRoot(restartedTarget.workspace.targetRoot)
  }

  const restartSnapshot = await targetInspection.waitForReady({
    includeConsole: true,
    includeDom: true,
    includeScreenshot: true,
    timeoutMs: DEV_CONSOLE_CLOSED_LOOP_TARGET_READY_TIMEOUT_MS,
  })
  const diagnosticAfterRestart = await selfTarget.refresh()

  const ledgerAppend = buildPromotionRestartLedgerAppend(restartSnapshot, promotionReason)
  await selfIteration.appendEvent(ledgerAppend).catch(() => null)

  assertSelfIterationPromotionRestartInspectionOk({
    restartSnapshot,
    diagnosticAfterRestart,
  })

  const promotion = Result.unwrap(
    await rendererIpc.selfIteration.promoteSelfIterationTarget({
      workspaceRoot: lockedWorkspaceRoot ?? run.workspaceRoot,
      chatSessionId: sessionId,
      runId: run.id,
      commitMessage: `Self-iteration ${run.id}: ${objective}`,
    })
  )

  const prompt = buildSelfIterationPostPromotionResumePrompt({
    run,
    workspaceRoot: lockedWorkspaceRoot,
    resumeBrief: ledgerSnapshot?.resumeBrief ?? run.continuationBrief,
    latestVerification,
    targetDiagnostic: diagnosticAfterRestart ?? targetDiagnostic,
    targetRuntimeSnapshot: restartSnapshot ?? targetRuntimeSnapshot,
    promotion,
    promotionReason: promotionReason || null,
  })

  const restartRequest = createSelfIterationHostRestartRequest({
    sessionId,
    runId: run.id,
    promotion,
    modelRequiresRestart: options.modelRequiresHostRestart === true,
    modelRestartReason: options.modelRestartReason,
    promotionReason,
  })

  if (restartRequest) {
    savePendingSelfIterationRestartResume({
      version: 1,
      sessionId,
      runId: run.id,
      workspaceRoot: lockedWorkspaceRoot ?? run.workspaceRoot,
      objective,
      prompt,
      autoDispatch: true,
      createdAt: Date.now(),
    })
    saveSelfIterationHostRestartRequest(restartRequest)
    mergeDevConsole({ hostRestartRequest: restartRequest })

    await rendererIpc.selfIteration.appendSelfIterationEvent({
        runId: run.id,
        kind: 'resume',
        title: 'Control app restart requested',
        summary: restartRequest.reason,
        payload: {
          sessionId,
          autoDispatch: true,
          promotion,
          promotionReason: promotionReason || null,
          restartReason: restartRequest.reason,
          changedFiles: promotion.changedFiles,
        },
      })
      .catch(() => null)
    await rendererIpc.selfIteration.updateSelfIterationRun({
        runId: run.id,
        status: 'paused',
        phase: 'paused',
        currentStep: 'waiting for developer host restart approval',
        continuationBrief: prompt,
      })
      .catch(() => null)
    mergeDevConsole({ isRestartingSelf: false })
    return true
  }

  clearPendingSelfIterationRestartResume()
  clearSelfIterationHostRestartRequest()
  mergeDevConsole({ hostRestartRequest: null })
  await rendererIpc.selfIteration.appendSelfIterationEvent({
      runId: run.id,
      kind: 'note',
      title: 'Target branch promoted without host restart',
      summary: promotionReason ?? objective,
      payload: {
        promotion,
        promotionReason: promotionReason || null,
        changedFiles: promotion.changedFiles,
      },
    })
    .catch(() => null)
  await rendererIpc.selfIteration.updateSelfIterationRun({
      runId: run.id,
      status: 'completed',
      phase: 'review',
      currentStep: 'target branch promoted; host restart not required',
      continuationBrief: prompt,
    })
    .catch(() => null)
  mergeDevConsole({ isRestartingSelf: false })
  return true
}
