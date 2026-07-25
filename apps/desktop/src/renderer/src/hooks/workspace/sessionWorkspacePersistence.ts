/**
 * 系统/项目/浏览器工作区状态：拆分为三层实现（见 `./sessionWorkspace/`），本文件仅聚合导出以保持既有导入路径稳定。
 *
 * - `persistedWorkspace`：本地存储中的规范化快照与读写。
 * - `sessionSync`：将主进程概览投影回磁盘并派发工作区变更事件。
 */
export type { SessionWorkspaceHydrationApi } from './sessionWorkspace/hydration'
export { ensureSessionWorkspaceHydrated } from './sessionWorkspace/hydration'
export type { PersistedSessionWorkspace } from './sessionWorkspace/persistedWorkspace'
export {
  clearPersistedSessionWorkspace,
  hasPersistedSessionWorkspace,
  loadPersistedSessionWorkspace,
  persistSessionWorkspace,
  toPersistedSessionWorkspace,
} from './sessionWorkspace/persistedWorkspace'
export type { SessionWorkspaceChangedEventDetail } from './sessionWorkspace/sessionSync'
export {
  persistSessionWorkspaceOverview,
  SESSION_WORKSPACE_CHANGED_EVENT,
  subscribeSessionWorkspaceChanged,
} from './sessionWorkspace/sessionSync'
