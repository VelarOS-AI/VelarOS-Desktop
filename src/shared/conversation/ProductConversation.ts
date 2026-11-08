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
 * 同伴消息的署名与产品账本归属，独立于 conversationKind 的分节语义。
 * 发起真实执行的来信是 turn-input；尚在队列里的通知是 system-notice，运行内通信是 run-guidance。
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
