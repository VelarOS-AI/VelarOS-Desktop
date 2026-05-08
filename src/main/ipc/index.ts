/**
 * src/main/ipc/index.ts
 *
 * IPC 适配器层统一出口。
 * 每个 Adapter 继承 BaseIpcAdapter，只负责 channel 到 Service 的映射和参数校验，
 * 业务逻辑全部委托给对应 Service，Service 本身不再直接依赖 Electron ipcMain。
 */
export { BaseIpcAdapter } from './BaseIpcAdapter'
export type { IpcAdapter, IpcResultRoute } from './BaseIpcAdapter'
export { ChatIpcAdapter } from './ChatIpcAdapter'
export { ConfigIpcAdapter } from './ConfigIpcAdapter'
export { KnowledgeIpcAdapter } from './KnowledgeIpcAdapter'
export { MemoryIpcAdapter } from './MemoryIpcAdapter'
export { ModelIpcAdapter } from './ModelIpcAdapter'
export { SelfIterationIpcAdapter } from './SelfIterationIpcAdapter'
export { SystemIpcAdapter } from './SystemIpcAdapter'
export { ToolIpcAdapter } from './ToolIpcAdapter'
export { WorkbenchIpcAdapter } from './WorkbenchIpcAdapter'
