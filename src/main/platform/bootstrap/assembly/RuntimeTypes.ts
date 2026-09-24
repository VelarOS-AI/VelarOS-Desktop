import type { BrowserResources } from './browser'
import type { BrowserPreviewServiceApi } from '../../application/services/BrowserPreviewService'
import type { HookBridgeApi } from '../../adapters/hooks/HookBridge'
import type { HookTaskDeliveryApi } from '../../adapters/hooks/VelarHookTaskDeliveryRegistry'
import type { SessionInspectionApi } from '../../application/services/SessionInspectionService'
import type { RuntimeInspectionApi } from '../../application/services/RuntimeInspectionService'
import type { EngineChatServiceApi } from '@agent-engines/main/chat/EngineChatService'
import type { AssistanceServiceApi } from '../../application/services/AssistanceService'
import type { ChatStateStoreApi } from '../../application/state/ChatStateStore'
import type { ChatFolderRegistryStoreApi } from '../../application/state/ChatFolderRegistryStore'
import type { ChatPayloadStoreApi } from '../../application/state/ChatPayloadStore'
import type { SessionSearchServiceApi } from '../../application/services/SessionSearchService'
import type { HistoryServiceApi } from '../../application/services/HistoryService'
import type { StreamRecoveryStoreApi } from '../../application/state/StreamRecoveryStore'
import type { WorkspaceRootServiceApi } from '@main/platform/application/services/WorkspaceRootService'
import type { CommandOutputStoreApi } from '../../application/state/CommandOutputStore'
import type { CliServiceApi } from '../../application/services/CliService'
import type { ConversationRuntimeApi } from '../../application/runtime/ConversationRuntime'
import type { EngineSessionLedger, EngineSessionService } from '@agent-engines/main/runtime'
import type { SessionMemoryCaptureStore } from '@mods/memory/main/storage/SessionMemoryCaptureStore'
import type {
  ProjectKernelRegistry,
  WorkspaceAgentSignalsCoordinator,
  WorkspaceCollaborationCoordinator,
  WorkspaceDomainService,
} from '@mods/project/main/domain'
import type { ProjectDiscoveryService } from '@mods/project/main/project/ProjectDiscovery'
import type { ProjectSurfaceService } from '@mods/project/main/project/Service'
import type { ProjectSandboxService, ProjectWritebackCoordinator } from '@mods/project/main/sandbox'
import type { WorkspaceRunAttribution } from '@mods/project/main/snapshot/WorkspaceRunAttribution'
import type { SystemDomainService } from '@mods/system/main/domain/Service'
import type { SkillFileStore } from '@velaros-ai/agent'
import type { KernelModuleDefinition } from '@velaros-ai/kernel/contracts/abi'
import type { MemoryDomain } from '@velaros-ai/memory'
import type { MemoryService } from '@velaros-ai/memory/adapter-kernel'
import type { AgentModelResolverApi, ProviderScriptRegistryPort } from '@velaros-ai/model'

import type { DesktopModMainContribution } from '../../../../mods/mainRegistry'
import type { CloudAccountServiceApi } from '../../application/services/CloudAccountService'
import type { ProductAnalyticsConsentApi } from '../../application/state/ProductAnalyticsConsent'
import type { BundledSkillProvider } from '../../../agent/skills/BundledSkillProvider'
import type { ModSkillProvider } from '../../../agent/skills/ModSkillProvider'
import type { ChatService } from '../../application/services/ChatService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { AttachmentServiceApi } from '../../application/services/AttachmentService'
import type { DesktopBrowserService } from '@mods/browser/main/DesktopBrowserService'
import type { ProjectGitService } from '@mods/project/main/project/ProjectGitService'
import type { VelarHookCommandGatewayApi } from '../../adapters/hooks/VelarHookCommandGateway'
import type { VelarHookGuideRelayApi } from '@main/platform/adapters/hooks/VelarHookGuideRelay'
import type { VelarHookHttpServerApi } from '../../adapters/hooks/VelarHookHttpServer'
import type { VelarHookRuntimeApi } from '@main/platform/adapters/hooks/VelarHookRuntime'
import type { DesktopAgentModRuntime } from '../../../kernel/AgentModRuntime'
import type { ModCapabilityBrokerPorts } from '../../../kernel/ModCapabilityBroker'
import type { ModMarketClient } from '../../../kernel/ModMarketClient'
import type { DesktopModService } from '../../../kernel/ModService'
import type { OfficialModMarketClient } from '../../../kernel/OfficialModMarketClient'
import type { ModelService } from '../../application/services/ModelService'
import type { AppResourcePluginInstallerApi } from '../../infrastructure/resources/AppResourcePluginInstaller'
import type { AppResourcePluginServiceApi } from '../../infrastructure/resources/AppResourcePluginService'
import type { DesktopKernelStateBackend } from '../../infrastructure/storage/DesktopKernelStateBackend'
import type { DesktopModPermissionGrantStore } from '../../../kernel/storage/ModPermissionGrantStore'
import type { WhisperTranscriptionServiceApi } from '../../application/services/WhisperTranscriptionService'
import type { ToolBootstrap } from '../../../tools/ToolBootstrap'
import type { DesktopUpdateServiceApi } from '../../application/services/DesktopUpdateService'

import type { DesktopMemoryStoreAssembly } from './memory'

/** IPC 层最终会使用的应用服务集合。 */
interface ServiceBundle {
  browserResources: BrowserResources
  browserPreviewService: BrowserPreviewServiceApi
  engineChatService: EngineChatServiceApi
  sessionInspection: SessionInspectionApi
  runtimeInspection: RuntimeInspectionApi
  assistanceService: AssistanceServiceApi
  historyService: HistoryServiceApi
  chatStateStore: ChatStateStoreApi
  chatFolderRegistryStore: ChatFolderRegistryStoreApi
  chatPayloadStore: ChatPayloadStoreApi
  sessionSearchService: SessionSearchServiceApi
  /** 原生短命令的取消与关闭回执。 */
  cliService: CliServiceApi
  commandOutputStore: CommandOutputStoreApi
  streamRecoveryStore: StreamRecoveryStoreApi
  workspaceRootService: WorkspaceRootServiceApi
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
  cloudAccountService: CloudAccountServiceApi
  /** 产品改进选择的订阅、同步与退出回执。 */
  productAnalyticsConsent: ProductAnalyticsConsentApi
  /** Desktop 新版本检查、后台下载与退出安装状态机。 */
  desktopUpdateService: DesktopUpdateServiceApi
  /** 配置读写与运行时配置快照。 */
  configService: ConfigServiceApi
  /** 进程唯一 Provider Script 传输注册表；能力 Mod 只能经标准 service contribution 取得。 */
  providerScriptRegistry: ProviderScriptRegistryPort
  /** 聊天入口服务，负责把 renderer 请求交给执行协调器。 */
  chatService: ChatService
  /** 主聊天运行由应用生命周期独立管理。 */
  conversationRuntime: ConversationRuntimeApi
  /** 产品共享模型解析服务。 */
  modelResolver: AgentModelResolverApi
  /** 外部引擎 turn WAL 的进程级唯一账本。 */
  engineSessionLedger: EngineSessionLedger
  /** 外部引擎 driver、互斥、审批与恢复的进程级唯一 owner。 */
  engineSessionService: EngineSessionService
  /** Velar Hooks 事件总线，供内部 UI、脚本和 Codex adapter 观察执行链路。 */
  hookBridge: HookBridgeApi
  hookTaskDelivery: HookTaskDeliveryApi
  velarHookRuntime: VelarHookRuntimeApi
  /** Velar Hooks 命令网关，所有外部指令都回到正式 chat/kernel 入口。 */
  velarHookCommandGateway: VelarHookCommandGatewayApi
  /** 本机 loopback 调试/联动入口。 */
  velarHookHttpServer: VelarHookHttpServerApi
  /** 动态引导气泡的应答中继（guide_op wait_result 的挂起点）。 */
  velarHookGuideRelay: VelarHookGuideRelayApi
  /** 系统能力门面：项目发现、路径打开、浏览器、Git 等。 */
  attachmentService: AttachmentServiceApi
  systemDomainService: SystemDomainService
  workspaceDomainService: WorkspaceDomainService
  projectDiscoveryService: ProjectDiscoveryService
  browserService: DesktopBrowserService
  projectGitService: ProjectGitService
  /** 聊天页的只读项目侧栏与命令台。 */
  projectSurfaceService: ProjectSurfaceService
  /** 记忆库 mutation/query/maintenance。 */
  memoryService: Nullable<MemoryService>
  /** 记忆后端的分层装配读数（跑在哪个后端上 / 在册后端 / 派生索引状态与重建）。 */
  memoryStore: DesktopMemoryStoreAssembly
  /** 逐会话的「自动记忆」覆盖账本（表里没有 = 跟随全局采集开关）。 */
  sessionMemoryCaptureStore: SessionMemoryCaptureStore
  /** 模型供应商配置与校验。 */
  modelService: ModelService
  /** 旧 Mod 投影仍使用的工具注册表初始化。 */
  toolBootstrap: ToolBootstrap
  /** 文件式技能仓库（storage/skills）。 */
  skillFileStore: SkillFileStore
  /** mod 技能供应方（激活 mod 的 `skills` 轴贡献；与文件式技能同库）。 */
  modSkillProvider: ModSkillProvider
  /** 随包内置技能供应方（`resources/skills/` 随应用发布；同库第三条来源，优先级最低）。 */
  bundledSkillProvider: BundledSkillProvider
  /** 技能市场客户端（同上，area='skill'）。 */
  skillMarketClient: ModMarketClient
  /** 应用托管资源插件下载安装器。 */
  appResourcePluginInstaller: AppResourcePluginInstallerApi
  /** 应用托管资源插件状态目录。 */
  appResourcePluginService: AppResourcePluginServiceApi
  /** 可选 Whisper 资源插件的本地语音转写服务。 */
  whisperTranscriptionService: WhisperTranscriptionServiceApi
}

/** 工作区 runtime：所有文件、命令、Git、项目扫描都依赖这里的 session/root 上下文。 */
interface WorkspaceRuntime {
  workspaceRootService: WorkspaceRootServiceApi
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

export type { MemoryRuntime, ServiceBundle, SystemRuntime, WorkspaceRuntime }
