/**
 * src/main/ipc/index.ts
 *
 * IPC 适配器层统一出口。
 * 每个 Adapter 继承 IpcEndpoint，只负责 channel 到 Service 的映射和参数校验，
 * 业务逻辑全部委托给对应 Service，Service 本身不再直接依赖 Electron ipcMain。
 */
export { IpcEndpoint, IpcEndpoint as BaseIpcAdapter } from './ipc/Base'
export type { IpcAdapter, IpcResultRoute } from './ipc/Base'
export { ChatIpc, ChatIpc as ChatIpcAdapter } from './chat/Ipc'
export { ConfigIpc, ConfigIpc as ConfigIpcAdapter } from './config/Ipc'
export { KnowledgeIpc, KnowledgeIpc as KnowledgeIpcAdapter } from './knowledge/Ipc'
export { MemoryIpc, MemoryIpc as MemoryIpcAdapter } from './memory/Ipc'
export { ModelIpc, ModelIpc as ModelIpcAdapter } from './model/Ipc'
export { SelfIterationIpc, SelfIterationIpc as SelfIterationIpcAdapter } from './selfIteration/Ipc'
export { SystemIpc, SystemIpc as SystemIpcAdapter } from './system/ipc/Adapter'
export { ToolIpc, ToolIpc as ToolIpcAdapter } from './tools/Ipc'
export { WorkbenchIpc, WorkbenchIpc as WorkbenchIpcAdapter } from './workspace/Ipc'
