import { ChatService } from '../services/chat/ChatService'
import {
  AgentPermissionPolicy,
  ChatExecutionCoordinator,
  ChatMessageHelper,
} from '../services/chat/ChatHelper'
import { KnowledgeService } from '../services/knowledge/KnowledgeService'
import { MemoryService } from '../services/memory/MemoryService'
import { ModelService } from '../services/model/ModelService'
import { SelfIterationService } from '../services/selfIteration/SelfIterationService'
import { SystemService } from '../services/system/SystemService'
import { ToolService } from '../services/tool/ToolService'
import { WorkbenchService } from '../services/workbench/WorkbenchService'
import { ConfigService } from '../services/config/ConfigService'
import { ChatSessionWorkspacePayloadStore } from '../storage/chat/ChatSessionWorkspacePayloadStore'
import { ChatSessionStateStore } from '../storage/chat/ChatSessionStateStore'
import { ConfigStore } from '../storage/config/ConfigStore'
import { httpClient } from '../storage/core/HttpClient'
import { ToolBootstrap } from '../tools/ToolBootstrap'
import { ToolRegistry } from '../tools/ToolRegistry'
import { BuiltinToolProvider } from '../tools/providers/BuiltinToolProvider'
import {
  createExecutionRuntime,
  createKnowledgeRuntime,
  createMemoryRuntime,
  createSelfIterationRuntime,
  createSystemRuntime,
  createWorkspaceRuntime,
} from './runtime'
import type {
  KnowledgeRuntime,
  MainProcessServiceBundle,
  MemoryRuntime,
  SelfIterationRuntime,
  SystemRuntime,
  WorkspaceRuntime,
} from './runtime'

/**
 * 主进程依赖组装器。
 *
 * 这里集中描述“谁依赖谁”，避免每个 Service 自己 new 一串底层对象：
 * - Store/Helper 负责 I/O、解析和平台细节。
 * - DomainService 组合领域能力。
 * - Service 暴露给 IPC 层使用。
 */
class MainProcessComposition {
  /** 创建完整的主进程服务包；调用方只需要 warmup/register/dispose。 */
  createServiceBundle(): MainProcessServiceBundle {
    // 配置和工具注册表是横向依赖，先创建，后面的运行时都会用到。
    const configStore = new ConfigStore()
    const configService = new ConfigService(configStore)
    const toolRegistry = new ToolRegistry()
    const toolBootstrap = new ToolBootstrap(toolRegistry, [new BuiltinToolProvider()])
    // runtime 工厂按领域拆分，便于阅读每个子系统的存储和领域服务组合。
    const workspaceRuntime = createWorkspaceRuntime()
    const systemRuntime = createSystemRuntime(workspaceRuntime, configStore)
    const selfIterationRuntime = createSelfIterationRuntime()
    const memoryRuntime = createMemoryRuntime(configStore, httpClient)
    const knowledgeRuntime = createKnowledgeRuntime(configStore, httpClient)
    // TODO[主链路-04]: 构建 Agent 执行 runtime；里面会 new AgentRunner、ExecutionService、SoloExecutionService，是模型一轮执行的核心对象池。
    const executionRuntime = createExecutionRuntime(
      workspaceRuntime,
      systemRuntime,
      memoryRuntime,
      knowledgeRuntime,
      selfIterationRuntime,
      configService,
      toolRegistry
    )

    // Service 层只拿自己需要的领域对象；IPC 适配器会在 MainProcessServices 中注册。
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
        new ChatSessionWorkspacePayloadStore(),
          new ChatSessionStateStore()
      ),
      systemService: new SystemService(
        systemRuntime.systemDomainService,
        workspaceRuntime.workspaceRootService,
        workspaceRuntime.workspaceDomainService,
        executionRuntime.browserRuntime,
        configService
      ),
      workbenchService: new WorkbenchService(workspaceRuntime.workspaceAgentSignals),
      selfIterationService: new SelfIterationService(
        selfIterationRuntime.selfIterationDomainService
      ),
      knowledgeService: new KnowledgeService(knowledgeRuntime.knowledgeDomainService),
      memoryService: new MemoryService(
        memoryRuntime.memoryDomainService,
        memoryRuntime.memoryVectorStore,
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
  MainProcessServiceBundle,
  MemoryRuntime,
  SelfIterationRuntime,
  SystemRuntime,
  WorkspaceRuntime,
}
export { MainProcessComposition }
