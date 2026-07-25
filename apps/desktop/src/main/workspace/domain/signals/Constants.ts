/** 文件监听回调先防抖成批，再合并到触达累加器。 */
export const WorkspaceFilesystemWatcherDebounceMs = 320

/**
 * 工作区编辑工具成功后，短暂忽略外部文件触达，
 * 避免监听器突发事件与合并到编码会话跟踪器的新修订发生竞态。
 */
export const WorkspaceKernelExternalTouchCooldownMs = 750
