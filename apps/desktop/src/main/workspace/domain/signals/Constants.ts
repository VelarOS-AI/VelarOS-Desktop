/** 文件监听回调先防抖成批，再合并到触达累加器。 */
export const WorkspaceFilesystemWatcherDebounceMs = 320

/** 丢弃早于该时长的工作台编辑器快照，避免过期聚焦提示。 */
export const WorkspaceAgentEditorSnapshotTtlMs = 120_000

/**
 * 工作区编辑工具成功后，短暂忽略外部文件触达，
 * 避免监听器突发事件与合并到编码会话跟踪器的新修订发生竞态。
 */
export const WorkspaceKernelExternalTouchCooldownMs = 750

/**
 * 没有关联聊天会话的编辑器快照，例如开发控制台会话活跃时的工作台。
 */
export const WorkspaceAgentEditorSnapshotSessionNoneKey = '__none__'

export { WorkbenchAgentSignalsReportDebounceMs } from '@shared/constants/workspaceAgentSignals'
