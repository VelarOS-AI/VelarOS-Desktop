import { AgentPermissionPolicy, ChatMessageHelper } from '@velaros/agent-runtime'

import { ChatContextRetrievalService } from '../chat/ContextRetrievalService'
import { ChatExecutionCoordinator } from '../chat/ExecutionCoordinator'
import { PureChatExecutionService } from '../chat/PureChatExecutionService'
import { ChatService } from '../chat/Service'
import { SessionSearchService } from '../chat/SessionSearchService'
import { codeIntelligenceService } from '../codeIntelligence/Runtime'
import { ConfigService } from '../config/Service'
import { ConfigStore } from '../config/Store'
import { createDevWorkbenchRuntime } from '../execution/devWorkbench/Runtime'
import { DevWorkbenchService } from '../execution/devWorkbench/Service'
import { createExecutionRuntime } from '../execution/Runtime'
import { createKnowledgeRuntime } from '../knowledge/Runtime'
import { KnowledgeService } from '../knowledge/Service'
import { createMemoryRelevanceReranker } from '../memory/RelevanceRerankerFactory'
import { createMemoryRuntime } from '../memory/Runtime'
import { MemoryService } from '../memory/Service'
import { ModelService } from '../model/Service'
import { AppResourcePluginService } from '../resources/AppResourcePluginService'
import { AgentScheduledTaskRunner } from '../scheduler/AgentTaskRunner'
import { ScheduledTaskRepository } from '../scheduler/ScheduledTaskRepository'
import { ScheduledTaskService } from '../scheduler/ScheduledTaskService'
import { ActiveContextStore } from '../storage/chat/ActiveContextStore'
import { ChatPayloadStore } from '../storage/chat/PayloadStore'
import { ChatStateStore } from '../storage/chat/StateStore'
import { httpClient } from '../storage/core/HttpClient'
import { ScheduledTaskTranscriptFileStore } from '../storage/scheduler/ScheduledTaskTranscriptStore'
import { createSystemRuntime, type SystemRuntimeDesktopActions } from '../system/Runtime'
import { SystemSafetyReportGenerator } from '../system/safety/SystemSafetyReportGenerator'
import { SystemSafetyService } from '../system/safety/SystemSafetyService'
import { SystemService } from '../system/service/SystemService'
import { BuiltinProvider } from '../tools/BuiltinProvider'
import { ToolService } from '../tools/Service'
import { ToolBootstrap } from '../tools/ToolBootstrap'
import { ToolRegistry } from '../tools/ToolRegistry'
import { createWorkspaceRuntime } from '../workspace/Runtime'
import { ProjectMemoryLifecycle } from '../workspace/workbench/ProjectMemoryLifecycle'
import { WorkbenchService } from '../workspace/workbench/Service'

import type {
  DevWorkbenchRuntime,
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
    const toolRegistry = new ToolRegistry()
    const toolBootstrap = new ToolBootstrap(toolRegistry, [new BuiltinProvider()])
    const projectMemoryLifecycle = new ProjectMemoryLifecycle(codeIntelligenceService)
    // runtime 工厂按领域拆分，便于阅读每个子系统的存储和领域服务组合。
    const workspaceRuntime = createWorkspaceRuntime(configStore, {
      onWorkspaceFilesChanged: (event) => {
        projectMemoryLifecycle.scheduleProjectCodeGraphSync(event.rootPath)
      },
    })
    const systemRuntime = createSystemRuntime(workspaceRuntime, configStore, this.desktopActions)
    const systemSafetyReportGenerator = new SystemSafetyReportGenerator(configService)
    const systemSafetyService = new SystemSafetyService({
      getConfig: () => configService.systemConfig.systemSafety,
      collectTelemetry: async () => {
        const metrics = await systemRuntime.systemDomainService.getSystemMetrics()
        const currentProcess = metrics.topProcesses.find((entry) => entry.pid === process.pid)
        return {
          metrics,
          velarosProcess: {
            pid: process.pid,
            memoryBytes: process.memoryUsage().rss,
            cpuPercent: toNullable(currentProcess?.cpuPercent),
          },
        }
      },
      generateReport: (input) => systemSafetyReportGenerator.generate(input),
      generateChatReply: (input) => systemSafetyReportGenerator.generateChatReply(input),
    })
    const devWorkbenchRuntime = createDevWorkbenchRuntime()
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
    // agent 记忆搜索在向量/文本召回之上叠加一层 LLM 相关性重排；失败安全降级。
    const memoryRelevanceReranker = createMemoryRelevanceReranker(configService)
    // TODO[主链路-04]: 构建 Agent 执行 runtime；里面会 new AgentRunner、ExecutionService、SoloExecutionService，是模型一轮执行的核心对象池。
    const executionRuntime = createExecutionRuntime(
      workspaceRuntime,
      systemRuntime,
      memoryRuntime,
      knowledgeRuntime,
      devWorkbenchRuntime,
      configService,
      toolRegistry,
      activeContextStore,
      chatPayloadStore,
      contextRetrievalService,
      chatStateStore,
      memoryRelevanceReranker,
      systemSafetyService
    )
    systemSafetyService.setSessionController({
      abortSourceSession: (sessionId, reason) =>
        executionRuntime.executionService.abortSourceSessionAllContexts(sessionId, reason),
      terminateSessionBackgroundTasks: (sessionId) =>
        systemRuntime.systemDomainService.terminateSessionBackgroundTasks({ sessionId }),
    })

    // 定时任务：SQLite 存储 + 无头 agent 执行器 + 调度服务。tick 在 MainServices.warmup 启动。
    // transcript 单文件存储在 runner（写入执行流）和 service（按运行历史保留集合清理）间共享。
    const scheduledTaskTranscriptStore = new ScheduledTaskTranscriptFileStore()
    const scheduledTaskService = new ScheduledTaskService(
      new ScheduledTaskRepository(),
      new AgentScheduledTaskRunner(
        executionRuntime.soloExecutionService,
        configService,
        scheduledTaskTranscriptStore
      ),
      { transcriptStore: scheduledTaskTranscriptStore }
    )

    // Service 层只拿自己需要的领域对象；IPC 适配器会在 MainServices 中注册。
    return {
      configService,
      // TODO[主链路-05]: ChatService 是 chat:send 进入业务层后的门面；它会把请求交给 ChatExecutionCoordinator 进入统一执行路径。
      chatService: new ChatService(
        executionRuntime.executionService,
        new ChatExecutionCoordinator(
          executionRuntime.soloExecutionService,
          new PureChatExecutionService(executionRuntime.executionService, configService),
          new ChatMessageHelper(),
          new AgentPermissionPolicy(),
          configService,
          undefined,
          workspaceRuntime.workspaceRootService
        ),
        chatPayloadStore,
        chatStateStore,
        activeContextStore,
        contextRetrievalService,
        sessionSearchService,
        configService,
        {
          backgroundJobManager: executionRuntime.backgroundJobManager,
        }
      ),
      systemService: new SystemService(
        systemRuntime.systemDomainService,
        workspaceRuntime.workspaceRootService,
        workspaceRuntime.workspaceDomainService,
        executionRuntime.browserRuntime,
        configService,
        workspaceRuntime.workspaceCollaborationCoordinator,
        systemSafetyService
      ),
      workbenchService: new WorkbenchService(
        workspaceRuntime.workspaceAgentSignals,
        projectMemoryLifecycle,
        workspaceRuntime.workspaceCollaborationCoordinator
      ),
      devWorkbenchService: new DevWorkbenchService(devWorkbenchRuntime.devWorkbenchDomainService),
      knowledgeService: new KnowledgeService(knowledgeRuntime.knowledgeDomainService),
      memoryService: new MemoryService(
        memoryRuntime.memoryDomainService,
        memoryRuntime.memoryVectors,
        configService
      ),
      modelService: new ModelService(),
      scheduledTaskService,
      toolService: new ToolService(toolBootstrap, toolRegistry, configService),
      appResourcePluginService: new AppResourcePluginService(),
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

export type {
  DevWorkbenchRuntime,
  KnowledgeRuntime,
  MemoryRuntime,
  ServiceBundle,
  SystemRuntime,
  WorkspaceRuntime,
}
export { MainComposition }
