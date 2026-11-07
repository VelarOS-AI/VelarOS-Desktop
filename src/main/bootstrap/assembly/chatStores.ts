import { isConversationTurnInputMessage } from '@velaros/ipc/protocol'

import { SessionSearchService } from '../../application/services/SessionSearchService'
import { ChatFolderRegistryStore } from '../../application/state/ChatFolderRegistryStore'
import { ChatPayloadStore } from '../../application/state/ChatPayloadStore'
import { ChatStateStore } from '../../application/state/ChatStateStore'

import { storagePathService } from './SharedResources'

/**
 * 产品转录与分组的存储组装；运行生命周期由历史服务管理。
 * 消息轮次语义由宿主提供。这里不引 Electron，存储回归脚本与测试可以直接装配。
 */
export function assembleChatStores() {
  const chatStateStore = new ChatStateStore({
    paths: storagePathService,
    isTurnInput: isConversationTurnInputMessage,
  })
  const chatFolderRegistryStore = new ChatFolderRegistryStore(() =>
    storagePathService.getChatFoldersRegistryPath()
  )
  const chatPayloadStore = new ChatPayloadStore({
    resolveArchivePath: (sessionId) => storagePathService.getSessionArchivePath(sessionId),
  })
  const sessionSearchService = new SessionSearchService({
    state: chatStateStore,
    folders: chatFolderRegistryStore,
  })
  return { chatStateStore, chatFolderRegistryStore, chatPayloadStore, sessionSearchService }
}
