import type { ChatStreamSnapshot } from '@velaros/ipc/protocol'
import { useMemoizedFn } from 'ahooks'

import { useChatStreamSnapshotRecovery } from '@/hooks/chat/runtime/hooks/useChatStreamSnapshotRecovery'

import type { UseChatStreamingOptions, UseChatStreamingReturn } from './useChatStreaming/types'
import { useChatStreamingEventApplicators } from './useChatStreaming/useChatStreamingEventApplicators'
import { useChatStreamingFinalize } from './useChatStreaming/useChatStreamingFinalize'
import { useChatStreamingLifecycle } from './useChatStreaming/useChatStreamingLifecycle'
import { useChatStreamingListen } from './useChatStreaming/useChatStreamingListen'
import { useChatStreamingSessionRegistry } from './useChatStreaming/useChatStreamingSessionRegistry'
import { useChatStreamPacer } from './useChatStreaming/useChatStreamPacer'

export type { UseChatStreamingOptions, UseChatStreamingReturn } from './useChatStreaming/types'

/**
 * 域：renderer 流式子系统的**装配根**——把六个单一职责件按固定方向接成一条链。
 *
 * ```
 * IPC 事件 ─▶ listen（分流：前台/后台/等待交互/可恢复）
 *              ├─▶ pacer（节奏与顺序的唯一权威）─▶ applicator（事件→会话 reducer）
 *              └─▶ replayPendingLog（后台积压就地收尾）
 * registry（寻址与状态查询） ◀── 上述各件共用
 * finalize（done 与 end 配齐后的终态收口）
 * lifecycle（开流清场 / 中断 / 丢弃 / 退出前排空）
 * ```
 *
 * **装配顺序不是随意的**：registry 无依赖，finalize 依赖 registry，applicator 依赖
 * registry+finalize，pacer 依赖 applicator，listen 依赖 pacer。反过来接会形成回边（起搏器反依
 * listen），那正是"两处排队、顺序打架"的起点。
 */
export function useChatStreaming({ locale }: UseChatStreamingOptions): UseChatStreamingReturn {
  const registry = useChatStreamingSessionRegistry()

  const finalize = useChatStreamingFinalize({ registry, locale })

  const applicators = useChatStreamingEventApplicators({
    locale,
    registry,
    finalize,
  })

  const pacer = useChatStreamPacer({
    applicator: applicators.applicator,
    registry,
    finalize,
  })

  const lifecycle = useChatStreamingLifecycle({
    registry,
    pacer,
    flushSessionCache: applicators.flushSessionCache,
  })

  const applyRecoveredStreamSnapshot = useMemoizedFn((snapshot: ChatStreamSnapshot): void => {
    // 入口序号已经交付的直播事件仍可能在 Pacer 中；先投影它们，再回放恢复后缀。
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
  })

  const { markSessionStreaming, isSessionStreaming } = registry

  return {
    prepareSessionStreamStart: lifecycle.prepareSessionStreamStart,
    interruptActiveStream: lifecycle.interruptActiveStream,
    discardSessionStreamState: lifecycle.discardSessionStreamState,
    flushSessionCache: applicators.flushSessionCache,
    markSessionStreaming,
    isSessionStreaming,
    flushAllPendingEvents: lifecycle.flushAllPendingEvents,
  }
}
