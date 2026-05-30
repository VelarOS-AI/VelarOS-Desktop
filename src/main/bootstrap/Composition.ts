import { AgentPermissionPolicy, ChatMessageHelper } from '@velaros/agent-runtime'

import { ChatContextRetrievalService } from '../chat/ContextRetrievalService'
import { ChatExecutionCoordinator } from '../chat/ExecutionCoordinator'
import { ChatService } from '../chat/Service'
import { codeIntelligenceService } from '../codeIntelligence/Runtime'
import { ConfigService } from '../config/Service'
import { ConfigStore } from '../config/Store'
import { createExecutionRuntime } from '../execution/Runtime'
import { createKnowledgeRuntime } from '../knowledge/Runtime'
import { KnowledgeService } from '../knowledge/Service'
import { createMemoryRuntime } from '../memory/Runtime'
import { MemoryService } from '../memory/Service'
import { ModelService } from '../model/Service'
import { SelfIterationHeadlessRunnerAdapter } from '../selfIteration/InternalRunner'
import { createSelfIterationRuntime } from '../selfIteration/Runtime'
import { SelfIterationService } from '../selfIteration/Service'
import { SelfIterationToolProbeService } from '../selfIteration/ToolProbe'
import { ActiveContextStore } from '../storage/chat/ActiveContextStore'
import { ChatPayloadStore } from '../storage/chat/PayloadStore'
import { ChatStateStore } from '../storage/chat/StateStore'
import { httpClient } from '../storage/core/HttpClient'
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
  SelfIterationRuntime,
  ServiceBundle,
  SystemRuntime,
  WorkspaceRuntime,
} from './RuntimeTypes'

/**
 * 主进程依赖组装器。
 *
 * 这里集中描述“谁依赖谁”，避免每个 Service 自己 new 一串底层对象：
 * - Store/Helper 负责 I/O、解析和平台细节。
 * - DomainService 组合领域能力。
 * - Service 暴露给 IPC 层使用。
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
    // runtime 工厂按领域拆分，便于阅读每个子系统的存储和领域服务组合。
    const workspaceRuntime = createWorkspaceRuntime()
    const systemRuntime = createSystemRuntime(workspaceRuntime, configStore, this.desktopActions)
    const selfIterationRuntime = createSelfIterationRuntime()
    const memoryRuntime = createMemoryRuntime(configStore, httpClient)
    const knowledgeRuntime = createKnowledgeRuntime(configStore, httpClient)
    const activeContextStore = new ActiveContextStore()
    const chatPayloadStore = new ChatPayloadStore()
    const chatStateStore = new ChatStateStore()
    const contextRetrievalService = new ChatContextRetrievalService(
      chatPayloadStore,
      chatStateStore
    )
    // TODO[主链路-04]: 构建 Agent 执行 runtime；里面会 new AgentRunner、ExecutionService、SoloExecutionService，是模型一轮执行的核心对象池。
    const executionRuntime = createExecutionRuntime(
      workspaceRuntime,
      systemRuntime,
      memoryRuntime,
      knowledgeRuntime,
      selfIterationRuntime,
      configService,
      toolRegistry,
      activeContextStore,
      contextRetrievalService
    )

    // Service 层只拿自己需要的领域对象；IPC 适配器会在 MainServices 中注册。
    return {
      configService,
      // TODO[主链路-05]: ChatService 是 chat:send 进入业务层后的门面；它会把请求交给 ChatExecutionCoordinator 选择 solo/team 执行路径。
      chatService: new ChatService(
        executionRuntime.executionService,
        new ChatExecutionCoordinator(
          executionRuntime.soloExecutionService,
          executionRuntime.teamExecutionService,
          new ChatMessageHelper(),
          new AgentPermissionPolicy(),
          configService
        ),
        chatPayloadStore,
        chatStateStore,
        activeContextStore,
        contextRetrievalService,
        configService
      ),
      systemService: new SystemService(
        systemRuntime.systemDomainService,
        workspaceRuntime.workspaceRootService,
        workspaceRuntime.workspaceDomainService,
        executionRuntime.browserRuntime,
        configService
      ),
      workbenchService: new WorkbenchService(
        workspaceRuntime.workspaceAgentSignals,
        new ProjectMemoryLifecycle(
          memoryRuntime.memoryDomainService,
          knowledgeRuntime.knowledgeDomainService,
          configService,
          codeIntelligenceService
        )
      ),
      selfIterationService: new SelfIterationService(
        selfIterationRuntime.selfIterationDomainService,
        new SelfIterationHeadlessRunnerAdapter(
          executionRuntime.soloExecutionService,
          executionRuntime.executionService,
          workspaceRuntime.workspaceRootService,
          configService,
          executionRuntime.teamExecutionService
        ),
        executionRuntime.executionService,
        new SelfIterationToolProbeService({
          contextHelper: executionRuntime.contextHelper,
          runContextHelper: executionRuntime.runContextHelper,
          codingContextCoordinator: executionRuntime.codingContextCoordinator,
          runtimeHelper: executionRuntime.runtimeHelper,
          executionService: executionRuntime.executionService,
          soloModeProfile: executionRuntime.soloModeProfile,
          toolRegistry,
          memoryDomainService: memoryRuntime.memoryDomainService,
          knowledgeDomainService: knowledgeRuntime.knowledgeDomainService,
          selfIterationDomainService: selfIterationRuntime.selfIterationDomainService,
          systemDomainService: systemRuntime.systemDomainService,
          workspaceRootService: workspaceRuntime.workspaceRootService,
          workspaceDomainService: workspaceRuntime.workspaceDomainService,
          workspaceKernelRegistry: workspaceRuntime.workspaceKernelRegistry,
          browserRuntime: executionRuntime.browserRuntime,
          configService,
        })
      ),
      knowledgeService: new KnowledgeService(knowledgeRuntime.knowledgeDomainService),
      memoryService: new MemoryService(
        memoryRuntime.memoryDomainService,
        memoryRuntime.memoryVectors,
        configService
      ),
      modelService: new ModelService(),
      toolService: new ToolService(toolBootstrap, toolRegistry, configService),
      // ExecutionService 暴露给 bundle 只是为了在 disposeAsync 时 flush 节流写盘，
      // IPC 链路仍然走 chatService -> ChatExecutionCoordinator -> SoloExecution/TeamExecution。
      executionService: executionRuntime.executionService,
      executionRuntime: {
        browserRuntime: executionRuntime.browserRuntime,
        dispose: executionRuntime.dispose,
      },
    }
  }
}

export type {
  KnowledgeRuntime,
  MemoryRuntime,
  SelfIterationRuntime,
  ServiceBundle,
  SystemRuntime,
  WorkspaceRuntime,
}
export { MainComposition }
