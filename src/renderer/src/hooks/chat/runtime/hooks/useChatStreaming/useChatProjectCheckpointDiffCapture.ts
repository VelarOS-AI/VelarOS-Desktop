import { useEffect } from 'react'

import { finalizeRunChanges } from '@hooks/chat/runtime/effects/chatRunChangesEffects'
import type { WithWorkspaceMutationLock } from '@hooks/chat/runtime/hooks/workspaceMutationLock'
import { chatStore } from '@hooks/chat/runtime/models/chatStore'

import { findEndedRunCheckpoints } from '../../../state/session/chatProjectCheckpointDiff.pure'

interface UseChatProjectCheckpointDiffCaptureOptions {
  runWorkspaceMutationQueued: WithWorkspaceMutationLock
}

/**
 * 一轮一结束（跑完、中止、失败都算——会话从忙变闲的那一刻）就采下这一轮的「本轮改动」：只含 Agent
 * 改过的文件，写回这一轮的检查点与最后一个运行标记。
 *
 * 挂在 store 订阅上而不是某条收尾路径上：用户停止、执行失败、断流报错各走各的收尾，只有「从忙变闲」
 * 这一个信号它们都会经过。等待确认 / 输入仍算忙，那一轮还没结束。采集排进工作区队列：排在下一条
 * 排队消息开跑前的检查点之前，下一轮的改动混不进这一轮。
 */
export function useChatProjectCheckpointDiffCapture({
  runWorkspaceMutationQueued,
}: UseChatProjectCheckpointDiffCaptureOptions): void {
  useEffect(
    () =>
      chatStore.subscribe((state, previous) => {
        for (const ended of findEndedRunCheckpoints(previous.chat.sessions, state.chat.sessions))
          void runWorkspaceMutationQueued(() =>
            finalizeRunChanges(ended.sessionId, ended.checkpointId)
          )
      }),
    [runWorkspaceMutationQueued]
  )
}
