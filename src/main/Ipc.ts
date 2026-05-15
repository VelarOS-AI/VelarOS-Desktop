/**
 * src/main/ipc/index.ts
 *
 * IPC 适配器层统一出口。
 * 每个 Adapter 继承 IpcEndpoint，只负责 channel 到 Service 的映射和参数校验，
 * 业务逻辑全部委托给对应 Service，Service 本身不再直接依赖 Electron ipcMain。
 */
export { ChatIpc, ChatIpc as ChatIpcAdapter } from './chat/Ipc'
export { ConfigIpc, ConfigIpc as ConfigIpcAdapter } from './config/Ipc'
export type { IpcAdapter, IpcResultRoute } from './ipc/Base'
export { IpcEndpoint as BaseIpcAdapter,IpcEndpoint } from './ipc/Base'
export { KnowledgeIpc, KnowledgeIpc as KnowledgeIpcAdapter } from './knowledge/Ipc'
export { MemoryIpc, MemoryIpc as MemoryIpcAdapter } from './memory/Ipc'
export { ModelIpc, ModelIpc as ModelIpcAdapter } from './model/Ipc'
export { SelfIterationIpc, SelfIterationIpc as SelfIterationIpcAdapter } from './selfIteration/Ipc'
export { SystemIpc, SystemIpc as SystemIpcAdapter } from './system/Ipc'
export { ToolIpc, ToolIpc as ToolIpcAdapter } from './tools/Ipc'
export { WorkbenchIpc, WorkbenchIpc as WorkbenchIpcAdapter } from './workspace/Ipc'
