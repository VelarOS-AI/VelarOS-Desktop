import type { ChatMessage, ContentBlock } from '@velaros/ipc/protocol'

import type { BrowserElementSelection } from '@velaros-ai/velaros/browser/contracts'
import { isRecord, isString } from '@velaros-ai/velaros/core'

import type { ConversationRunChanges } from './ConversationRunChanges'
import type { ConversationTransactionChange } from './ConversationTransactionChanges'

/**
 * Desktop 会话账本里的块就是 IPC 的通用块；UI 不能直接消费这组类型，必须经过 renderer composition
 * boundary 的单向投影。
 */
export type ProductConversationContentBlock = ContentBlock

/**
 * 这条消息是同组另一条会话投来的，不是用户敲的。
 *
 * 存在的理由是**信任级别**，不是显示：协议里只有 user / assistant 两种 role，同伴消息只能落成
 * user role，而下游按 role 判信任（user → user_stated）。没有这个标记，一段机器写的、还带
 * 祈使句的协调消息会被记忆证据桥当成用户原话入库，之后被 `memory.recall` 自动注回上下文——
 * 与 `system-notice` 当年要解决的是同一个病（见 `ChatService.toMemoryHostSessionSnapshot`）。
 *
 * 为什么不复用 `conversationKind: 'system-notice'`：那个取值会同时把消息排除出
 * `isConversationTurnInputMessage`，而后者驱动分页、回卷与「最近一次用户请求」。同伴消息**确实
 * 会起一轮真实执行**，把它排除掉是另一个方向的错。所以信任轴单独用这个字段表达。
 */
interface ProductConversationPeerOrigin {
  /** 父子通信与同组来信共用署名，但明确父来源。 */
  relation?: 'parent'
  /** 发信同伴的成员会话 id。 */
  sessionId: string
  /** 发信同伴的会话标题；manifest 尚未落盘时为 null。 */
  title: Nullable<string>
  /** 双方所在的对话组 id。 */
  folderId: string
}

export interface ProductConversationMessage extends ChatMessage {
  browserElementSelections?: BrowserElementSelection[]
  /** 非空 = 这条 user role 消息来自同组同伴，不是用户本人。 */
  peerOrigin?: ProductConversationPeerOrigin
  /**
   * 项目会话里这次运行在磁盘上改了哪些文件（本轮改动），只记在运行的助手消息上，回答末尾画成改动卡。
   * 随消息原样落盘；读回来的是外来数据，画之前按 `isConversationRunChanges` 校验。
   */
  runChanges?: ConversationRunChanges
  transactionChanges?: ConversationTransactionChange[]
}

/** 这一版认得的块类型，按块联合穷举：新增块忘了登记会编译不过，而不是在读入时被当成认不出来的块去掉。 */
const ProductConversationBlockTypes = new Set(
  Object.keys({
    text: true,
    thinking: true,
    'tool-call': true,
    'script-execution': true,
    interaction: true,
    widget: true,
    'assistant-generated-file': true,
    'assistant-source': true,
  } satisfies Record<ProductConversationContentBlock['type'], true>)
)

export function isProductConversationContentBlock(
  value: unknown
): value is ProductConversationContentBlock {
  return isRecord(value) && isString(value.type) && ProductConversationBlockTypes.has(value.type)
}
