/**
 * 会话工作区状态：拆分为三层实现（见 `./sessionWorkspace/`），本文件仅聚合导出以保持既有导入路径稳定。
 *
 * - `persistedWorkspace`：本地存储中的规范化快照与读写。
 * - `sessionSync`：将主进程概览投影回磁盘并派发会话工作区变更事件。
 * - `chatSessionWorkspaceBridge`：聊天页编排，包括发消息前准备、活动会话同步与项目发现重扫。
 */
export type {
  ActiveChatSessionWorkspaceSyncInput,
  ChatOutboundWorkspaceDeps,
  PersistedSessionWorkspace,
  SessionWorkspaceChangedEventDetail,
} from './sessionWorkspace'
export {
  clearPersistedSessionWorkspace,
  ensureSessionWorkspaceHydrated,
  hasPersistedSessionWorkspace,
  loadPersistedSessionWorkspace,
  persistSessionWorkspace,
  persistSessionWorkspaceOverview,
  prepareWorkspaceForOutboundMessage,
  SESSION_WORKSPACE_CHANGED_EVENT,
  subscribeSessionWorkspaceChanged,
  syncWorkspaceForActiveChatSession,
  toPersistedSessionWorkspace,
} from './sessionWorkspace'
