/**
 * src/main/ipc/index.ts
 *
 * IPC 适配器层统一出口。
 * 每个 Adapter 只负责 ipcMain.handle 注册 + 参数校验，
 * 业务逻辑全部委托给对应 Service，Service 本身不再直接依赖 Electron ipcMain。
 */
export { ChatIpcAdapter } from './ChatIpcAdapter'
export { ConfigIpcAdapter } from './ConfigIpcAdapter'
export { KnowledgeIpcAdapter } from './KnowledgeIpcAdapter'
export { MemoryIpcAdapter } from './MemoryIpcAdapter'
export { ModelIpcAdapter } from './ModelIpcAdapter'
export { SelfIterationIpcAdapter } from './SelfIterationIpcAdapter'
export { SystemIpcAdapter } from './SystemIpcAdapter'
export { ToolIpcAdapter } from './ToolIpcAdapter'
export { WorkbenchIpcAdapter } from './WorkbenchIpcAdapter'
