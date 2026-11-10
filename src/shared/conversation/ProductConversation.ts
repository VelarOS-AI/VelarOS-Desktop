import type { ChatMessage, ContentBlock } from '@velaros/ipc/protocol'

import type { BrowserElementSelection } from '@velaros-ai/capabilities/browser/contracts'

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
  /** Manual 保存所在会话组；Team 父子通信以规范父会话 ID 定位归属。 */
  folderId: Nullable<string>
}

export interface ProductConversationMessage extends ChatMessage {
  /** 团队派发的输入保留组织来源，不标记为用户本人发言。 */
  teamOrigin?: { teamId: string; personId: string; sessionId: string; title: Nullable<string> }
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
