import { CloudAccountIpc } from '../account/Ipc'
import { CustomAgentIpc } from '../agent/custom-agents/Ipc'
import { AgentEngineIpc } from '../agent/engines/Ipc'
import { FlaggedTaskIpc } from '../agent/FlaggedTaskIpc'
import { SkillIpc } from '../agent/skills/Ipc'
import { ChatIpc } from '../chat/Ipc'
import { ConfigIpc } from '../config/Ipc'
import { DesktopIpc } from '../desktop/Ipc'
import { ExternalAgentBridgeIpc } from '../external-agent/Ipc'
import { GameIpc } from '../game/Ipc'
import { VelarHooksIpc } from '../hooks/Ipc'
import type { IpcAdapter } from '../ipc/Base'
import { KnowledgeIpc } from '../knowledge/Ipc'
import { MemoryIpc } from '../memory/Ipc'
import { ModelIpc } from '../model/Ipc'
import { RealtimeAudioIpc } from '../realtimeAudio/Ipc'
import { SchedulerIpc } from '../scheduler/Ipc'
import { ScheduleRuleGenerator } from '../scheduler/ScheduleRuleGenerator'
import { ToolIpc } from '../tools/Ipc'
import { DesktopUpdateIpc } from '../updates/Ipc'
import { ProjectSurfaceIpc } from '../workspace/Ipc'

import type { ServiceBundle } from './RuntimeTypes'

type IpcFactory = (services: ServiceBundle) => IpcAdapter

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
    id: 'agent-engine',
    create: (services): IpcAdapter =>
      new AgentEngineIpc(
        services.engineSessionService,
        () => services.configService.systemConfig.advancedRuntime.agentEnginesEnabled
      ),
  },
  {
    id: 'external-agent',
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
    id: 'game',
    create: (services): IpcAdapter => new GameIpc(services.executionRuntime.contextHelper),
  },
  {
    id: 'system',
    create: (services): IpcAdapter =>
      new DesktopIpc(
        services.desktopSpaceService,
        services.appResourcePluginService,
        services.appResourcePluginInstaller,
        services.configService,
        services.whisperTranscriptionService,
        services.modService,
        services.modCapabilityBroker
      ),
  },
  {
    id: 'project-surface',
    create: (services): IpcAdapter => new ProjectSurfaceIpc(services.projectSurfaceService),
  },
  {
    id: 'knowledge',
    create: (services): IpcAdapter => new KnowledgeIpc(services.knowledgeService),
  },
  {
    id: 'memory-tree',
    create: (services): IpcAdapter =>
      new MemoryIpc(
        services.memoryService,
        services.memoryStore,
        services.sessionMemoryCaptureStore,
        services.configService
      ),
  },
  {
    id: 'model',
    create: (services): IpcAdapter => new ModelIpc(services.modelService),
  },
  {
    id: 'realtime-audio',
    create: (services): IpcAdapter => new RealtimeAudioIpc(services.realtimeAudioService),
  },
  {
    id: 'scheduler',
    create: (services): IpcAdapter =>
      new SchedulerIpc(
        services.scheduledTaskService,
        new ScheduleRuleGenerator(services.configService, {
          modelResolver: services.executionRuntime.agentModelResolver,
        })
      ),
  },
  {
    id: 'flagged-task',
    create: (services): IpcAdapter => new FlaggedTaskIpc(services.flaggedTaskService),
  },
  {
    id: 'tool',
    create: (services): IpcAdapter => new ToolIpc(services.toolService),
  },
] as const satisfies readonly IpcDefinition[]

/** 根据服务包创建所有 IPC adapter，注册顺序由上方配置表固定。 */
function createIpcAdapters(services: ServiceBundle): IpcAdapter[] {
  return IpcDefinitions.map((definition) => definition.create(services))
}

export { createIpcAdapters, IpcDefinitions }
