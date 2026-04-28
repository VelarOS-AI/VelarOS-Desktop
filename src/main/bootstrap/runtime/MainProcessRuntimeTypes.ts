import type { ExecutionService } from '../../domain/execution'
import type { KnowledgeDomainService } from '../../domain/knowledge'
import type { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import type { MemoryDomainService } from '../../domain/memory'
import type { SystemDomainService } from '../../domain/system'
import type { ChatService } from '../../services/chat/ChatService'
import type { ConfigService } from '../../services/config/ConfigService'
import type { ElectronBrowserRuntime } from '../../infrastructure/browser'
import type { KnowledgeService } from '../../services/knowledge/KnowledgeService'
import type { MemoryService } from '../../services/memory/MemoryService'
import type { ModelService } from '../../services/model/ModelService'
import type { SystemService } from '../../services/system/SystemService'
import type { ToolService } from '../../services/tool/ToolService'
import type { KnowledgeVectorStore } from '../../storage/knowledge/KnowledgeVectorStore'
import type { MemoryVectorStore } from '../../storage/memory/MemoryVectorStore'
import type { TeamExecutionService } from '../../services/team/TeamExecutionService'

interface MainProcessServiceBundle {
  configService: ConfigService
  chatService: ChatService
  systemService: SystemService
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
  teamExecutionService: TeamExecutionService
  browserRuntime: ElectronBrowserRuntime
  dispose: () => void
}

export type {
  ExecutionRuntime,
  KnowledgeRuntime,
  MainProcessServiceBundle,
  MemoryRuntime,
  SystemRuntime,
  WorkspaceRuntime,
}
