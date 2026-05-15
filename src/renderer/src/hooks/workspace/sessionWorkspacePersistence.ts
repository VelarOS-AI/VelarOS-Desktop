/**
 * 会话工作区状态：拆分为三层实现（见 `./sessionWorkspace/`），本文件仅聚合导出以保持既有 import 路径稳定。
 *
 * - `persistedWorkspace` — localStorage 中的规范化快照与读写
 * - `sessionSync` — 将主进程 overview 投影回磁盘并派发 `session-workspace-changed`
 * - `chatSessionWorkspaceBridge` — 聊天页编排：发消息前准备、active session 同步与项目发现重扫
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
