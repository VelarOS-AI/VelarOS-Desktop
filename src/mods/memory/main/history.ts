import { isSystemNoticeMessage } from '@velaros-ai/agent/protocol'
import { isObject, isString, isRecord } from '@velaros-ai/core'
import type {
  MemoryEvidenceBridge,
  MemoryHostSessionSnapshot,
} from '@velaros-ai/memory/adapter-kernel'
import type { ChatSessionStateSaveSnapshot } from '@velaros/ipc'
import type { HistoryObserver } from '@main/platform/application/services/HistoryService'
import { isPeerOriginMessage } from '@shared/conversation/ProductConversation'

/** 记忆采集订阅已落盘的产品快照，并在删除和退出时完成证据生命周期。 */
export function createMemoryHistoryObserver(
  bridge: Pick<
    MemoryEvidenceBridge,
    'captureSessionSnapshot' | 'markSessionSourceDeleted' | 'flush'
  >
): HistoryObserver {
  return {
    name: 'memory',
    saved: (sessionId, snapshot) =>
      bridge.captureSessionSnapshot(toMemorySessionSnapshot(sessionId, snapshot)),
    deleted: (sessionId) => bridge.markSessionSourceDeleted(sessionId),
    close: () => bridge.flush(),
  }
}

/** 只投影用户和助手的正文，系统通知及同伴消息保留各自信任边界。 */
function toMemorySessionSnapshot(
  sessionId: string,
  snapshot: ChatSessionStateSaveSnapshot
): MemoryHostSessionSnapshot {
  const session = isObject(snapshot.session) ? snapshot.session : {}
  return {
    sessionId,
    title: isString(session.title) ? session.title : undefined,
    workspaceRoot: isString(session.rootPath) ? session.rootPath : undefined,
    contextId: isString(session.scope)
      ? session.scope
      : isString(session.space)
        ? session.space
        : undefined,
    messages: snapshot.timelines.flatMap((timeline) =>
      timeline.messages.flatMap((message) => {
        if (message.role !== 'user' && message.role !== 'assistant') return []
        // 系统通知（回退说明）是 role='user' 但**不是用户说的**。记忆证据桥按 role 判信任级别
        // （user → user_stated），放进去等于把一段机器写的、还带祈使句的说明当成用户原话入库，
        // 之后还会被 memory.recall 自动注回上下文。持久化信封对产品字段不透明，这里按原样读。
        if (isSystemNoticeMessage(message as { role?: unknown; conversationKind?: unknown }))
          return []
        // 同组同伴投来的消息同理：它也是 role='user'、也是机器写的、也带祈使句（"我要动这个
        // 文件，你别碰"），把它当用户原话入库同样会污染长期记忆。判据是独立字段而不是
        // conversationKind——同伴消息会起一轮真实执行，不能被排除出 turn-input 语义。
        if (isPeerOriginMessage(message as { peerOrigin?: unknown })) return []
        return [
          {
            id: message.id,
            role: message.role,
            textBlocks: message.blocks.flatMap((block) =>
              isRecord(block) && isString(block.text) && block.type === 'text' ? [block.text] : []
            ),
            timestamp: message.timestamp,
          },
        ]
      })
    ),
  }
}
