import type { ScopedLog } from '@velaros/core/logger'

import type { ContextDegradeAction } from './ContextDegradeLadder'
import type { RecoveryRunPlan } from './control-plane'
import { recoveryRunPlanner } from './control-plane'
import { isContextOverflowError, isContextOverflowReplayUnsafe } from './retry'
import type { StreamTurnResult } from './StreamTurn'

interface ExecuteSoloStreamTurnWithContextRecoveryInput<TExecutor> {
  turn: number
  recovery: RecoveryRunPlan
  abortSignal: AbortSignal
  initialExecutor: TExecutor
  createExecutor: () => TExecutor
  executeStreamTurn: (input: { executor: TExecutor }) => Promise<StreamTurnResult>
  applyDegradeAction: (action: ContextDegradeAction) => Promise<boolean>
  log: Pick<ScopedLog, 'error'>
}

interface ExecuteSoloStreamTurnWithContextRecoveryResult<TExecutor> {
  turnResult: StreamTurnResult
  executor: TExecutor
}

async function executeSoloStreamTurnWithContextRecovery<TExecutor>(
  input: ExecuteSoloStreamTurnWithContextRecoveryInput<TExecutor>
): Promise<ExecuteSoloStreamTurnWithContextRecoveryResult<TExecutor>> {
  let executor = input.initialExecutor
  let overflowAttempt = 0

  for (;;) {
    try {
      return {
        turnResult: await input.executeStreamTurn({ executor }),
        executor,
      }
    } catch (error) {
      if (
        input.abortSignal.aborted ||
        !isContextOverflowError(error) ||
        isContextOverflowReplayUnsafe(error)
      ) {
        throw error
      }

      let stateChanged = false
      while (!stateChanged) {
        const action = recoveryRunPlanner.resolveContextOverflowAction(input.recovery, overflowAttempt)
        overflowAttempt += 1
        if (action.kind === 'surrender') {
          input.log.error('solo loop exhausted context degrade ladder; surrendering', {
            turn: input.turn,
            attempts: overflowAttempt,
          })
          throw error
        }
        stateChanged = await input.applyDegradeAction(action)
      }

      // 上下文超限发生在请求建立阶段、工具尚未执行，重置 executor 以确保干净重放。
      executor = input.createExecutor()
    }
  }
}

export { executeSoloStreamTurnWithContextRecovery }
export type {
  ExecuteSoloStreamTurnWithContextRecoveryInput,
  ExecuteSoloStreamTurnWithContextRecoveryResult,
}
