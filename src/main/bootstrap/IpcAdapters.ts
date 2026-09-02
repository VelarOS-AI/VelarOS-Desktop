import {
  BundledDesktopModMainTrustPolicy,
  createDesktopModMainIpcAdapters,
} from '../../mods/mainRegistry'
import { AgentEngineIpc } from '@agent-engines/main/runtime/Ipc'
import { findAgentEnginePluginContribution } from '@agent-engines/shared/pluginContributions'
import { ExternalAgentBridgeIpc } from '@plugins/chatgpt/main/runtime/Ipc'
import { CloudAccountIpc } from '../account/Ipc'
import { CustomAgentIpc } from '../agent/custom-agents/Ipc'
import { SkillIpc } from '../agent/skills/Ipc'
import { ChatIpc } from '../chat/Ipc'
import { ConfigIpc } from '../config/Ipc'
import { VelarHooksIpc } from '../hooks/Ipc'
import type { IpcAdapter } from '../ipc/Base'
import { KnowledgeIpc } from '../knowledge/Ipc'
import { ModelIpc } from '../model/Ipc'
import { ToolIpc } from '../tools/Ipc'
import { DesktopUpdateIpc } from '../updates/Ipc'

import type { ServiceBundle } from './RuntimeTypes'

type IpcFactory = (services: ServiceBundle) => Nullable<IpcAdapter>

interface IpcDefinition {
  id: string
  create: IpcFactory
}

/**
 * 主进程 IPC adapter 注册表。
 *
 * 这里只描述“哪些 adapter 参与注册”和“它们依赖哪个 service”；具体 channel
 * 仍留在各 adapter 内部，避免把窗口/session/流式事件细节塞进一个全局大表。
 */
const IpcDefinitions = [
  {
    id: 'desktop-update',
    create: (services): IpcAdapter => new DesktopUpdateIpc(services.desktopUpdateService),
  },
  {
    id: 'account',
    create: (services): IpcAdapter => new CloudAccountIpc(services.cloudAccountService),
  },
  {
    id: 'config',
    create: (services): IpcAdapter => new ConfigIpc(services.configService),
  },
  {
    id: 'chat',
    // TODO[主链路-07]: 聊天主链路的 IPC 入口在 ChatIpc；后续 chat:send 会从这里进入 ChatService。
    create: (services): IpcAdapter => new ChatIpc(services.chatService),
  },
  {
    id: 'agent-engines',
    create: (services): IpcAdapter =>
      new AgentEngineIpc(services.engineSessionService, (engineId) => {
        const contribution = findAgentEnginePluginContribution(engineId)
        if (!contribution) return false
        return services.appResourcePluginService
          .listCatalog()
          .plugins.some(
            (plugin) => plugin.id === contribution.pluginId && plugin.status === 'available'
          )
      }),
  },
  {
    id: 'chatgpt-plugin',
    create: (services): IpcAdapter =>
      new ExternalAgentBridgeIpc(services.externalAgentBridgeService),
  },
  {
    id: 'velar-hooks',
    create: (services): IpcAdapter =>
      new VelarHooksIpc(
        services.velarHookRuntime,
        services.velarHookCommandGateway,
        services.velarHookGuideRelay
      ),
  },
  {
    id: 'skill',
    create: (services): IpcAdapter =>
      new SkillIpc(
        services.skillFileStore,
        services.skillMarketClient,
        services.modSkillProvider,
        services.bundledSkillProvider
      ),
  },
  {
    id: 'custom-agent',
    create: (services): IpcAdapter =>
      new CustomAgentIpc(
        services.customAgentFileStore,
        services.customAgentMarketClient,
        services.modSubAgentTypeProvider
      ),
  },
  {
    id: 'knowledge',
    create: (services): IpcAdapter => new KnowledgeIpc(services.knowledgeService),
  },
  {
    id: 'model',
    create: (services): IpcAdapter => new ModelIpc(services.modelService),
  },
  {
    id: 'tool',
    create: (services): IpcAdapter => new ToolIpc(services.toolService),
  },
] as const satisfies readonly IpcDefinition[]

/** 根据服务包创建所有 IPC adapter，注册顺序由上方配置表固定。 */
function createIpcAdapters(services: ServiceBundle): IpcAdapter[] {
  const hostAdapters = IpcDefinitions.flatMap((definition) => {
    const adapter = definition.create(services)
    return adapter ? [adapter] : []
  })
  const modAdapters = createDesktopModMainIpcAdapters({
    contributions: services.modMainContributions,
    services,
    trustPolicy: BundledDesktopModMainTrustPolicy,
  })
  return [...hostAdapters, ...modAdapters]
}

export { createIpcAdapters }
