import type { ChatFolderExecutionBindingRecord } from '@shared/chat/folderExecutionBinding'
import type { SessionExecutionPort } from '../../domain/types/ConversationTypes'

/** 组合根注入当前会话与外部引擎的真实所有者。 */
export interface SessionExecutionRouterOptions {
  conversation: { resolve(sessionId: string): SessionExecutionPort }
  bindings: {
    resolveExecutionBinding(sessionId: string): Promise<Nullable<ChatFolderExecutionBindingRecord>>
  }
  engine(sessionId: string, binding: ChatFolderExecutionBindingRecord): SessionExecutionPort
}

/** 产品文件夹绑定是唯一执行派发依据。 */
export interface SessionExecutionRouterApi {
  resolve(sessionId: string): Promise<SessionExecutionPort>
}

export class SessionExecutionRouter implements SessionExecutionRouterApi {
  constructor(private readonly options: SessionExecutionRouterOptions) {}

  public async resolve(sessionId: string): Promise<SessionExecutionPort> {
    const binding = await this.options.bindings.resolveExecutionBinding(sessionId)
    return binding
      ? this.options.engine(sessionId, binding)
      : this.options.conversation.resolve(sessionId)
  }
}
