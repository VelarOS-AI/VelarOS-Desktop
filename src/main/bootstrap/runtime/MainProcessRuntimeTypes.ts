import type { ExecutionService } from '../../domain/execution'
import type { KnowledgeDomainService } from '../../domain/knowledge'
import type { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import type { MemoryDomainService } from '../../domain/memory'
import type { SystemDomainService } from '../../domain/system'
import type { SelfIterationDomainService } from '../../domain/selfIteration'
import type { ChatService } from '../../services/chat/ChatService'
import type { ConfigService } from '../../services/config/ConfigService'
import type { ElectronBrowserRuntime } from '../../infrastructure/browser'
import type { KnowledgeService } from '../../services/knowledge/KnowledgeService'
import type { MemoryService } from '../../services/memory/MemoryService'
import type { ModelService } from '../../services/model/ModelService'
import type { SelfIterationService } from '../../services/selfIteration/SelfIterationService'
import type { SystemService } from '../../services/system/SystemService'
import type { ToolService } from '../../services/tool/ToolService'
import type { WorkbenchService } from '../../services/workbench/WorkbenchService'
import type { KnowledgeVectorStore } from '../../storage/knowledge/KnowledgeVectorStore'
import type { MemoryVectorStore } from '../../storage/memory/MemoryVectorStore'
import type { SoloExecutionService } from '../../services/solo/SoloExecutionService'
import type { TeamExecutionService } from '../../services/team/TeamExecutionService'

interface MainProcessServiceBundle {
  configService: ConfigService
  chatService: ChatService
  systemService: SystemService
  workbenchService: WorkbenchService
  selfIterationService: SelfIterationService
  knowledgeService: KnowledgeService
  memoryService: MemoryService
  modelService: ModelService
  toolService: ToolService
  executionRuntime: Pick<ExecutionRuntime, 'browserRuntime' | 'dispose'>
}

interface WorkspaceRuntime {
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
}

interface SystemRuntime {
  systemDomainService: SystemDomainService
}

interface SelfIterationRuntime {
  selfIterationDomainService: SelfIterationDomainService
}

interface MemoryRuntime {
  memoryDomainService: MemoryDomainService
  memoryVectorStore: MemoryVectorStore
}

interface KnowledgeRuntime {
  knowledgeDomainService: KnowledgeDomainService
  knowledgeVectorStore: KnowledgeVectorStore
}

interface ExecutionRuntime {
  executionService: ExecutionService
  soloExecutionService: SoloExecutionService
  teamExecutionService: TeamExecutionService
  browserRuntime: ElectronBrowserRuntime
  dispose: () => void
}

export type {
  ExecutionRuntime,
  KnowledgeRuntime,
  MainProcessServiceBundle,
  MemoryRuntime,
  SelfIterationRuntime,
  SystemRuntime,
  WorkspaceRuntime,
}
