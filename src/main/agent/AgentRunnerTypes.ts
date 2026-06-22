/**
 * 智能体宿主构造函数依赖聚合接口。
 *
 * 将原本 14 个扁平构造参数分三组聚合，降低 AgentRunner 参数列表复杂度，
 * 同时不改变任何运行时行为。
 *
 * 分组说明：
 *  - 运行组件：智能体执行引擎内部组件（循环、上下文、角色配置）
 *  - 领域服务：主进程记忆、知识、系统和工作区服务
 *  - 基础设施：浏览器、配置和工具注册表
 */

import type {
  CodingContextCoordinator,
  QueryLoop,
  SoloProfile,
  SoloStreamLoop,
} from '@velaros/agent-runtime'
import type { ComputerSidecarManager } from '@velaros/computer-runtime'
import type { ChatWorkspaceCrewDebugSnapshotChangedEvent } from '@velaros/core/types'
import type { KnowledgeDomain, MemoryDomain } from '@velaros/memory'

import type { ConfigService } from '../config/Service'
import type { DevWorkbenchDomainService } from '../execution/devWorkbench/Domain'
import type { ExecutionEventBus } from '../execution/Events'
import type { ChatStateStore } from '../storage/chat/StateStore'
import type { SystemDomainService } from '../system/domain/Service'
import type { SystemSafetyService } from '../system/safety/SystemSafetyService'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type { ToolBrowserRuntimeApi, ToolContext } from '../tools/ToolTypes'
import type {
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
} from '../workspace/domain'
import type {
  WorkspaceSandboxService,
  WorkspaceWritebackCoordinator,
} from '../workspace/sandbox'

import type { ToolContextBuilder } from './context/ToolContext'
import type { ModelRuntime } from './ModelRuntime'
import type { SubAgentDispatcher } from './SubAgentDispatcher'

/** 智能体执行引擎内部组件 */
export interface AgentRunnerComponents {
  runtimeHelper: ModelRuntime
  contextHelper: ToolContextBuilder
  codingContextCoordinator: CodingContextCoordinator
  primaryAgentStreamLoop: SoloStreamLoop<ToolContext, ExecutionEventBus>
  queryLoop: QueryLoop<ToolContext, ExecutionEventBus>
  primaryAgentProfile: SoloProfile
  subAgentDispatcher: SubAgentDispatcher
}

/** 主进程域服务 */
export interface AgentRunnerDomainServices {
  memoryDomainService: MemoryDomain
  knowledgeDomainService: KnowledgeDomain
  devWorkbenchDomainService: DevWorkbenchDomainService
  systemDomainService: SystemDomainService
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
  workspaceKernelRegistry: WorkspaceKernelRegistry
  workspaceSandboxService: WorkspaceSandboxService
  workspaceWritebackCoordinator: WorkspaceWritebackCoordinator
}

/** 基础设施层 */
export interface AgentRunnerInfrastructure {
  browserRuntime: ToolBrowserRuntimeApi
  configService: ConfigService
  toolRegistry: ToolRegistry
  chatStateStore: ChatStateStore
  systemSafetyService?: SystemSafetyService
  onWorkspaceCrewDebugSnapshotChanged?: (event: ChatWorkspaceCrewDebugSnapshotChangedEvent) => void
  /**
   * 桌面控制（Computer Use）sidecar；可选。未注入时 AgentRunner 会按需懒创建一个
   * 进程级单例，从不在导入或测试期主动启动子进程（懒启动）。
   */
  computerRuntime?: ComputerSidecarManager
}
