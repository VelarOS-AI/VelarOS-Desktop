import type { MainProcessServiceBundle } from './runtime'
import type { IpcAdapter } from '../ipc'
import {
  ChatIpcAdapter,
  ConfigIpcAdapter,
  KnowledgeIpcAdapter,
  MemoryIpcAdapter,
  ModelIpcAdapter,
  SelfIterationIpcAdapter,
  SystemIpcAdapter,
  ToolIpcAdapter,
  WorkbenchIpcAdapter,
} from '../ipc'

type MainProcessIpcAdapterFactory = (services: MainProcessServiceBundle) => IpcAdapter

interface MainProcessIpcAdapterDefinition {
  id: string
  create: MainProcessIpcAdapterFactory
}

/**
 * 主进程 IPC adapter 注册表。
 *
 * 这里只描述“哪些 adapter 参与注册”和“它们依赖哪个 service”；具体 channel
 * 仍留在各 adapter 内部，避免把窗口/session/流式事件细节塞进一个全局大表。
 */
const MainProcessIpcAdapterDefinitions = [
  {
    id: 'config',
    create: (services): IpcAdapter => new ConfigIpcAdapter(services.configService),
  },
  {
    id: 'chat',
    // TODO[主链路-07]: 聊天主链路的 IPC 入口在 ChatIpcAdapter；后续 chat:send 会从这里进入 ChatService。
    create: (services): IpcAdapter => new ChatIpcAdapter(services.chatService),
  },
  {
    id: 'system',
    create: (services): IpcAdapter => new SystemIpcAdapter(services.systemService),
  },
  {
    id: 'workbench',
    create: (services): IpcAdapter => new WorkbenchIpcAdapter(services.workbenchService),
  },
  {
    id: 'self-iteration',
    create: (services): IpcAdapter => new SelfIterationIpcAdapter(services.selfIterationService),
  },
  {
    id: 'knowledge',
    create: (services): IpcAdapter => new KnowledgeIpcAdapter(services.knowledgeService),
  },
  {
    id: 'memory',
    create: (services): IpcAdapter => new MemoryIpcAdapter(services.memoryService),
  },
  {
    id: 'model',
    create: (services): IpcAdapter => new ModelIpcAdapter(services.modelService),
  },
  {
    id: 'tool',
    create: (services): IpcAdapter => new ToolIpcAdapter(services.toolService),
  },
] as const satisfies readonly MainProcessIpcAdapterDefinition[]

/** 根据服务包创建所有 IPC adapter，注册顺序由上方配置表固定。 */
function createMainProcessIpcAdapters(services: MainProcessServiceBundle): IpcAdapter[] {
  return MainProcessIpcAdapterDefinitions.map((definition) => definition.create(services))
}

export { MainProcessIpcAdapterDefinitions, createMainProcessIpcAdapters }
