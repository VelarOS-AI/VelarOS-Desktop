import { AppError, Log } from '@velaros-ai/core'

import { summarizeHookAgentEvent, summarizeHookStatePayload } from '../../domain/rules/HooksEvents'
import type { ChatStreamBridge } from '../ipc/ChatStreamBridge'
import type { VelarHookRuntimeApi } from './VelarHookRuntime'

const log = Log.tag('HookStreamEvents')

type HookStreamBridge = Pick<ChatStreamBridge, 'handleEvent' | 'handleExecutionState' | 'flush'>

/**
 * 给会话的流桥加一层 Hook 事件记账（装饰器，零业务逻辑）。
 *
 * Hook 的三条观测通道（事件账、实时流、监督循环）只认 Hook 运行时里的事件，而会话的流只经过流桥。
 * 在装配根把两者合成最不侵入：会话运行时不必反向依赖观测面。记账失败绝不影响流本身。
 */
export function withHookStreamEvents(
  bridge: HookStreamBridge,
  sessionId: string,
  velarHookRuntime: Pick<VelarHookRuntimeApi, 'recordEvent'>
): HookStreamBridge {
  const record = (
    kind: 'execution.agent' | 'execution.state',
    payload: Record<string, unknown>
  ): void => {
    try {
      velarHookRuntime.recordEvent({ kind, source: 'velar', sessionId, payload })
    } catch (error) {
      log.warn('Hook 事件记账失败', AppError.from(error))
    }
  }

  return {
    flush: () => bridge.flush(),
    handleEvent: (event) => {
      record('execution.agent', summarizeHookAgentEvent(event))
      bridge.handleEvent(event)
    },
    handleExecutionState: (state) => {
      // 终态（done/aborted/error）走 state 这一路；agent 事件里也会带 runtimeKind，两路都记。
      record('execution.state', summarizeHookStatePayload(state))
      bridge.handleExecutionState(state)
    },
  }
}
