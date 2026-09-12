import type { TaskApprovalRecord } from '@velaros-ai/agent/protocol'
import type { EngineSessionLedger, EngineSessionService } from '@agent-engines/main/runtime'
import type { FlaggedTaskService } from '@mods/flagged-tasks/main'
import type { SessionMemoryCaptureStore } from '@mods/memory/main/storage/SessionMemoryCaptureStore'
import type {
  ProjectKernelRegistry,
  WorkspaceAgentSignalsCoordinator,
  WorkspaceCollaborationCoordinator,
  WorkspaceDomainService,
  WorkspaceRootService,
} from '@mods/project/main/domain'
import type { ProjectDiscoveryService } from '@mods/project/main/project/ProjectDiscovery'
import type { ProjectSurfaceService } from '@mods/project/main/project/Service'
import type { ProjectSandboxService, ProjectWritebackCoordinator } from '@mods/project/main/sandbox'
import type { WorkspaceRunAttribution } from '@mods/project/main/snapshot/WorkspaceRunAttribution'
import type { ScheduledTaskService } from '@mods/scheduled-tasks/main/runtime/ScheduledTaskService'
import type { SystemDomainService } from '@mods/system/main/domain/Service'
import type { ExternalAgentBridgeService } from '@plugins/chatgpt/main/runtime/ExternalAgentBridgeService'
import type {
  ExecutionSpanScopeFactory,
  KernelBackgroundJobManager,
  PrimaryAgentProfile,
  PromptRegistry,
  SkillFileStore,
  SubAgentDispatcher,
  WriteLeaseCoordinator,
} from '@velaros-ai/agent'
import type { ExecutionService } from '@velaros-ai/agent'
import type { SoloExecutionService } from '@velaros-ai/agent'
import type { ElectronBrowserRuntime } from '@velaros-ai/browser/runtime'
import type { ComputerSidecarManager } from '@velaros-ai/computer/runtime'
import type { KernelModuleDefinition } from '@velaros-ai/kernel/contracts/abi'
import type { MemoryDomain } from '@velaros-ai/memory'
import type { MemoryService } from '@velaros-ai/memory/adapter-kernel'
import type { MemoryStoreBackend } from '@velaros-ai/memory/backend'
import type { KnowledgeDomain, KnowledgeVectors } from '@velaros-ai/memory/knowledge'
import type { AgentModelResolver, ProviderScriptRegistryPort } from '@velaros-ai/model'

import type { DesktopModMainContribution } from '../../mods/mainRegistry'
import type { CloudAccountService } from '../account/CloudAccountService'
import type { ToolContextBuilder } from '../agent/context/ToolContext'
import type { CustomAgentFileStore } from '../agent/custom-agents/CustomAgentFileStore'
import type { BundledSkillProvider } from '../agent/skills/BundledSkillProvider'
import type { ModSkillProvider } from '../agent/skills/ModSkillProvider'
import type { ModSubAgentTypeProvider } from '../agent/sub-agents/ModSubAgentTypeProvider'
import type { ChatService } from '../chat/Service'
import type { ConfigService } from '../config/Service'
import type { DesktopSpaceService } from '../desktop/DesktopSpaceService'
import type { VelarHookCommandGateway } from '../hooks/VelarHookCommandGateway'
import type { VelarHookGuideRelay } from '../hooks/VelarHookGuideRelay'
import type { VelarHookHttpServer } from '../hooks/VelarHookHttpServer'
import type { VelarHookRuntime } from '../hooks/VelarHookRuntime'
import type { DesktopAgentModRuntime } from '../kernel/AgentModRuntime'
import type { ModCapabilityBrokerPorts } from '../kernel/ModCapabilityBroker'
import type { ModMarketClient } from '../kernel/ModMarketClient'
import type { DesktopModService } from '../kernel/ModService'
import type { OfficialModMarketClient } from '../kernel/OfficialModMarketClient'
import type { KnowledgeService } from '../knowledge/Service'
import type { ExecutionChatConfigResolver } from '../model/ExecutionChatConfig'
import type { ModelService } from '../model/Service'
import type { AppResourcePluginInstaller } from '../resources/AppResourcePluginInstaller'
import type { AppResourcePluginService } from '../resources/AppResourcePluginService'
import type { DesktopKernelStateBackend } from '../storage/kernel/DesktopKernelStateBackend'
import type { DesktopModPermissionGrantStore } from '../storage/kernel/ModPermissionGrantStore'
import type { WhisperTranscriptionService } from '../storage/speech/WhisperTranscriptionService'
import type { ToolService } from '../tools/Service'
import type { DesktopUpdateService } from '../updates/DesktopUpdateService'

import type { DesktopMemoryStoreAssembly } from './composition/memory'

/** IPC 层最终会使用的应用服务集合。 */
interface ServiceBundle {
  /** 进程内 Kernel：能力模块 host 的生命周期（组装期注册 → warmup 期 start）。 */
  kernelRuntime: {
    registerModule(module: KernelModuleDefinition): void
    start(): Promise<void>
    dispose(): Promise<void>
  }
  /** Kernel module 私有状态的 Desktop 持久化适配；必须在 Kernel 停止后关闭连接。 */
  kernelStateBackend: DesktopKernelStateBackend
  /** 本次发行实际交付的官方 Mod main 注册面；与 pack selection 同源裁剪。 */
  modMainContributions: readonly DesktopModMainContribution[]
  /** mod 门面：本地 pack 管理 + Agent 轴装载报告。 */
  modService: DesktopModService
  /** 不随包的官方功能 Mod 远端目录与下载入口。 */
  officialModMarketClient: OfficialModMarketClient
  /** 壳 UI 贡献的能力调用端口束（Ring 0 permission broker 的那条唯一出口）。 */
  modCapabilityBroker: ModCapabilityBrokerPorts
  /** Ring 0 权限授权账本：per-mod × per-权限位，设置页的查看/撤销入口读写它。 */
  modPermissionGrantStore: DesktopModPermissionGrantStore
  /** Agent 领域 mod 装载器（两级注册机第二级的宿主侧）。 */
  agentModRuntime: DesktopAgentModRuntime
  /** VelarOS Cloud 登录、授权、兑换与反馈。 */
  cloudAccountService: CloudAccountService
  /** Desktop 新版本检查、后台下载与退出安装状态机。 */
  desktopUpdateService: DesktopUpdateService
  /** 配置读写与运行时配置快照。 */
  configService: ConfigService
  /** 进程唯一 Provider Script 传输注册表；能力 Mod 只能经标准 service contribution 取得。 */
  providerScriptRegistry: ProviderScriptRegistryPort
  /** 聊天入口服务，负责把 renderer 请求交给执行协调器。 */
  chatService: ChatService
  /** 外部引擎 turn WAL 的进程级唯一账本。 */
  engineSessionLedger: EngineSessionLedger
  /** 外部引擎 driver、互斥、审批与恢复的进程级唯一 owner。 */
  engineSessionService: EngineSessionService
  /** 外部网页模型与本地工作区之间的 loopback 扩展桥。 */
  externalAgentBridgeService: ExternalAgentBridgeService
  /** Velar Hooks 事件总线，供内部 UI、脚本和 Codex adapter 观察执行链路。 */
  velarHookRuntime: VelarHookRuntime
  /** Velar Hooks 命令网关，所有外部指令都回到正式 chat/kernel 入口。 */
  velarHookCommandGateway: VelarHookCommandGateway
  /** 本机 loopback 调试/联动入口。 */
  velarHookHttpServer: VelarHookHttpServer
  /** 动态引导气泡的应答中继（guide_op wait_result 的挂起点）。 */
  velarHookGuideRelay: VelarHookGuideRelay
  /** 系统能力门面：项目发现、路径打开、浏览器、Git 等。 */
  desktopSpaceService: DesktopSpaceService
  /** 聊天页的只读项目侧栏与命令台。 */
  projectSurfaceService: ProjectSurfaceService
  /** 项目知识库 ingestion/query/maintenance。 */
  knowledgeService: KnowledgeService
  /** 记忆库 mutation/query/maintenance。 */
  memoryService: Nullable<MemoryService>
  /** 记忆后端的分层装配读数（跑在哪个后端上 / 在册后端 / 派生索引状态与重建）。 */
  memoryStore: DesktopMemoryStoreAssembly
  /** 逐会话的「自动记忆」覆盖账本（表里没有 = 跟随全局采集开关）。 */
  sessionMemoryCaptureStore: SessionMemoryCaptureStore
  /** 模型供应商配置与校验。 */
  modelService: ModelService
  /** 定时任务 CRUD、调度 tick 和立即运行。 */
  scheduledTaskService: Nullable<ScheduledTaskService>
  /** 建议任务卡账本与采纳执行（task:flag 工具的服务端 Host 端口）。 */
  flaggedTaskService: FlaggedTaskService
  /** 工具注册、目录和启用状态。 */
  toolService: ToolService
  /** 文件式技能仓库（storage/skills）。 */
  skillFileStore: SkillFileStore
  /** mod 技能供应方（激活 mod 的 `skills` 轴贡献；与文件式技能同库）。 */
  modSkillProvider: ModSkillProvider
  /** 随包内置技能供应方（`resources/skills/` 随应用发布；同库第三条来源，优先级最低）。 */
  bundledSkillProvider: BundledSkillProvider
  /** 文件式自定义子智能体仓库（storage/agents）。 */
  customAgentFileStore: CustomAgentFileStore
  /** mod 子 agent 类型供应方（激活 mod 的 `subAgentTypes` 轴贡献；与文件式自定义 agent 同一张表）。 */
  modSubAgentTypeProvider: ModSubAgentTypeProvider
  /**
   * 自定义 agent 市场客户端（远端 manifest → 下载 → **交唯一安装器落盘**）。
   *
   * 与技能市场是同一个类的两个实例：收敛的是机制（一格式 / 一安装器 / 一生命周期），
   * 不是用户心智——两个领域各有自己的设置页。
   */
  customAgentMarketClient: ModMarketClient
  /** 技能市场客户端（同上，area='skill'）。 */
  skillMarketClient: ModMarketClient
  /** 应用托管资源插件下载安装器。 */
  appResourcePluginInstaller: AppResourcePluginInstaller
  /** 应用托管资源插件状态目录。 */
  appResourcePluginService: AppResourcePluginService
  /** 可选 Whisper 资源插件的本地语音转写服务。 */
  whisperTranscriptionService: WhisperTranscriptionService
  /** Agent 执行入口；需要在进程退出前 flush 节流持久化。 */
  executionService: ExecutionService
  /** 执行 runtime：窗口关闭只清会话，主进程退出才永久释放。 */
  executionRuntime: Pick<
    ExecutionRuntime,
    'browserRuntime' | 'agentModelResolver' | 'contextHelper' | 'dispose'
  >
}

/** 工作区 runtime：所有文件、命令、Git、项目扫描都依赖这里的 session/root 上下文。 */
interface WorkspaceRuntime {
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
  workspaceKernelRegistry: ProjectKernelRegistry
  workspaceAgentSignals: WorkspaceAgentSignalsCoordinator
  workspaceCollaborationCoordinator: WorkspaceCollaborationCoordinator
  /** 每轮改动的归属账本：「本轮改动」与回溯只认 Agent 的改动。 */
  workspaceRunAttribution: WorkspaceRunAttribution
  workspaceSandboxService: ProjectSandboxService
  workspaceWritebackCoordinator: ProjectWritebackCoordinator
  projectDiscoveryService: ProjectDiscoveryService
}

/** 系统 runtime：聚合 OS 进程、端口、路径与宿主能力。 */
interface SystemRuntime {
  systemDomainService: SystemDomainService
}

/** 记忆 runtime：统一 Evidence -> Meaning -> Identity -> Tree 内核。 */
interface MemoryRuntime {
  memoryDomainService: MemoryDomain
}

/**
 * 记忆 runtime + **本次装配选中的权威后端**。
 *
 * 装配期才知道权威层是谁（`storeBackends` 优先序单选），因此它不能进 {@link MemoryRuntime}
 * ——那是启动早期就造好的树领域服务。凡是要给模型建工具上下文的装配件收这个类型：记忆工具
 * （memory:save / memory:search / memory:get / memory:archive）必须落在与自动采集**同一个**
 * 权威层上，否则「模型记下的」和「自动记住的」会各写各的，谁也召回不到谁。
 */
interface ResolvedMemoryRuntime extends MemoryRuntime {
  memoryStoreBackend: MemoryStoreBackend
  isSessionMemoryReadAllowed?: (sessionId: string) => boolean
  isSessionMemoryWriteAllowed?: (sessionId: string) => boolean
}

/** 知识 runtime：项目文档/代码片段索引与向量库。 */
interface KnowledgeRuntime {
  knowledgeDomainService: KnowledgeDomain
  knowledgeVectors: KnowledgeVectors
}

/** Agent 执行 runtime：聊天执行、子 Agent 派发和内嵌浏览器会话。 */
interface ExecutionRuntime {
  taskApprovals: {
    subscribeTaskApprovals(listener: (sessionId: string) => void): () => void
    getTaskApprovalRecords(sessionId: string): TaskApprovalRecord[]
    revokeTaskApproval(sessionId: string, id: string): boolean
  }
  executionService: ExecutionService
  soloExecutionService: SoloExecutionService
  /** Shared execution observation sink used by built-in and external executors. */
  executionSpanScopeFactory: ExecutionSpanScopeFactory
  /** 提示词段注册表（ContextBuilder 的那一份）；mod 装载后往里追加声明段。 */
  promptRegistry: PromptRegistry
  subAgentDispatcher: SubAgentDispatcher
  writeLeaseCoordinator: WriteLeaseCoordinator
  contextHelper: ToolContextBuilder
  agentModelResolver: AgentModelResolver
  resolveExecutionChatConfig: ExecutionChatConfigResolver
  primaryAgentProfile: PrimaryAgentProfile
  computerRuntime: ComputerSidecarManager
  browserRuntime: ElectronBrowserRuntime
  backgroundJobManager: KernelBackgroundJobManager
  dispose: () => void
}

export type {
  ExecutionRuntime,
  KnowledgeRuntime,
  MemoryRuntime,
  ResolvedMemoryRuntime,
  ServiceBundle,
  SystemRuntime,
  WorkspaceRuntime,
}
