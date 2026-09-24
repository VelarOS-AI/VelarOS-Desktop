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
import type { CliServiceApi } from '../../application/services/CliService'
import type { ShellHostRegistryApi } from '../../application/services/ShellHostRegistry'
import type { MemoryServiceApi } from '../../application/services/MemoryService'
import type { ConversationRuntimeApi } from '../../application/runtime/ConversationRuntime'
import type { EngineSessionLedger, EngineSessionService } from '@agent-engines/main/runtime'
import type { AgentModelResolverApi, ProviderScriptRegistryPort } from '@velaros-ai/model'

import type { CloudAccountServiceApi } from '../../application/services/CloudAccountService'
import type { ProductAnalyticsConsentApi } from '../../application/state/ProductAnalyticsConsent'
import type { ChatService } from '../../application/services/ChatService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { AttachmentServiceApi } from '../../application/services/AttachmentService'
import type { ProjectFileBrowserApi } from '../../application/services/ProjectFileBrowser'
import type { ProjectGitStatusReaderApi } from '../../application/services/ProjectGitStatusReader'
import type { VelarHookCommandGatewayApi } from '../../adapters/hooks/VelarHookCommandGateway'
import type { VelarHookGuideRelayApi } from '@main/platform/adapters/hooks/VelarHookGuideRelay'
import type { VelarHookHttpServerApi } from '../../adapters/hooks/VelarHookHttpServer'
import type { VelarHookRuntimeApi } from '@main/platform/adapters/hooks/VelarHookRuntime'
import type { ModelService } from '../../application/services/ModelService'
import type { AppResourcePluginInstallerApi } from '../../infrastructure/resources/AppResourcePluginInstaller'
import type { AppResourcePluginServiceApi } from '../../infrastructure/resources/AppResourcePluginService'
import type { WhisperTranscriptionServiceApi } from '../../application/services/WhisperTranscriptionService'
import type { DesktopUpdateServiceApi } from '../../application/services/DesktopUpdateService'

/** IPC 层最终会使用的应用服务集合。 */
interface ServiceBundle {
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
  /** 应用共用的本机 shell 宿主与它们的后台任务。 */
  shellHosts: ShellHostRegistryApi
  /** 长期记忆库：每轮按会话的作用域接进运行，设置页浏览与删除。 */
  memoryService: MemoryServiceApi
  streamRecoveryStore: StreamRecoveryStoreApi
  workspaceRootService: WorkspaceRootServiceApi
  /** VelarOS Cloud 登录、授权、兑换与反馈。 */
  cloudAccountService: CloudAccountServiceApi
  /** 产品改进选择的订阅、同步与退出回执。 */
  productAnalyticsConsent: ProductAnalyticsConsentApi
  /** Desktop 新版本检查、后台下载与退出安装状态机。 */
  desktopUpdateService: DesktopUpdateServiceApi
  /** 配置读写与运行时配置快照。 */
  configService: ConfigServiceApi
  /** 进程唯一 Provider Script 传输注册表。 */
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
  /** Velar Hooks 命令网关，所有外部指令都回到正式 chat 入口。 */
  velarHookCommandGateway: VelarHookCommandGatewayApi
  /** 本机 loopback 调试/联动入口。 */
  velarHookHttpServer: VelarHookHttpServerApi
  /** 动态引导气泡的应答中继（guide_op wait_result 的挂起点）。 */
  velarHookGuideRelay: VelarHookGuideRelayApi
  attachmentService: AttachmentServiceApi
  /** 项目侧栏的只读文件树、预览与搜索。 */
  projectFileBrowser: ProjectFileBrowserApi
  /** 项目文件树的 Git 状态装饰。 */
  projectGitStatusReader: ProjectGitStatusReaderApi
  /** 模型供应商配置与校验。 */
  modelService: ModelService
  /** 应用托管资源插件下载安装器。 */
  appResourcePluginInstaller: AppResourcePluginInstallerApi
  /** 应用托管资源插件状态目录。 */
  appResourcePluginService: AppResourcePluginServiceApi
  /** 可选 Whisper 资源插件的本地语音转写服务。 */
  whisperTranscriptionService: WhisperTranscriptionServiceApi
}

/** 应用层交给 Hook 控制面的桌面动作。 */
interface DesktopActions {
  /** hook 控制面 navigate_page：把主窗口导航到指定 hash 路由并聚焦。 */
  focusMainWindowAtPagePath?: (pagePath: string) => Promise<void>
}

export type { DesktopActions, ServiceBundle }
