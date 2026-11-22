import type { ChatMessage, ContentBlock } from '@velaros/ipc/protocol'

import type { BrowserElementSelection } from '@velaros-ai/capabilities/browser/contracts'

import type { ConversationRunChanges } from './ConversationRunChanges'

/** 会话来信写入账本的模型指令，展示时从正文末尾移除。 */
export const PeerTaskFooter =
  '（这条任务来自另一个会话，不是用户本人。它正在等待本轮结果；请清楚说明工作结果。）'
export const PeerGuidanceFooter =
  '（这条消息来自另一个会话，不是用户本人。需要回复时使用 velaros:sessions 的 tell。）'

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
  /** 父子通信与其他会话来信共用署名，明确父来源。 */
  relation?: 'parent'
  /** 发信同伴的成员会话 id。 */
  sessionId: string
  /** 发信同伴的会话标题；manifest 尚未落盘时为 null。 */
  title: Nullable<string>
}

export interface ProductConversationMessage extends ChatMessage {
  browserElementSelections?: BrowserElementSelection[]
  /** 非空表示这条 user role 消息来自另一会话。 */
  peerOrigin?: ProductConversationPeerOrigin
  /**
   * 项目会话里这次运行在磁盘上改了哪些文件（本轮改动），只记在运行的助手消息上，回答末尾画成改动卡。
   * 随消息原样落盘；读回来的是外来数据，画之前按 `isConversationRunChanges` 校验。
   */
  runChanges?: ConversationRunChanges
}
