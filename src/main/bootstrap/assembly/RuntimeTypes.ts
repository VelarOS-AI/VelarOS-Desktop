import type { VelarHookGuideRelayApi } from '@main/adapters/hooks/VelarHookGuideRelay'
import type { WorkspaceRootServiceApi } from '@main/application/services/WorkspaceRootService'

import type { HookBridgeApi } from '../../adapters/hooks/HookBridge'
import type { VelarHookHttpServerApi } from '../../adapters/hooks/VelarHookHttpServer'
import type { HookTaskDeliveryApi } from '../../adapters/hooks/VelarHookTaskDeliveryRegistry'
import type { PublicApiServer } from '../../adapters/publicApi/PublicApiServer'
import type { BuiltinFeatureAccess } from '../../application/runtime/BuiltinFeatureAccess'
import type { ConversationRuntimeApi } from '../../application/runtime/ConversationRuntime'
import type { AssistanceServiceApi } from '../../application/services/AssistanceService'
import type { AttachmentServiceApi } from '../../application/services/AttachmentService'
import type { BrowserFeature } from '../../application/services/BrowserFeature'
import type { BrowserSessionPagesApi } from '../../application/services/BrowserService'
import type { ChatService } from '../../application/services/ChatService'
import type { CliServiceApi } from '../../application/services/CliService'
import type { CloudAccountServiceApi } from '../../application/services/CloudAccountService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { DesktopUpdateServiceApi } from '../../application/services/DesktopUpdateService'
import type { FeatureService } from '../../application/services/FeatureService'
import type { HistoryServiceApi } from '../../application/services/HistoryService'
import type { MemoryServiceApi } from '../../application/services/MemoryService'
import type { ModelService } from '../../application/services/ModelService'
import type { PeopleServiceApi } from '../../application/services/PeopleService'
import type { ProjectFileBrowserApi } from '../../application/services/ProjectFileBrowser'
import type { ProjectGitStatusReaderApi } from '../../application/services/ProjectGitStatusReader'
import type { RuntimeInspectionApi } from '../../application/services/RuntimeInspectionService'
import type { ScheduledTaskService } from '../../application/services/ScheduledTaskService'
import type { SessionSearchServiceApi } from '../../application/services/SessionSearchService'
import type { ShellHostRegistryApi } from '../../application/services/ShellHostRegistry'
import type { WebSearchSettingsService } from '../../application/services/WebSearchSettingsService'
import type { ChatFolderRegistryStoreApi } from '../../application/state/ChatFolderRegistryStore'
import type { ChatStateStoreApi } from '../../application/state/ChatStateStore'
import type { ProductAnalyticsLifecycle } from '../../application/state/ProductAnalyticsLifecycle'
import type { StreamRecoveryStoreApi } from '../../application/state/StreamRecoveryStore'
import type { PublicApiGrantStore } from '../../infrastructure/storage/PublicApiGrantStore'

/** IPC 层最终会使用的应用服务集合。 */
interface ServiceBundle {
  publicApi: PublicApiServer
  publicApiGrants: PublicApiGrantStore
  scheduledTasks: ScheduledTaskService
  featureAccess: BuiltinFeatureAccess
  /** Feature 安装、导入和环境装配的唯一产品入口。 */
  features: FeatureService
  people: PeopleServiceApi
  runtimeInspection: RuntimeInspectionApi
  assistanceService: AssistanceServiceApi
  historyService: HistoryServiceApi
  chatStateStore: ChatStateStoreApi
  chatFolderRegistryStore: ChatFolderRegistryStoreApi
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
  browserService: BrowserFeature
  /** VelarOS Cloud 登录、授权、兑换与反馈。 */
  cloudAccountService: CloudAccountServiceApi
  /** 产品分析定时器的订阅、同步与退出回执。 */
  productAnalyticsLifecycle: ProductAnalyticsLifecycle
  /** Desktop 新版本检查、后台下载与退出安装状态机。 */
  desktopUpdateService: DesktopUpdateServiceApi
  /** 配置读写与运行时配置快照。 */
  configService: ConfigServiceApi
  webSearchSettings: WebSearchSettingsService
  /** 聊天入口服务，负责把 renderer 请求交给执行协调器。 */
  chatService: ChatService
  /** 主聊天运行由应用生命周期独立管理。 */
  conversationRuntime: ConversationRuntimeApi
  /** Velar Hooks 事件总线，供内部 UI 与脚本观察执行链路。 */
  hookBridge: HookBridgeApi
  hookTaskDelivery: HookTaskDeliveryApi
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
  focusMainWindowAtPagePath: (pagePath: string, recheck?: () => void) => Promise<void>
  browserPages: BrowserSessionPagesApi
}

export type { DesktopActions, ServiceBundle }
