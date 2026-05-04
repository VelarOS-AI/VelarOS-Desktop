/**
 * AgentRunnerTypes — AgentRunner 构造函数依赖聚合接口
 *
 * 将原本 14 个扁平构造参数分三组聚合，降低 AgentRunner 参数列表复杂度，
 * 同时不改变任何运行时行为。
 *
 * 分组说明：
 *  - AgentRunnerComponents   — Agent 执行引擎内部组件（循环/上下文/profile）
 *  - AgentRunnerDomainServices — 主进程域服务（memory/knowledge/system/workspace）
 *  - AgentRunnerInfrastructure — 基础设施层（browser/config/toolRegistry）
 */

import type {
  AgentCodingContextCoordinator,
  AgentContextHelper,
  AgentQueryLoop,
  AgentRuntimeHelper,
  AgentSingleModeStreamLoop,
  SingleModeAgentProfile,
} from './AgentHelper'
import type { KnowledgeDomainService } from '../domain/knowledge'
import type { MemoryDomainService } from '../domain/memory'
import type { SystemDomainService } from '../domain/system'
import type { WorkspaceDomainService, WorkspaceRootService } from '../domain/workspace'
import type { ConfigService } from '../services/config/ConfigService'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type { ToolBrowserRuntimeApi } from '../tools/ToolTypes'

/** Agent 执行引擎内部组件 */
export interface AgentRunnerComponents {
  runtimeHelper: AgentRuntimeHelper
  contextHelper: AgentContextHelper
  codingContextCoordinator: AgentCodingContextCoordinator
  singleModeStreamLoop: AgentSingleModeStreamLoop
  queryLoop: AgentQueryLoop
  singleModeProfile: SingleModeAgentProfile
}

/** 主进程域服务 */
export interface AgentRunnerDomainServices {
  memoryDomainService: MemoryDomainService
  knowledgeDomainService: KnowledgeDomainService
  systemDomainService: SystemDomainService
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
}

/** 基础设施层 */
export interface AgentRunnerInfrastructure {
  browserRuntime: ToolBrowserRuntimeApi
  configService: ConfigService
  toolRegistry: ToolRegistry
}
