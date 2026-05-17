import type { RefObject } from 'react'

import { AppError } from '@shared/error'
import { type AppLocale } from '@shared/types'
import {
  type SelfIterationRunRecord,
  type SelfIterationTargetChatResult,
  type SelfIterationTargetDiagnostic,
  type SelfIterationTargetProcessState,
  type SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'
import { type SetState } from '@hooks/ahooks'
import { sleepMs } from '@utils/async/sleepMs'
import { type GlobalMessageApiRef } from '@/contexts/globalMessageRef.types'
import { buildDevConsoleClosedLoopPrompt } from '@/features/devConsole/buildDevConsoleClosedLoopPrompt'
import {
  type ClosedLoopStageSnapshot,
  formatClosedLoopStageForPrompt,
  formatTargetChatResultForPrompt,
  type RunClosedLoopPassOptions,
} from '@/features/devConsole/devConsoleClosedLoopStage.utils'
import { recordDevConsoleClosedLoopStage } from '@/features/devConsole/devConsoleClosedLoopStageEvents'
import { type createDispatchSelfIterationPrompt } from '@/features/devConsole/devConsoleSelfIterationDispatch'
import { type DevConsoleLocalStateSnapshot } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import {
  buildTargetSnapshotLedgerPayload,
  buildTargetSnapshotSummary,
  formatTargetRuntimeSnapshotForPrompt,
} from '@/features/devConsole/selfIteration/selfIterationRuntimeSnapshot'
import { buildSelfIterationSupervisorContinuationPrompt } from '@/features/devConsole/selfIteration/selfIterationSupervisorLoop'
import { type SelfIterationVerificationEvidence } from '@/features/devConsole/selfIteration/selfIterationVerification'
import type { MessageKey } from '@/i18n'
import { rendererIpc } from '@/ipc'

export const DEV_CONSOLE_CLOSED_LOOP_TARGET_READY_TIMEOUT_MS = 22_000

type DispatchSelfIterationPrompt = ReturnType<typeof createDispatchSelfIterationPrompt>

interface SelfIterationLedgerSlice {
  ensureRun: (objective: string) => Promise<SelfIterationRunRecord>
  refresh: () => Promise<void>
  snapshot: Nullable<{ resumeBrief: LooseOptional<string> }>
}

interface SelfTargetSlice {
  refresh: () => Promise<Nullable<SelfIterationTargetDiagnostic>>
  stop: (force: boolean) => Promise<Nullable<SelfIterationTargetProcessState>>
  start: (
    command?: string,
    opts?: { runId?: string; objective?: string; useWorktree?: boolean }
  ) => Promise<Nullable<SelfIterationTargetProcessState>>
  target: Nullable<SelfIterationTargetProcessState>
}

interface TargetInspectionSlice {
  waitForReady: (opts: {
    includeConsole: boolean
    includeDom: boolean
    includeScreenshot: boolean
    timeoutMs: number
  }) => Promise<Nullable<SelfIterationTargetRuntimeSnapshot>>
}

interface WorkspaceLockSlice {
  ensureActiveRoot: (root: string) => Promise<void>
}

interface AutoRepairSlice {
  arm: (run: SelfIterationRunRecord, objective: string) => Promise<void>
}

export interface CreateDevConsoleRunClosedLoopPassInput {
  sessionId: string
  locale: AppLocale
  mergeDevConsole: SetState<DevConsoleLocalStateSnapshot>
  draftFiles: File[]
  draftObjective: string
  targetCommand: string
  lockedWorkspaceRoot: Nullable<string>
  latestClosedLoopStage: Nullable<ClosedLoopStageSnapshot>
  latestVerification: Nullable<SelfIterationVerificationEvidence>
  latestVerificationFailed: boolean
  selfIteration: SelfIterationLedgerSlice
  selfTarget: SelfTargetSlice
  targetInspection: TargetInspectionSlice
  targetRuntimeSnapshot: Nullable<SelfIterationTargetRuntimeSnapshot>
  workspaceLock: WorkspaceLockSlice
  dispatchSelfIterationPrompt: DispatchSelfIterationPrompt
  autoRepair: AutoRepairSlice
  messageLatest: GlobalMessageApiRef
  tLatest: RefObject<(key: MessageKey, params?: Record<string, string | number>) => string>
}

export function createDevConsoleRunClosedLoopPass(
  input: CreateDevConsoleRunClosedLoopPassInput
): (options?: RunClosedLoopPassOptions) => Promise<boolean> {
  const buildClosedLoopModelPrompt = (
    objective: string,
    run: SelfIterationRunRecord,
    diagnostic: Nullable<SelfIterationTargetDiagnostic>,
    runtimeSnapshot: Nullable<SelfIterationTargetRuntimeSnapshot>,
    supervisorLoop?: RunClosedLoopPassOptions['supervisorLoop'],
    resumeBrief: Nullable<string> = run.continuationBrief,
    targetChatResult: Nullable<SelfIterationTargetChatResult> = null
  ): string =>
    buildDevConsoleClosedLoopPrompt({
      objective,
      run,
      diagnostic,
      runtimeSnapshot,
      supervisorLoop,
      resumeBrief,
      targetChatResult,
      lockedWorkspaceRoot: input.lockedWorkspaceRoot,
      latestClosedLoopStage: input.latestClosedLoopStage,
      locale: input.locale,
    })

  return async function runClosedLoopPass(
    options: RunClosedLoopPassOptions = {}
  ): Promise<boolean> {
    const files = options.files ?? input.draftFiles
    const objective = options.objective?.trim() || input.draftObjective.trim()

    if (!objective) {
      input.messageLatest.current?.open({
        title: input.tLatest.current('devConsole.objectiveRequiredTitle'),
        description: input.tLatest.current('devConsole.objectiveRequiredDescription'),
        tone: 'warning',
        showClose: true,
      })
      return false
    }

    try {
      input.mergeDevConsole({
        isPreparingClosedLoop: true,
        closedLoopPreparationKey: 'devConsole.closedLoopPreparingLedger',
      })
      const run = options.run ?? (await input.selfIteration.ensureRun(objective))
      const durableStageBrief = formatClosedLoopStageForPrompt(input.latestClosedLoopStage)
      const dispatchResumeBrief =
        [durableStageBrief, run.continuationBrief || input.selfIteration.snapshot?.resumeBrief]
          .filter((value) => !!value)
          .join('\n\n') || null
      await recordDevConsoleClosedLoopStage(input.sessionId, run, 'prepare-ledger', {
        objective,
        supervisorLoop: options.supervisorLoop || null,
      })
      await rendererIpc.selfIteration.appendSelfIterationEvent({
          runId: run.id,
          kind: 'note',
          title: options.supervisorLoop ? '监督闭环轮次开始准备' : '闭环准备开始',
          summary: objective,
          payload: {
            timeoutMs: DEV_CONSOLE_CLOSED_LOOP_TARGET_READY_TIMEOUT_MS,
            supervisorLoop: options.supervisorLoop || null,
          },
        })
        .catch(() => null)

      input.mergeDevConsole({ closedLoopPreparationKey: 'devConsole.closedLoopPreparingTarget' })
      await recordDevConsoleClosedLoopStage(input.sessionId, run, 'prepare-target', {
        targetStatus: input.selfTarget.target?.status || null,
      })
      let diagnostic = await input.selfTarget.refresh()
      const targetStatus = diagnostic?.target.status ?? input.selfTarget.target?.status
      const targetIsActive =
        targetStatus === 'starting' || targetStatus === 'running' || targetStatus === 'stopping'
      const targetBranchName = diagnostic?.target.workspace?.branchName ?? ''
      const runBranchToken = run.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10)
      const targetBelongsToDifferentRun =
        diagnostic?.target.workspace?.mode === 'worktree' &&
        !!targetBranchName &&
        !targetBranchName.includes(runBranchToken)
      const targetWatchdogNeedsRestart =
        diagnostic?.watchdog.status === 'stale' && diagnostic.watchdog.canRestart
      const targetShouldRestart = targetBelongsToDifferentRun || targetWatchdogNeedsRestart

      if (!targetIsActive) {
        await rendererIpc.selfIteration.appendSelfIterationEvent({
            runId: run.id,
            kind: 'note',
            title: '分身启动已延后',
            summary: '只有主模型判断需要隔离验证时才会启动分身。',
            payload: {
              targetStatus,
              watchdog: diagnostic?.watchdog || null,
            },
          })
          .catch(() => null)
        await rendererIpc.selfIteration.updateSelfIterationRun({
            runId: run.id,
            status: 'running',
            phase: 'plan',
            currentStep: '等待主模型按需调度分身',
            continuationBrief:
              [
                dispatchResumeBrief,
                diagnostic ? `分身运行诊断：\n${diagnostic.resumePrompt}` : null,
              ]
                .filter((value) => !!value)
                .join('\n\n') ||
              dispatchResumeBrief ||
              undefined,
          })
          .catch(() => null)

        input.mergeDevConsole({ closedLoopPreparationKey: 'devConsole.closedLoopDispatching' })
        await recordDevConsoleClosedLoopStage(input.sessionId, run, 'dispatch-model', {
          targetDeferred: true,
          targetStatus,
        })
        const dispatched = await input.dispatchSelfIterationPrompt({
          objective,
          eventTitle: options.supervisorLoop ? '监督闭环轮次已发送' : '闭环任务已发送',
          displayText: objective,
          files,
          clearComposer: options.clearComposer,
          buildPrompt: (r) =>
            options.supervisorLoop
              ? buildSelfIterationSupervisorContinuationPrompt({
                  run: r,
                  objective,
                  workspaceRoot: input.lockedWorkspaceRoot,
                  nextRound: options.supervisorLoop.round,
                  maxRounds: options.supervisorLoop.maxRounds,
                  resumeBrief: [durableStageBrief, dispatchResumeBrief]
                    .filter((value) => !!value)
                    .join('\n\n'),
                  latestVerification: input.latestVerification,
                  latestVerificationFailed: input.latestVerificationFailed,
                  targetDiagnostic: diagnostic,
                  targetRuntimeSnapshot: null,
                })
              : buildClosedLoopModelPrompt(
                  objective,
                  r,
                  diagnostic,
                  null,
                  undefined,
                  dispatchResumeBrief,
                  null
                ),
          run,
        })
        if (!dispatched) {
          input.mergeDevConsole({ closedLoopPreparationKey: null })
          return false
        }
        await rendererIpc.selfIteration.appendSelfIterationEvent({
            runId: run.id,
            kind: 'note',
            title: options.supervisorLoop ? '监督闭环轮次已请求' : '闭环任务已请求',
            summary: objective,
            payload: {
              targetDeferred: true,
              supervisorLoop: options.supervisorLoop || null,
            },
          })
          .catch(() => null)
        if (options.armAutoRepair ?? true) {
          await input.autoRepair.arm(run, objective)
        }
        await recordDevConsoleClosedLoopStage(input.sessionId, run, 'dispatch-complete', {
          targetDeferred: true,
        })
        input.mergeDevConsole({ closedLoopPreparationKey: null })
        return true
      }

      let preparedTarget = input.selfTarget.target
      if (targetIsActive && targetShouldRestart) {
        await rendererIpc.selfIteration.appendSelfIterationEvent({
            runId: run.id,
            kind: 'note',
            title: '分身看门狗触发重启',
            summary: targetBelongsToDifferentRun
              ? '当前分身 worktree 属于另一轮运行。'
              : (diagnostic?.watchdog.headline ?? '分身看门狗请求重启。'),
            payload: {
              targetBelongsToDifferentRun,
              watchdog: diagnostic?.watchdog || null,
              targetStatus,
              targetBranchName,
            },
          })
          .catch(() => null)
        await input.selfTarget.stop(true)
        await sleepMs(800)
        diagnostic = await input.selfTarget.refresh()
      }

      if (!targetIsActive || targetShouldRestart) {
        preparedTarget = await input.selfTarget.start(input.targetCommand.trim() || undefined, {
          runId: run.id,
          objective,
          useWorktree: true,
        })
        diagnostic = await input.selfTarget.refresh()
      }

      const preparedWorkspaceRoot =
        preparedTarget?.workspace?.targetRoot || diagnostic?.target.workspace?.targetRoot || null
      if (preparedWorkspaceRoot) {
        input.mergeDevConsole({ iterationWorkspaceRoot: preparedWorkspaceRoot })
        await input.workspaceLock.ensureActiveRoot(preparedWorkspaceRoot)
      }

      input.mergeDevConsole({ closedLoopPreparationKey: 'devConsole.closedLoopPreparingEvidence' })
      await recordDevConsoleClosedLoopStage(input.sessionId, run, 'inspect-target', {
        targetWorkspace: preparedWorkspaceRoot,
        watchdog: diagnostic?.watchdog || null,
      })
      const runtimeSnapshot =
        (await input.targetInspection.waitForReady({
          includeConsole: true,
          includeDom: true,
          includeScreenshot: true,
          timeoutMs: DEV_CONSOLE_CLOSED_LOOP_TARGET_READY_TIMEOUT_MS,
        })) ?? input.targetRuntimeSnapshot
      await recordDevConsoleClosedLoopStage(input.sessionId, run, 'target-chat', {
        deferredToModel: true,
        runtimeSnapshotError: runtimeSnapshot?.error || null,
        pageUrl: runtimeSnapshot?.url || null,
      })
      const targetChatResult = null

      await rendererIpc.selfIteration.appendSelfIterationEvent({
          runId: run.id,
          kind: runtimeSnapshot?.error ? 'error' : 'note',
          title: runtimeSnapshot?.error ? '分身证据采集失败' : '分身证据已采集',
          summary: buildTargetSnapshotSummary(runtimeSnapshot),
          payload: buildTargetSnapshotLedgerPayload(runtimeSnapshot),
        })
        .catch(() => null)

      await rendererIpc.selfIteration.updateSelfIterationRun({
          runId: run.id,
          status: 'running',
          phase: 'plan',
          currentStep: runtimeSnapshot?.error
            ? '分身证据采集报告了问题'
            : '已为闭环任务采集分身运行证据',
          continuationBrief: [
            dispatchResumeBrief,
            '',
            formatTargetRuntimeSnapshotForPrompt(runtimeSnapshot),
            '',
            formatTargetChatResultForPrompt(targetChatResult),
          ]
            .filter((value) => !!value)
            .join('\n'),
        })
        .catch(() => null)

      input.mergeDevConsole({ closedLoopPreparationKey: 'devConsole.closedLoopDispatching' })
      await recordDevConsoleClosedLoopStage(input.sessionId, run, 'dispatch-model', {
        targetChatDeferredToModel: true,
      })
      const dispatched = await input.dispatchSelfIterationPrompt({
        objective,
        eventTitle: options.supervisorLoop ? '监督闭环轮次已发送' : '闭环任务已发送',
        displayText: objective,
        files,
        clearComposer: options.clearComposer,
        buildPrompt: (r) =>
          options.supervisorLoop
            ? buildSelfIterationSupervisorContinuationPrompt({
                run: r,
                objective,
                workspaceRoot: input.lockedWorkspaceRoot,
                nextRound: options.supervisorLoop.round,
                maxRounds: options.supervisorLoop.maxRounds,
                resumeBrief: [
                  durableStageBrief,
                  dispatchResumeBrief,
                  formatTargetChatResultForPrompt(targetChatResult),
                ]
                  .filter((value) => !!value)
                  .join('\n\n'),
                latestVerification: input.latestVerification,
                latestVerificationFailed: input.latestVerificationFailed,
                targetDiagnostic: diagnostic,
                targetRuntimeSnapshot: runtimeSnapshot,
              })
            : buildClosedLoopModelPrompt(
                objective,
                r,
                diagnostic,
                runtimeSnapshot,
                undefined,
                dispatchResumeBrief,
                targetChatResult
              ),
        run,
      })
      if (!dispatched) {
        input.mergeDevConsole({ closedLoopPreparationKey: null })
        return false
      }
      await rendererIpc.selfIteration.appendSelfIterationEvent({
          runId: run.id,
          kind: 'note',
          title: options.supervisorLoop ? '监督闭环轮次已请求' : '闭环任务已请求',
          summary: objective,
          payload: {
            targetHealth: diagnostic?.health || null,
            targetInspectionError: runtimeSnapshot?.error || null,
            targetPageUrl: runtimeSnapshot?.url || null,
            supervisorLoop: options.supervisorLoop || null,
          },
        })
        .catch(() => null)
      if (options.armAutoRepair ?? true) {
        await input.autoRepair.arm(run, objective)
      }
      await recordDevConsoleClosedLoopStage(input.sessionId, run, 'dispatch-complete', {
        targetHealth: diagnostic?.health || null,
        targetInspectionError: runtimeSnapshot?.error || null,
      })
      input.mergeDevConsole({ closedLoopPreparationKey: null })
      return true
    } catch (error) {
      input.messageLatest.current?.open({
        title: input.tLatest.current('devConsole.closedLoopFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
      input.mergeDevConsole({ closedLoopPreparationKey: null })
      return false
    } finally {
      input.mergeDevConsole({ isPreparingClosedLoop: false, isTargetChatSending: false })
      await input.selfIteration.refresh().catch(() => null)
    }
  }
}
