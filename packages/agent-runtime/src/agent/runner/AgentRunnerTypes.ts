/**
 * 智能体宿主构造函数依赖聚合接口。
 *
 * 将原本扁平构造参数分三组聚合，降低 AgentRunner 参数列表复杂度，同时不改变任何运行时行为。
 * 域服务/基础设施均为窄端口（见 host-ports），Desktop 具体服务结构上满足。
 *
 * 分组说明：
 *  - 运行组件：智能体执行引擎内部组件（循环、上下文、角色配置）
 *  - 领域服务：记忆、知识、系统和工作区端口
 *  - 基础设施：浏览器、配置、工具注册表、沙箱服务与 Crew 工厂
 */

import type { ComputerSidecarManager } from '@velaros/computer-runtime'

import type { ExecutionEventBus } from '../../kernel/execution/ExecutionEventBus'
import type { CodingContextCoordinator } from '../CodingContext'
import type { PrimaryAgentProfile } from '../PrimaryAgentProfile'
import type { QueryLoop } from '../QueryLoop'
import type { SoloStreamLoop } from '../SoloLoop'

import type {
  RunnerBrowserRuntime,
  RunnerChatStateStore,
  RunnerCodingSessionPolicyBundle,
  RunnerConfigService,
  RunnerHostExecutionSandboxService,
  RunnerKnowledgeDomainService,
  RunnerMemoryDomainService,
  RunnerSubAgentDispatcher,
  RunnerSystemDomainService,
  RunnerToolContext,
  RunnerToolContextBuilder,
  RunnerToolRegistry,
  RunnerWorkspaceCrewBrowserLeaseCoordinatorFactory,
  RunnerWorkspaceCrewDebugSnapshotListener,
  RunnerWorkspaceCrewRuntimeFactory,
  RunnerWorkspaceDomainService,
  RunnerWorkspaceKernelRegistry,
  RunnerWorkspaceRootService,
  RunnerWorkspaceSandboxService,
  RunnerWorkspaceWritebackCoordinator,
} from './host-ports'
import type { ModelRuntime } from './ModelRuntime'

/** 智能体执行引擎内部组件 */
export interface AgentRunnerComponents<TToolContext extends RunnerToolContext> {
  runtimeHelper: ModelRuntime
  contextHelper: RunnerToolContextBuilder<TToolContext>
  codingContextCoordinator: CodingContextCoordinator
  primaryAgentStreamLoop: SoloStreamLoop<TToolContext, ExecutionEventBus>
  queryLoop: QueryLoop<TToolContext, ExecutionEventBus>
  primaryAgentProfile: PrimaryAgentProfile
  subAgentDispatcher: RunnerSubAgentDispatcher<TToolContext>
}

/** 域服务端口束 */
export interface AgentRunnerDomainServices {
  memoryDomainService: RunnerMemoryDomainService
  knowledgeDomainService: RunnerKnowledgeDomainService
  systemDomainService: RunnerSystemDomainService
  workspaceRootService: RunnerWorkspaceRootService
  workspaceDomainService: RunnerWorkspaceDomainService
  workspaceKernelRegistry: RunnerWorkspaceKernelRegistry
  workspaceSandboxService: RunnerWorkspaceSandboxService
  workspaceWritebackCoordinator: RunnerWorkspaceWritebackCoordinator
}

/** 基础设施端口束 */
export interface AgentRunnerInfrastructure {
  browserRuntime: RunnerBrowserRuntime
  configService: RunnerConfigService
  toolRegistry: RunnerToolRegistry
  chatStateStore: RunnerChatStateStore
  /** 宿主/系统命令沙盒生命周期服务（原本 AgentRunner 内部 new，改为宿主注入）。 */
  hostSandboxService: RunnerHostExecutionSandboxService
  /** 桌面编码会话策略束，注入基类追踪器。 */
  codingSessionPolicy: RunnerCodingSessionPolicyBundle
  /** Crew 运行时与浏览器租约工厂（本体留壳，宿主注入）。 */
  createWorkspaceCrewRuntime: RunnerWorkspaceCrewRuntimeFactory
  createWorkspaceCrewBrowserLeaseCoordinator: RunnerWorkspaceCrewBrowserLeaseCoordinatorFactory
  onWorkspaceCrewDebugSnapshotChanged?: RunnerWorkspaceCrewDebugSnapshotListener
  /**
   * 桌面控制（Computer Use）sidecar；可选。未注入时 AgentRunner 会按需懒创建一个
   * 进程级单例，从不在导入或测试期主动启动子进程（懒启动）。
   */
  computerRuntime?: ComputerSidecarManager
}
