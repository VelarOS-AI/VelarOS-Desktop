import { isConversationTurnInputMessage } from '@velaros/ipc/protocol'

import { SessionSearchService } from '../../application/services/SessionSearchService'
import { ChatFolderRegistryStore } from '../../application/state/ChatFolderRegistryStore'
import { ChatPayloadStore } from '../../application/state/ChatPayloadStore'
import { ChatStateStore } from '../../application/state/ChatStateStore'
import { mergeContentAddressedToolResults } from '../../domain/rules/HistoryPayloads'

import { storagePathService } from './SharedResources'

/**
 * 产品转录与分组的存储组装；运行生命周期由历史服务管理。
 * 旁分区清理与消息轮次语义由宿主提供。这里不引 Electron，存储回归脚本与测试可以直接装配。
 */
export function assembleChatStores() {
  const chatStateStore = new ChatStateStore({
    paths: storagePathService,
    isTurnInput: isConversationTurnInputMessage,
    // 旧执行账本与提示词审计随会话一起删除；新运行时的上下文在 Platform 会话目录里
    sidePartitionPaths: (sessionId) => [
      storagePathService.getExecutionSpanLedgerPath(sessionId),
      storagePathService.getPromptAuditLedgerPath(sessionId),
    ],
    sidePartitionDirectories: () => [storagePathService.getExecutionSpanPartitionPath()],
  })
  const chatFolderRegistryStore = new ChatFolderRegistryStore(() =>
    storagePathService.getChatFoldersRegistryPath()
  )
  const chatPayloadStore = new ChatPayloadStore({
    resolveArchivePath: (sessionId) => storagePathService.getSessionArchivePath(sessionId),
    // 新运行时不再产生旧式工具结果；旧会话的结果在当初保存时已经压缩过，按原样读写
    compactToolResult: (value) => value,
    preserveRuntimePayloads: mergeContentAddressedToolResults,
  })
  const sessionSearchService = new SessionSearchService({
    state: chatStateStore,
    folders: chatFolderRegistryStore,
  })
  return { chatStateStore, chatFolderRegistryStore, chatPayloadStore, sessionSearchService }
}
