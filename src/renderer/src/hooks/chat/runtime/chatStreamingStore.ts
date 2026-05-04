/**
 * 模块级单例，存放跨 HMR 重载仍需保持的流式状态。
 *
 * React useRef 在组件 remount 时会重新初始化；
 * 而 Vite HMR 热更新会触发组件 remount，导致 streamingRef 被清零。
 * 将这些 mutable ref 存到模块级对象，并通过 import.meta.hot.data
 * 在模块自身热替换时复用旧对象，因此状态可以跨热更新存活。
 */

import type { ChatStreamEvent, SerializedMessage, StreamDonePayload } from '@shared/types'
import type { StreamingMarkdownBlockBuffer } from '@/utils/streamingMarkdownFlush.utils'

/** 缓存在后台（非活跃）session 里的流式事件 */
export type PendingSessionEvent =
  | { kind: 'delta'; text: string }
  | { kind: 'event'; event: ChatStreamEvent }

interface ChatStreamingStore {
  /**
   * 是否有任何 session 正在流式接收。
   * 派生字段：等价于 `activeStreamingSessionIds.size > 0`，
   * 由 markSessionStreaming() 同步更新，保留供外部代码读取。
   */
  streaming: boolean
  /**
   * 单 session 兼容字段：指向当前活跃 session 的待发客户端请求。
   * 多 session 场景请使用 `pendingClientRequests`（Map 版本）。
   * @deprecated 优先使用 pendingClientRequests
   */
  pendingClientRequest: SerializedMessage[] | null
  /** 当前仍在流式接收的 session */
  activeStreamingSessionIds: Set<string>
  /** 待发送给主进程的客户端请求消息，key = sourceSessionId */
  pendingClientRequests: Map<string, SerializedMessage[]>
  /** 后台 session 的事件缓存，key = sourceSessionId */
  sessionEventCache: Map<string, PendingSessionEvent[]>
  /** 每个 session 的待刷流式状态，key = sourceSessionId */
  streamSessions: Map<string, PendingStreamSessionState>
  /** 已应用的主进程序列号，避免 HMR 恢复快照时重复应用事件。 */
  lastStreamSequences: Map<string, number>
  /** 用户本地已经点过停止的 session，后续迟到事件只推进游标不再更新 UI。 */
  locallyInterruptedSessionIds: Set<string>
  /**
   * 单 session 兼容字段：当前活跃 session 的待刷文本 delta。
   * 多 session 场景请使用 streamSessions。
   * @deprecated 优先使用 streamSessions
   */
  pendingTextDelta: string
  /**
   * 单 session 兼容字段：当前活跃 session 的 done payload。
   * @deprecated 优先使用 streamSessions
   */
  pendingDonePayload: StreamDonePayload | null
  /**
   * 单 session 兼容字段：当前活跃 session 是否有待处理的 stream end。
   * @deprecated 优先使用 streamSessions
   */
  pendingStreamEnd: boolean
  /**
   * 单 session 兼容字段：当前活跃 session 的打字机 timer handle。
   * @deprecated 优先使用 streamSessions
   */
  textFlushFrame: number | null
}

export interface PendingStreamSessionState {
  /** 待刷新的文本 delta（打字机缓冲） */
  pendingTextDelta: string
  /** 正在等待闭合后一次性刷新的 Markdown 块 */
  pendingMarkdownBlock: StreamingMarkdownBlockBuffer | null
  /** 已经刷到 UI 的文本尾部，用于判断当前流是否位于行首 */
  emittedTextTail: string
  /** 待处理的 done payload */
  pendingDonePayload: StreamDonePayload | null
  /** 是否有待处理的 stream end */
  pendingStreamEnd: boolean
  /** 打字机 timer handle */
  textFlushFrame: number | null
}

function createChatStreamingStore(): ChatStreamingStore {
  return {
    streaming: false,
    pendingClientRequest: null,
    activeStreamingSessionIds: new Set(),
    pendingClientRequests: new Map(),
    sessionEventCache: new Map(),
    streamSessions: new Map(),
    lastStreamSequences: new Map(),
    locallyInterruptedSessionIds: new Set(),
    pendingTextDelta: '',
    pendingDonePayload: null,
    pendingStreamEnd: false,
    textFlushFrame: null,
  }
}

function normalizeChatStreamingStore(candidate?: Partial<ChatStreamingStore>): ChatStreamingStore {
  if (!candidate) {
    return createChatStreamingStore()
  }

  return {
    streaming: candidate.streaming ?? false,
    pendingClientRequest: candidate.pendingClientRequest ?? null,
    activeStreamingSessionIds:
      candidate.activeStreamingSessionIds instanceof Set
        ? candidate.activeStreamingSessionIds
        : new Set(),
    pendingClientRequests:
      candidate.pendingClientRequests instanceof Map ? candidate.pendingClientRequests : new Map(),
    sessionEventCache:
      candidate.sessionEventCache instanceof Map ? candidate.sessionEventCache : new Map(),
    streamSessions: candidate.streamSessions instanceof Map ? candidate.streamSessions : new Map(),
    lastStreamSequences:
      candidate.lastStreamSequences instanceof Map ? candidate.lastStreamSequences : new Map(),
    locallyInterruptedSessionIds:
      candidate.locallyInterruptedSessionIds instanceof Set
        ? candidate.locallyInterruptedSessionIds
        : new Set(),
    pendingTextDelta: candidate.pendingTextDelta ?? '',
    pendingDonePayload: candidate.pendingDonePayload ?? null,
    pendingStreamEnd: candidate.pendingStreamEnd ?? false,
    textFlushFrame: candidate.textFlushFrame ?? null,
  }
}

const hotData = import.meta.hot?.data as
  | { chatStreamingStore?: Partial<ChatStreamingStore> }
  | undefined

// 单例，模块加载时创建一次；HMR 重新执行该模块时从 hot.data 复用旧对象
const store = normalizeChatStreamingStore(hotData?.chatStreamingStore)

if (import.meta.hot) {
  import.meta.hot.data.chatStreamingStore = store
}

export { store as chatStreamingStore }
