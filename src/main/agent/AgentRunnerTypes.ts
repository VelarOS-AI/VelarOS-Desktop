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
  CodingContextCoordinator,
  QueryLoop,
  SoloProfile,
  SoloStreamLoop,
} from '@velaros/agent-runtime'
import type { KnowledgeDomain, MemoryDomain } from '@velaros/memory-knowledge'

import type { ConfigService } from '../config/Service'
import type { SelfIterationDomainService } from '../selfIteration/Domain'
import type { SystemDomainService } from '../system/domain/Service'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type { ToolBrowserRuntimeApi } from '../tools/ToolTypes'
import type {
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
} from '../workspace/domain'

import type { ToolContextBuilder } from './context/ToolContext'
import type { ModelRuntime } from './runtime/ModelRuntime'

/** Agent 执行引擎内部组件 */
export interface AgentRunnerComponents {
  runtimeHelper: ModelRuntime
  contextHelper: ToolContextBuilder
  codingContextCoordinator: CodingContextCoordinator
  soloModeStreamLoop: SoloStreamLoop
  queryLoop: QueryLoop
  soloModeProfile: SoloProfile
}

/** 主进程域服务 */
export interface AgentRunnerDomainServices {
  memoryDomainService: MemoryDomain
  knowledgeDomainService: KnowledgeDomain
  selfIterationDomainService: SelfIterationDomainService
  systemDomainService: SystemDomainService
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
  workspaceKernelRegistry: WorkspaceKernelRegistry
}

/** 基础设施层 */
export interface AgentRunnerInfrastructure {
  browserRuntime: ToolBrowserRuntimeApi
  configService: ConfigService
  toolRegistry: ToolRegistry
}
