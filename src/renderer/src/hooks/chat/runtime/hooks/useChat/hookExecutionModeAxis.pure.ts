// hook send_task 的执行模式轴：显式声明覆盖会话粘性，省略则沿用会话当前值。
import type { ExecutionModeId } from '@velaros/ipc/protocol'
import { normalizeExecutionModes } from '@velaros/ipc/protocol'

import { isPresent } from '@velaros-ai/velaros/core'

import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'

interface HookExecutionModeAxisInput {
  /** hook 本次显式给的模式轴；缺席 = 没声明整轴。 */
  executionModes?: LooseOptional<readonly ExecutionModeId[]>
  /** 会话粘性基线。 */
  session: Pick<ChatSession, 'goalMode' | 'planMode'>
}

/** hook send_task 的执行模式轴折算（读取点唯一入口，调用方不许自己拼 includes('plan')）。 */
export function resolveHookExecutionModes(input: HookExecutionModeAxisInput): ExecutionModeId[] {
  return isPresent(input.executionModes)
    ? normalizeExecutionModes(input.executionModes)
    : normalizeExecutionModes([
        ...(input.session.goalMode ? ['goal'] : []),
        ...(input.session.planMode ? ['plan'] : []),
      ])
}
