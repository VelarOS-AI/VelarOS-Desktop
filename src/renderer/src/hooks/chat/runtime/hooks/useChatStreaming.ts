import { Log } from '@velaros-ai/core'
import { Result } from '@velaros-ai/core/result'
import type { ChatStreamSnapshot } from '@velaros-ai/agent/protocol'

import { useMemoizedFn } from '@hooks/ahooks'
import { useChatStreamSnapshotRecovery } from '@hooks/chat/runtime/hooks/useChatStreamSnapshotRecovery'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { rendererIpc } from '@/ipc'

import type { UseChatStreamingOptions, UseChatStreamingReturn } from './useChatStreaming/types'
import { useChatProjectCheckpointDiffCapture } from './useChatStreaming/useChatProjectCheckpointDiffCapture'
import { useChatStreamingEventApplicators } from './useChatStreaming/useChatStreamingEventApplicators'
import { useChatStreamingLifecycle } from './useChatStreaming/useChatStreamingLifecycle'
import { useChatStreamingListen } from './useChatStreaming/useChatStreamingListen'
import { useChatStreamingSessionRegistry } from './useChatStreaming/useChatStreamingSessionRegistry'
import { useChatStreamingTypingFlush } from './useChatStreaming/useChatStreamingTypingFlush'
import { useChatStreamPacer } from './useChatStreaming/useChatStreamPacer'

export type { UseChatStreamingOptions, UseChatStreamingReturn } from './useChatStreaming/types'

const log = Log.tag('chat-codegraph-sync')

function requestCodeGraphSyncForCompletedRun(completedSession: ChatSession): void {
  const projectRoot = completedSession.rootPath?.trim()
  if (!projectRoot) return

  void rendererIpc.project
    .syncProjectCodeGraph({
      sessionId: completedSession.id,
      projectRoot,
    })
    .then((result) => {
      Result.match(result, {
        ok: () => undefined,
        fail: (error) => {
          log.debug('completed chat run CodeGraph sync request failed', {
            projectRoot,
            error,
          })
        },
      })
    })
    .catch((error) => {
      log.debug('completed chat run CodeGraph sync request rejected', {
        projectRoot,
        error: String(error),
      })
    })
}

/**
 * 域：renderer 流式子系统的**装配根**——把六个单一职责件按固定方向接成一条链。
 *
 * ```
 * IPC 事件 ─▶ listen（分流：前台/后台/等待交互/可恢复）
 *              ├─▶ pacer（节奏与顺序的唯一权威）─▶ applicator（事件→会话 reducer）
 *              └─▶ replayPendingLog（后台积压就地收尾）
 * registry（寻址与状态查询） ◀── 上述各件共用
 * typing（缓冲释放 + 终态收口） ─▶ onRunCompleted ─▶ 工作区 diff / CodeGraph 同步
 * lifecycle（开流清场 / 中断 / 丢弃 / 退出前排空）
 * ```
 *
 * **装配顺序不是随意的**：registry 无依赖，typing 依赖 registry，applicator 依赖 registry+typing，
 * pacer 依赖 applicator，listen 依赖 pacer。反过来接会形成回边（起搏器反依 listen），
 * 那正是"两处排队、顺序打架"的起点。
 */
export function useChatStreaming({
  locale,
  runWorkspaceMutationQueued,
  onPromptFeaturesEnabled,
}: UseChatStreamingOptions): UseChatStreamingReturn {
  const registry = useChatStreamingSessionRegistry()

  const workspaceCheckpointDiff = useChatProjectCheckpointDiffCapture({
    runWorkspaceMutationQueued,
  })

  const typing = useChatStreamingTypingFlush({
    registry,
    onRunCompleted: (streamScopeId, completedSession) => {
      workspaceCheckpointDiff.captureCompletedRunWorkspaceDiff(streamScopeId, completedSession)
      requestCodeGraphSyncForCompletedRun(completedSession)
    },
  })

  const applicators = useChatStreamingEventApplicators({
    locale,
    registry,
    typing,
    onPromptFeaturesEnabled,
  })

  const pacer = useChatStreamPacer({
    applicator: applicators.applicator,
    registry,
    typing,
  })

  const lifecycle = useChatStreamingLifecycle({
    registry,
    typing,
    pacer,
  })

  const applyRecoveredStreamSnapshot = useMemoizedFn((snapshot: ChatStreamSnapshot): void => {
    // 入口序号已经交付的直播字符仍可能在 Pacer 中；先投影它们，再回放恢复后缀。
    pacer.flushImmediate(snapshot.sourceSessionId)
    applicators.applyStreamSnapshot(snapshot)
  })

  useChatStreamSnapshotRecovery({
    applyStreamSnapshot: applyRecoveredStreamSnapshot,
  })

  useChatStreamingListen({
    registry,
    pacer,
    applyStreamSnapshot: applyRecoveredStreamSnapshot,
    replayPendingLog: applicators.flushSessionCache,
    onPromptFeaturesEnabled,
  })

  const {
    markSessionStreaming,
    isSessionStreaming,
    setPendingClientRequest,
    streamingRef,
    pendingClientRequestRef,
  } = registry

  return {
    streamingRef,
    pendingClientRequestRef,
    prepareSessionStreamStart: lifecycle.prepareSessionStreamStart,
    interruptActiveStream: lifecycle.interruptActiveStream,
    discardSessionStreamState: lifecycle.discardSessionStreamState,
    flushSessionCache: applicators.flushSessionCache,
    markSessionStreaming,
    isSessionStreaming,
    setPendingClientRequest,
    flushAllPendingText: lifecycle.flushAllPendingText,
  }
}
