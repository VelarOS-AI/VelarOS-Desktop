/**
 * 域：给外部引擎的流桥加一层钩子事件记账（装饰器，零业务逻辑）。
 *
 * ## 为什么在装配层包，而不是让引擎协调器自己记
 * 引擎协调器只负责把外部执行体的流搬进流协议，事件记账是**观测面**的需求。把钩子运行时塞进
 * 它的构造函数，等于让执行域反向依赖观测域；装配根本来就同时持有两者，在这里合成最不侵入。
 *
 * ## 不做这件事会怎样（这层存在的全部理由）
 * 钩子的三条观测通道（事件账、实时流、监督循环）只认钩子运行时里的事件。引擎会话的流从来
 * 不路过 Solo 协调器那唯一的记账点，于是三条通道对引擎会话**整体失明**：实时流打完一条握手
 * 就只剩心跳直到超时，因为终态判据永远到不了订阅方。投影复用与 Solo 同一份摘要单源，
 * 两种会话的事件形状因此逐字一致。
 */
import type { EngineStreamBridge } from '@agent-engines/main/chat/EngineExecutionCoordinator'
import { AppError, Log } from '@velaros-ai/core'

import { summarizeHookAgentEvent, summarizeHookStatePayload } from '@main/platform/domain/rules/HooksEvents'
import type { VelarHookRuntimeApi } from '@main/platform/adapters/hooks/VelarHookRuntime'

const log = Log.tag('EngineHookEventBridge')

type HookStreamBridge = EngineStreamBridge & { flush(): Promise<void> }

/** 用 hook 事件记账包住引擎流桥；记账失败绝不影响流本身（观测面不许拖垮执行面）。 */
export function withEngineHookEvents(
  bridge: HookStreamBridge,
  sessionId: string,
  velarHookRuntime: Pick<VelarHookRuntimeApi, 'recordEvent'>,
  source: 'engine' | 'velar' = 'engine'
): HookStreamBridge {
  const record = (
    kind: 'execution.agent' | 'execution.state',
    payload: Record<string, unknown>
  ): void => {
    try {
      velarHookRuntime.recordEvent({ kind, source, sessionId, payload })
    } catch (error) {
      log.warn('引擎 hook 事件记账失败', AppError.from(error))
    }
  }

  return {
    flush: () => bridge.flush(),
    handleEvent: (event) => {
      record('execution.agent', summarizeHookAgentEvent(event))
      bridge.handleEvent(event)
    },
    handleExecutionState: (state) => {
      // 终态（done/aborted/error）走的是 state 这一路；agent 事件里也会带 runtimeKind，
      // 两路都记，与 Solo 会话的事件账形状保持一致。
      record('execution.state', summarizeHookStatePayload(state))
      bridge.handleExecutionState(state)
    },
  }
}
