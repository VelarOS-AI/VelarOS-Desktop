import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BrowserWindow, Notification } from 'electron'

import { AgentPermissionPolicy, ChatMessageHelper } from '@velaros/agent-runtime'
import { appResourceRuntime } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import { IpcChannel } from '@velaros/ipc'

import { installContextAttentionReplayPersistence } from '../agent/context/ContextAttentionReplayWiring'
import { customAgentFileStore } from '../agent/custom-agents/CustomAgentFileStore'
import { CustomAgentMarketClient } from '../agent/custom-agents/CustomAgentMarketClient'
import { migrateLegacyConfigSkills } from '../agent/skills/LegacySkillMigration'
import { skillFileStore } from '../agent/skills/SkillFileStore'
import { SkillMarketClient } from '../agent/skills/SkillMarketClient'
import { BrowserTurnContextAttacher } from '../chat/BrowserTurnContext'
import { ChatContextRetrievalService } from '../chat/ContextRetrievalService'
import { ChatExecutionCoordinator } from '../chat/ExecutionCoordinator'
import { PureChatExecutionService } from '../chat/PureChatExecutionService'
import { ChatService } from '../chat/Service'
import { SessionSearchService } from '../chat/SessionSearchService'
import { codeIntelligenceService } from '../codeIntelligence/Runtime'
import { ConfigService } from '../config/Service'
import { ConfigStore } from '../config/Store'
import { createExecutionRuntime } from '../execution/Runtime'
import { VelarHookCommandGateway } from '../hooks/VelarHookCommandGateway'
import { VelarHookHttpServer } from '../hooks/VelarHookHttpServer'
import { VelarHookRuntime } from '../hooks/VelarHookRuntime'
import { typedIpc } from '../ipc/TypedIpc'
import { createKnowledgeRuntime } from '../knowledge/Runtime'
import { KnowledgeService } from '../knowledge/Service'
import { createMemoryRelevanceReranker } from '../memory/RelevanceRerankerFactory'
import { createMemoryRuntime } from '../memory/Runtime'
import { MemoryService } from '../memory/Service'
import { ModelService } from '../model/Service'
import { AppResourcePluginInstaller } from '../resources/AppResourcePluginInstaller'
import { AppResourcePluginService } from '../resources/AppResourcePluginService'
import { AgentScheduledTaskRunner } from '../scheduler/AgentTaskRunner'
import { scheduledTaskChatStream } from '../scheduler/ScheduledTaskChatStream'
import { ScheduledTaskModelLedgerSummarizer } from '../scheduler/ScheduledTaskLedgerSummarizer'
import { ScheduledTaskRepository } from '../scheduler/ScheduledTaskRepository'
import { ScheduledTaskService } from '../scheduler/ScheduledTaskService'
import { ActiveContextStore } from '../storage/chat/ActiveContextStore'
import { ChatPayloadStore } from '../storage/chat/PayloadStore'
import { ChatStateStore } from '../storage/chat/StateStore'
import { httpClient } from '../storage/core/HttpClient'
import { storagePathService } from '../storage/core/PathService'
import { VelarHookEndpointStore } from '../storage/hooks/VelarHookEndpointStore'
import { ScheduledTaskLedgerFileStore } from '../storage/scheduler/ScheduledTaskLedgerStore'
import { ScheduledTaskTranscriptFileStore } from '../storage/scheduler/ScheduledTaskTranscriptStore'
import { SystemNotificationService } from '../system/notifications/SystemNotificationService'
import { createSystemRuntime, type SystemRuntimeDesktopActions } from '../system/Runtime'
import { SystemService } from '../system/service/SystemService'
import { BuiltinProvider } from '../tools/BuiltinProvider'
import { ToolService } from '../tools/Service'
import { ToolBootstrap } from '../tools/ToolBootstrap'
import { ToolRegistry } from '../tools/ToolRegistry'
import { createWorkspaceRuntime } from '../workspace/Runtime'
import { ProjectMemoryLifecycle } from '../workspace/workbench/ProjectMemoryLifecycle'
import { WorkbenchService } from '../workspace/workbench/Service'

import type {
  KnowledgeRuntime,
  MemoryRuntime,
  ServiceBundle,
  SystemRuntime,
  WorkspaceRuntime,
} from './RuntimeTypes'

/**
 * 主进程依赖组装器。
 *
 * ## Chat 相关 wiring（createServiceBundle 内）
 * ```
 * ChatStateStore / ChatPayloadStore / ActiveContextStore
 *   → ContextRetrievalService(session)
 *   → SessionSearchService(stateStore)
 *
 * createExecutionRuntime(…, activeContextStore, chatPayloadStore, contextRetrievalService)
 *   → ExecutionService + SoloExecutionService + AgentRunner
 *
 * ChatExecutionCoordinator(solo, ChatMessageHelper, AgentPermissionPolicy, config)
 * ChatService(execution, coordinator, stores…, contextRetrieval, sessionSearch)
 * ```
 *
 * IPC 层在 MainServices 注册 {@link ChatIpc}，不经过 Composition。
 */
class MainComposition {
  constructor(private readonly desktopActions: SystemRuntimeDesktopActions = {}) {}

  /** 创建完整的主进程服务包；调用方只需要 warmup/register/dispose。 */
  public createServiceBundle(): ServiceBundle {
    // 配置和工具注册表是横向依赖，先创建，后面的运行时都会用到。
    const configStore = new ConfigStore()
    const configService = new ConfigService(configStore)
    const systemNotificationService = createSystemNotificationService(configService)
    // 注意力路由内置常开；回放记录落盘给 context:replay / context:benchmark 用。
    installContextAttentionReplayPersistence()
    // 资源插件运行时状态先于任何 resolver 使用方注册：
    // 用户安装根参与扫描、持久化的停用集立即生效（消费方走各 resolver 的 resolve() 收口）。
    appResourceRuntime.registerExtraResourceRoots([storagePathService.getPluginResourcesDir()])
    appResourceRuntime.setDisabledPlugins(configService.getDisabledAppResourcePlugins())
    const appResourcePluginInstaller = new AppResourcePluginInstaller()
    // 旧配置式 skill → 技能文件（marker 保证只跑一次）。
    migrateLegacyConfigSkills(skillFileStore)
    const skillMarketClient = new SkillMarketClient({ store: skillFileStore })
    const customAgentMarketClient = new CustomAgentMarketClient({ store: customAgentFileStore })
    const toolRegistry = new ToolRegistry()
    const toolBootstrap = new ToolBootstrap(toolRegistry, [new BuiltinProvider()])
    const projectMemoryLifecycle = new ProjectMemoryLifecycle(codeIntelligenceService)
    // runtime 工厂按领域拆分，便于阅读每个子系统的存储和领域服务组合。
    const workspaceRuntime = createWorkspaceRuntime(configStore, {
      onWorkspaceFilesChanged: (event) => {
        if (event.source === 'file-change-transaction') {
          projectMemoryLifecycle.scheduleProjectCodeGraphSync(event.rootPath)
        }
      },
    })
    const systemRuntime = createSystemRuntime(workspaceRuntime, configStore, this.desktopActions)
    const memoryRuntime = createMemoryRuntime(configStore, httpClient)
    const knowledgeRuntime = createKnowledgeRuntime(configStore, httpClient)
    const activeContextStore = new ActiveContextStore()
    const chatPayloadStore = new ChatPayloadStore()
    const chatStateStore = new ChatStateStore()
    const contextRetrievalService = new ChatContextRetrievalService(
      chatPayloadStore,
      chatStateStore
    )
    const sessionSearchService = new SessionSearchService(chatStateStore)
    const velarHookRuntime = new VelarHookRuntime()
    // agent 记忆搜索在向量/文本召回之上叠加一层 LLM 相关性重排；失败安全降级。
    const memoryRelevanceReranker = createMemoryRelevanceReranker(configService)
    // TODO[主链路-04]: 构建 Agent 执行 runtime；里面会 new AgentRunner、ExecutionService、SoloExecutionService，是模型一轮执行的核心对象池。
    const executionRuntime = createExecutionRuntime(
      workspaceRuntime,
      systemRuntime,
      memoryRuntime,
      knowledgeRuntime,
      configService,
      toolRegistry,
      activeContextStore,
      chatPayloadStore,
      contextRetrievalService,
      chatStateStore,
      memoryRelevanceReranker,
      systemNotificationService
    )
    executionRuntime.contextHelper.attachSystemNotificationService(systemNotificationService)

    // 定时任务：SQLite 存储 + 无头 agent 执行器 + 调度服务。tick 在 MainServices.warmup 启动。
    // transcript 单文件存储在 runner（写入执行流）和 service（按运行历史保留集合清理）间共享。
    const scheduledTaskTranscriptStore = new ScheduledTaskTranscriptFileStore()
    const scheduledTaskLedgerStore = new ScheduledTaskLedgerFileStore()
    const scheduledTaskLedgerSummarizer = new ScheduledTaskModelLedgerSummarizer(configService)
    const scheduledTaskService = new ScheduledTaskService(
      new ScheduledTaskRepository(),
      new AgentScheduledTaskRunner(
        executionRuntime.soloExecutionService,
        configService,
        scheduledTaskTranscriptStore,
        {
          workspaceRootService: workspaceRuntime.workspaceRootService,
          browserRuntime: executionRuntime.browserRuntime,
          stream: scheduledTaskChatStream,
          ledgerStore: scheduledTaskLedgerStore,
          ledgerSummarizer: scheduledTaskLedgerSummarizer,
        }
      ),
      {
        transcriptStore: scheduledTaskTranscriptStore,
        ledgerStore: scheduledTaskLedgerStore,
        systemNotificationService,
      }
    )
    // scheduler 晚于 executionRuntime 构建，此处回填定时任务管理能力，
    // 让 scheduling 分类的工具能读到列表/更新/删除/立即运行。
    executionRuntime.contextHelper.attachSchedulingService(scheduledTaskService)

    const chatExecutionCoordinator = new ChatExecutionCoordinator(
      executionRuntime.soloExecutionService,
      new PureChatExecutionService(executionRuntime.executionService, configService),
      new ChatMessageHelper(),
      new AgentPermissionPolicy(),
      configService,
      undefined,
      workspaceRuntime.workspaceRootService,
      velarHookRuntime,
      new BrowserTurnContextAttacher({
        isBrowserModeActive: (sessionId) =>
          workspaceRuntime.workspaceRootService.isBrowserModeActive(sessionId),
        getSnapshot: (sessionId) =>
          executionRuntime.browserRuntime.getTurnContextSnapshot(sessionId),
      })
    )
    const chatService = new ChatService(
      executionRuntime.executionService,
      chatExecutionCoordinator,
      chatPayloadStore,
      chatStateStore,
      activeContextStore,
      contextRetrievalService,
      sessionSearchService,
      configService,
      {
        backgroundJobManager: executionRuntime.backgroundJobManager,
        velarHookRuntime,
      }
    )
    const velarHookCommandGateway = createVelarHookCommandGateway(
      velarHookRuntime,
      chatService
    )
    const velarHookHttpServer = new VelarHookHttpServer({
      runtime: velarHookRuntime,
      gateway: velarHookCommandGateway,
      host: '127.0.0.1',
      port: resolveVelarHookHttpPort(),
      token: resolveVelarHookToken(),
      resolveSessionId: (rawSessionId) => chatService.resolveHookMemberSessionId(rawSessionId),
      endpointStore: new VelarHookEndpointStore(resolveVelarHookEndpointFilePath()),
    })

    // Service 层只拿自己需要的领域对象；IPC 适配器会在 MainServices 中注册。
    return {
      configService,
      // TODO[主链路-05]: ChatService 是 chat:send 进入业务层后的门面；它会把请求交给 ChatExecutionCoordinator 进入统一执行路径。
      chatService,
      velarHookRuntime,
      velarHookCommandGateway,
      velarHookHttpServer,
      systemService: new SystemService(
        systemRuntime.systemDomainService,
        workspaceRuntime.workspaceRootService,
        workspaceRuntime.workspaceDomainService,
        executionRuntime.browserRuntime,
        configService,
        workspaceRuntime.workspaceCollaborationCoordinator,
        velarHookRuntime
      ),
      workbenchService: new WorkbenchService(
        workspaceRuntime.workspaceAgentSignals,
        projectMemoryLifecycle,
        configService,
        workspaceRuntime.workspaceCollaborationCoordinator
      ),
      knowledgeService: new KnowledgeService(knowledgeRuntime.knowledgeDomainService),
      memoryService: new MemoryService(
        memoryRuntime.memoryDomainService,
        memoryRuntime.memoryVectors,
        configService
      ),
      modelService: new ModelService(),
      scheduledTaskService,
      toolService: new ToolService(toolBootstrap, toolRegistry, configService),
      skillFileStore,
      customAgentFileStore,
      customAgentMarketClient,
      skillMarketClient,
      appResourcePluginInstaller,
      appResourcePluginService: new AppResourcePluginService({
        disabledPlugins: () => configService.getDisabledAppResourcePlugins(),
        installState: (id) => appResourcePluginInstaller.installState(id),
      }),
      // ExecutionService 暴露给 bundle 只是为了在 disposeAsync 时 flush 节流写盘，
      // IPC 链路仍然走 chatService -> ChatExecutionCoordinator -> SoloExecutionService。
      executionService: executionRuntime.executionService,
      executionRuntime: {
        browserRuntime: executionRuntime.browserRuntime,
        dispose: executionRuntime.dispose,
      },
    }
  }
}

function createVelarHookCommandGateway(
  velarHookRuntime: VelarHookRuntime,
  chatService: ChatService
): VelarHookCommandGateway {
  return new VelarHookCommandGateway(velarHookRuntime, {
    sendTask: async (command) => {
      const window = getVelarHookTargetWindow()
      if (!window) {
        throw new AppError('VALIDATION', 'No active Velar window is available for hook send_task.')
      }

      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookSendTask, {
        sessionId: command.sessionId.trim(),
        workspaceRoot: toOptional(normalizeHookText(command.workspaceRoot)),
        folderId: toOptional(normalizeHookText(command.folderId)),
        browserSiteUrl: toOptional(normalizeHookText(command.browserSiteUrl)),
        messageId: command.id?.trim() || `hook:${randomUUID()}`,
        message: command.message.trim(),
        timestamp: Date.now(),
        config: toOptional(command.config),
      })
      return {
        accepted: true,
        sessionId: command.sessionId.trim(),
      }
    },
    startWorkbenchSession: async (command) => {
      const projectRoot = command.projectRoot.trim()
      const sessionId = command.sessionId?.trim()
      const window = getVelarHookTargetWindow(projectRoot)
      if (!window || !sessionId) {
        throw new AppError(
          'VALIDATION',
          'No active Velar window or generated session is available for hook start_workbench_session.'
        )
      }

      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookSendTask, {
        sessionId,
        workspaceRoot: projectRoot,
        workbenchProjectRoot: projectRoot,
        messageId: command.id?.trim() || `hook:${randomUUID()}`,
        message: command.message.trim(),
        timestamp: Date.now(),
        config: toOptional(command.config),
      })
      return {
        accepted: true,
        sessionId,
        projectRoot,
        surface: 'workbench',
      }
    },
    abortSession: async (command) => {
      chatService.handleAbort(getVelarHookTargetWindow(), {
        sessionId: command.sessionId.trim(),
      })
      return {
        requested: true,
      }
    },
    provideGuidance: async (command) => {
      const messageId = command.id?.trim() || `hook-guidance:${randomUUID()}`
      const timestamp = Date.now()
      await chatService.handleProvideGuidance({
        sessionId: command.sessionId.trim(),
        message: {
          messageId,
          timestamp,
          role: 'user',
          textBlocks: [command.message.trim()],
          toolCalls: [],
        },
      })
      // steer 只进内核;同步广播给 renderer 让引导消息落进会话页(可见+持久化)。
      const guidanceWindow = getVelarHookTargetWindow()
      if (guidanceWindow) {
        typedIpc.renderer.send(guidanceWindow.webContents, IpcChannel.Chat_HookProvideGuidance, {
          sessionId: command.sessionId.trim(),
          messageId,
          message: command.message.trim(),
          timestamp,
        })
      }
      return {
        delivered: true,
      }
    },
    getStatus: async (command) => ({
      snapshot: velarHookRuntime.listEvents({
        sessionId: command.sessionId.trim(),
        limit: 50,
      }),
    }),
    getTranscript: async (command) =>
      chatService.handleLoadSessionTranscript({
        sessionId: command.sessionId.trim(),
        limit: command.limit,
      }),
    getDebug: async (command) =>
      chatService.handleLoadSessionDebug({
        sessionId: command.sessionId.trim(),
        limit: command.limit,
      }),
    resolveConfirmation: async (command) => {
      // 复用前端「批准/拒绝」确认卡的同一条后端路径，让 hook 能 headless 放行工具确认流。
      await chatService.handleResolveConfirmation({
        sessionId: command.sessionId.trim(),
        approved: command.approved,
        rejectionMessage: toOptional(normalizeHookText(command.rejectionMessage)),
      })
      return {
        resolved: true,
        approved: command.approved,
      }
    },
    getRuntimeStatus: async (command) => {
      // KernelRuntimeStatus 是定型接口(无 index 签名),包成 Record 满足 adapter 返回类型。
      const status = await chatService.handleRuntimeStatus({
        sessionId: command.sessionId.trim(),
      })
      return { ...status }
    },
    waitForIdle: async (command) => {
      const status = await chatService.handleWaitForRuntimeIdle({
        sessionId: command.sessionId.trim(),
        timeoutMs: command.timeoutMs,
      })
      return { ...status }
    },
    listSessions: async (command) =>
      chatService.handleListHookSessions({
        surface: command.surface,
        projectRoot: command.projectRoot,
      }),
    resolveSessionId: async (rawSessionId) =>
      chatService.resolveHookMemberSessionId(rawSessionId),
  })
}

function getVelarHookTargetWindow(projectRoot?: string): Nullable<BrowserWindow> {
  const windows = BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed())
  const normalizedProjectRoot = projectRoot?.trim()
  if (!normalizedProjectRoot) return toNullable(windows[0])

  const matchingWorkbenchWindow = windows.find((window) => {
    const rendererUrlText = window.webContents.getURL()
    if (!URL.canParse(rendererUrlText)) return false

    const rendererUrl = new URL(rendererUrlText)
    const routeText = rendererUrl.hash.slice(1)
    if (!URL.canParse(routeText, 'http://velaros.local')) return false

    const route = new URL(routeText, 'http://velaros.local')
    return (
      route.pathname === '/workbench' &&
      route.searchParams.get('projectRootPath')?.trim() === normalizedProjectRoot
    )
  })
  if (matchingWorkbenchWindow) return matchingWorkbenchWindow

  return toNullable(
    windows.find((window) => window.webContents.getURL().includes('#/workbench')) ??
      BrowserWindow.getFocusedWindow() ??
      windows[0]
  )
}

function createSystemNotificationService(configService: ConfigService): SystemNotificationService {
  return new SystemNotificationService(configService, {
    isAppFocused: () =>
      BrowserWindow.getAllWindows().some((window) => !window.isDestroyed() && window.isFocused()),
    isNotificationSupported: () => Notification.isSupported(),
    getPermissionStatus: () =>
      configService.systemConfig.advancedRuntime.systemNotificationsPermissionStatus,
    focusMainWindow: () => {
      const window = getVelarHookTargetWindow()
      if (!window) return
      if (window.isMinimized()) window.restore()
      if (!window.isVisible()) window.show()
      window.focus()
    },
    createNotification: ({ title, body, onClick }) => {
      const notification = new Notification({
        title,
        body,
      })
      if (onClick) notification.once('click', onClick)
      return {
        show: () => notification.show(),
      }
    },
  })
}

function normalizeHookText(value: unknown): Nullable<string> {
  return isNonBlankString(value) ? value.trim() : null
}

function resolveVelarHookToken(): string {
  return normalizeHookText(process.env['VELAR_HOOKS_TOKEN']) ?? randomUUID()
}

function resolveVelarHookHttpPort(): number {
  const value = Number(process.env['VELAR_HOOKS_PORT'] ?? '48741')
  return Number.isInteger(value) && value >= 0 && value <= 65_535 ? value : 48741
}

function resolveVelarHookEndpointFilePath(): string {
  return (
    normalizeHookText(process.env['VELAR_HOOKS_ENDPOINT_FILE']) ??
    join(tmpdir(), 'velaros-hooks-endpoint.json')
  )
}

export type {
  KnowledgeRuntime,
  MemoryRuntime,
  ServiceBundle,
  SystemRuntime,
  WorkspaceRuntime,
}
export { MainComposition }
