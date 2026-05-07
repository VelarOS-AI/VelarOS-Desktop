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

class MainProcessComposition {
  createServiceBundle(): MainProcessServiceBundle {
    const configStore = new ConfigStore()
    const configService = new ConfigService(configStore)
    const toolRegistry = new ToolRegistry()
    const toolBootstrap = new ToolBootstrap(toolRegistry, [new BuiltinToolProvider()])
    const workspaceRuntime = createWorkspaceRuntime()
    const systemRuntime = createSystemRuntime(workspaceRuntime, configStore)
    const selfIterationRuntime = createSelfIterationRuntime()
    const memoryRuntime = createMemoryRuntime(configStore, httpClient)
    const knowledgeRuntime = createKnowledgeRuntime(configStore, httpClient)
    const executionRuntime = createExecutionRuntime(
      workspaceRuntime,
      systemRuntime,
      memoryRuntime,
      knowledgeRuntime,
      selfIterationRuntime,
      configService,
      toolRegistry
    )

    return {
      configService,
      chatService: new ChatService(
        executionRuntime.executionService,
        new ChatExecutionCoordinator(
          executionRuntime.soloExecutionService,
          executionRuntime.teamExecutionService,
          new ChatMessageHelper(),
          new AgentPermissionPolicy(),
          configService
        ),
        new ChatSessionWorkspacePayloadStore()
      ),
      systemService: new SystemService(
        systemRuntime.systemDomainService,
        workspaceRuntime.workspaceRootService,
        workspaceRuntime.workspaceDomainService,
        executionRuntime.browserRuntime,
        configService
      ),
      workbenchService: new WorkbenchService(),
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
