import type { VelarHookGuideRelayApi } from '@main/adapters/hooks/VelarHookGuideRelay'
import type { VelarHookRuntimeApi } from '@main/adapters/hooks/VelarHookRuntime'
import type { WorkspaceRootServiceApi } from '@main/application/services/WorkspaceRootService'

import type { AgentModelResolverApi, ProviderScriptRegistryPort } from '@velaros-ai/model'

import type { HookBridgeApi } from '../../adapters/hooks/HookBridge'
import type { VelarHookCommandGatewayApi } from '../../adapters/hooks/VelarHookCommandGateway'
import type { VelarHookHttpServerApi } from '../../adapters/hooks/VelarHookHttpServer'
import type { HookTaskDeliveryApi } from '../../adapters/hooks/VelarHookTaskDeliveryRegistry'
import type { WindowManager } from '../../adapters/windows/WindowManager'
import type { ConversationRuntimeApi } from '../../application/runtime/ConversationRuntime'
import type { AssistanceServiceApi } from '../../application/services/AssistanceService'
import type { AttachmentServiceApi } from '../../application/services/AttachmentService'
import type { BrowserPreviewServiceApi } from '../../application/services/BrowserPreviewService'
import type { BrowserServiceApi } from '../../application/services/BrowserService'
import type { ChatService } from '../../application/services/ChatService'
import type { CliServiceApi } from '../../application/services/CliService'
import type { CloudAccountServiceApi } from '../../application/services/CloudAccountService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { DesktopUpdateServiceApi } from '../../application/services/DesktopUpdateService'
import type { HistoryServiceApi } from '../../application/services/HistoryService'
import type { MemoryServiceApi } from '../../application/services/MemoryService'
import type { ModelService } from '../../application/services/ModelService'
import type { ProjectFileBrowserApi } from '../../application/services/ProjectFileBrowser'
import type { ProjectGitStatusReaderApi } from '../../application/services/ProjectGitStatusReader'
import type { RuntimeInspectionApi } from '../../application/services/RuntimeInspectionService'
import type { SessionInspectionApi } from '../../application/services/SessionInspectionService'
import type { SessionSearchServiceApi } from '../../application/services/SessionSearchService'
import type { ShellHostRegistryApi } from '../../application/services/ShellHostRegistry'
import type { ChatFolderRegistryStoreApi } from '../../application/state/ChatFolderRegistryStore'
import type { ChatPayloadStoreApi } from '../../application/state/ChatPayloadStore'
import type { ChatStateStoreApi } from '../../application/state/ChatStateStore'
import type { ProductAnalyticsConsentApi } from '../../application/state/ProductAnalyticsConsent'
import type { StreamRecoveryStoreApi } from '../../application/state/StreamRecoveryStore'

/** IPC 层最终会使用的应用服务集合。 */
interface ServiceBundle {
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
  /** 浏览器空间：站点上下文、受控页面与交给模型的浏览器能力。 */
  browserService: BrowserServiceApi
  /** 画中画观察窗的取帧流。 */
  browserPreviewService: BrowserPreviewServiceApi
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
  /** Velar Hooks 事件总线，供内部 UI 与脚本观察执行链路。 */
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
}

/** 应用层交给 Hook 控制面的桌面动作。 */
interface DesktopActions {
  /** hook 控制面 navigate_page：把主窗口导航到指定 hash 路由并聚焦。 */
  focusMainWindowAtPagePath?: (pagePath: string) => Promise<void>
  /** hook 的 preview：给一个浏览器会话开画中画观察窗。 */
  showBrowserPreviewWindow?: WindowManager['showBrowserPreviewWindow']
  /** 浏览器工作区的会话在后台跑（界面切走了）：给它开画中画，不抢焦点。 */
  showBackgroundBrowserPreview?: WindowManager['showBackgroundBrowserPreview']
  /** 关掉某个浏览器会话的画中画。 */
  closeBrowserPreviewWindow?: WindowManager['closeBrowserPreviewWindow']
}

export type { DesktopActions, ServiceBundle }
