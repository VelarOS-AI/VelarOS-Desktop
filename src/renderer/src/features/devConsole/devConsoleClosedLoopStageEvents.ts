import type { SelfIterationRunRecord } from '@shared/types'
import { type ClosedLoopStage } from '@/features/devConsole/devConsoleClosedLoopStage.utils'
import { rendererIpc } from '@/ipc'

export async function recordDevConsoleClosedLoopStage(
  sessionId: string,
  run: SelfIterationRunRecord,
  stage: ClosedLoopStage,
  payload: Record<string, unknown> = {}
): Promise<void> {
  const phase =
    stage === 'inspect-target' || stage === 'target-chat'
      ? 'verify'
      : stage === 'dispatch-model' || stage === 'dispatch-complete'
        ? 'plan'
        : 'discover'

  await Promise.all([
    rendererIpc.selfIteration.updateSelfIterationRun({
        runId: run.id,
        status: 'running',
        phase,
        currentStep: `closed-loop:${stage}`,
      })
      .catch(() => null),
    rendererIpc.selfIteration.appendSelfIterationEvent({
        runId: run.id,
        kind: 'status',
        title: '闭环阶段',
        summary: stage,
        payload: {
          stage,
          sessionId,
          ...payload,
        },
      })
      .catch(() => null),
  ])
}
