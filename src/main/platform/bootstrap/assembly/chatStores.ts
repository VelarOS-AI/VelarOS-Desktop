import { assembleChatHistory } from './ConversationAssembly'

/** 组装聊天归档存储，运行生命周期由历史服务管理。 */
export function assembleChatStores() {
  const { chatStateStore, chatFolderRegistryStore, chatPayloadStore, sessionSearchService } =
    assembleChatHistory()
  return {
    chatPayloadStore,
    chatStateStore,
    chatFolderRegistryStore,
    sessionSearchService,
  }
}
