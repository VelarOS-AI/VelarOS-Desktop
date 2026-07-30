// 工具执行上下文（Desktop host 面）。
//
// 核心面 KernelToolContext 已入 @velaros-ai/agent 的 tool-library（host 无关、零 memory/browser）。
// 本文件只保留 Desktop 扩展面——记忆/知识（记忆产品域）、浏览器（Ring 2 卫星域）、定时任务/桌面控制/
// 委派治理（宿主产品域）、host 命令沙盒（host-coupled）、以及覆盖 system 追加 Electron 通知能力——
// 并为存量消费者从 tools 面稳定 re-export 核心面契约。

import type {
  CodingSessionSnapshot,
  KernelToolContext,
  ToolCodingSessionApi,
} from '@velaros-ai/agent'
import type { GameCapability } from '@velaros-ai/game/composition'
import type { WorkspaceReadFileResult } from '@velaros-ai/workspace'
import type {
  WorkspaceToolCodingSessionApi,
  WorkspaceToolContext,
  WorkspaceToolWorkspaceApi,
} from '@velaros-ai/workspace/agent'

import type { HostExecutionSandbox } from '../execution/sandbox'
import type { WorkspaceCrewToolContext } from '../workspace/crew/WorkspaceCrewContracts'

import type { ToolComputerApi } from './context/ComputerContextTypes'
import type { ToolGovernanceApi } from './context/GovernanceContextTypes'
import type { ToolKnowledgeApi } from './context/KnowledgeContextTypes'
import type { ToolMemoryApi } from './context/MemoryContextTypes'
import type { ToolSchedulingApi } from './context/SchedulingContextTypes'
import type { ToolSystemApi } from './context/SystemContextTypes'
import type { ToolBrowserApi } from './ToolBrowserTypes'

// ── 核心面契约 re-export（存量消费者仍从 tools 面拿；单一权威在 tool-library）─────────
export type {
  CancelToolBackgroundJobInput,
  CodingSessionSnapshot,
  KernelToolContext,
  ReadToolBackgroundJobOutputInput,
  SubAgentDispatchInput,
  SubAgentOptions,
  SubAgentRuntimeOverride,
  SubAgentToolCategoryRequestResult,
  ToolActiveContextApi,
  ToolBackgroundJobOutputSnapshot,
  ToolCodingSessionApi,
  ToolConversationContextApi,
  ToolRoleApi,
  ToolRoleSkillReadResult,
  ToolRuntimeApi,
  ToolRuntimeEvidenceApi,
  ToolSkillsApi,
  WaitToolBackgroundJobsInput,
} from '@velaros-ai/agent'
export type {
  WorkspaceSandboxMode as ToolWorkspaceSandboxMode,
  WorkspaceAuthorizationDecision,
  WorkspaceMutationAuthorizationInput,
  WorkspaceMutationAuthorizationScope,
  WorkspaceSandboxChildInput,
} from '@velaros-ai/workspace'

export type ToolWorkspaceSandboxApi = NonNullable<WorkspaceToolContext['workspaceSandbox']>

// ── 扩展面域 API re-export ───────────────────────────────────────────────────
export type { ToolComputerApi } from './context/ComputerContextTypes'
export type {
  DelegationInspectionInput,
  DelegationInspectionResult,
  ToolGovernanceApi,
} from './context/GovernanceContextTypes'
export type { ToolKnowledgeApi } from './context/KnowledgeContextTypes'
export type { ToolMemoryApi } from './context/MemoryContextTypes'
export type { ToolSchedulingApi } from './context/SchedulingContextTypes'
export type { ToolSystemApi } from './context/SystemContextTypes'
export type { BrowserPageState, ToolBrowserApi, ToolBrowserRuntimeApi } from './ToolBrowserTypes'
export type {
  AgentConfig,
  AgentDeveloperContext,
  AgentEvent,
  ToolAvailabilityScope,
  ToolCategoryId,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolExecutionApi,
  ToolPermission,
} from '@velaros-ai/core/types'

export interface DesktopToolWorkspaceApi extends WorkspaceToolWorkspaceApi {
  readFile: (
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ) => Promise<WorkspaceReadFileResult>
  readFiles: (
    paths: string[],
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ) => Promise<WorkspaceReadFileResult[]>
}

export type ToolWorkspaceApi = DesktopToolWorkspaceApi

export type DesktopToolCodingSessionApi = Omit<ToolCodingSessionApi, 'getSnapshot'> &
  Omit<WorkspaceToolCodingSessionApi, 'getSnapshot'> & {
    getSnapshot: () => CodingSessionSnapshot &
      ReturnType<WorkspaceToolCodingSessionApi['getSnapshot']>
  }

// ── Desktop 宿主专属：host 命令沙盒（host-coupled 类型，留守 desktop）─────────────
export interface HostSandboxChildInput {
  sessionId?: string
  ownerExecutionId: string
  ownerAgentId?: LooseOptional<string>
  ownerTaskId?: LooseOptional<string>
  parentSandboxId?: LooseOptional<string>
}

/** 宿主/系统命令沙盒作用域；不作为模型可调用的工具暴露。 */
export interface ToolHostSandboxApi {
  current: HostExecutionSandbox
  createChildSandbox: (input: HostSandboxChildInput) => Promise<HostExecutionSandbox>
  cleanupSandbox: (sandbox: HostExecutionSandbox) => Promise<void>
}

/**
 * Desktop 宿主专属扩展面。
 *
 * 承载核心面刻意排除的域槽位：记忆 / 知识（记忆产品域，kernel 零 import）、浏览器（Ring 2 卫星域）、
 * 定时任务 / 桌面控制 / 委派治理（宿主产品域）、host 命令沙盒（host-coupled）、以及覆盖 system 追加
 * Electron 宿主专属能力（sendNotification）。desktop-product 工具绑定完整 `ToolContext`；memory / browser
 * 各自包的工具本就绑自己的上下文切片，不受本分层影响。
 */
export interface DesktopToolContextExtensions {
  /** Workspace 能力由 Desktop 组装根注入，不属于 Kernel 核心上下文。 */
  workspace: DesktopToolWorkspaceApi
  /** Workspace 沙箱同样由能力宿主注入，Kernel 不拥有其生命周期。 */
  workspaceSandbox?: ToolWorkspaceSandboxApi
  /** Desktop 多项目 Crew 的产品委托端口；只向 principal 运行注入。 */
  workspaceCrew?: WorkspaceCrewToolContext
  /** 当前产品作用域是否已绑定项目根。 */
  hasWorkspaceRoot: () => boolean
  /** 当前产品作用域是否有可用的 Browser site runtime。 */
  isBrowserModeActive: () => boolean
  /** 记忆 API。 */
  memory: ToolMemoryApi
  /** 知识 API。 */
  knowledge: ToolKnowledgeApi
  /** 浏览器 API。 */
  browser: ToolBrowserApi
  /** 当前项目会话的游戏清单、运行时与语义编辑能力。 */
  game: GameCapability['toolApi']
  /** 定时任务管理 API；后台/测试上下文未注入 scheduler 时为空。 */
  scheduling?: ToolSchedulingApi
  /** 桌面控制（Computer Use）API。 */
  computer: ToolComputerApi
  /** 委派治理 API。 */
  governance: ToolGovernanceApi
  /** 当前任务级 host execution sandbox scope；系统命令未指定 cwd 时使用。 */
  hostSandbox?: ToolHostSandboxApi
  /** 系统 API（含 Electron 宿主专属 sendNotification）；覆盖核心面 host 无关的 SystemToolSystemApi。 */
  system: ToolSystemApi
}

/**
 * 完整工具执行上下文（Desktop host 面）= 核心面（去 system）& Desktop 扩展面。
 *
 * 结构上等价旧扁平 ToolContext：system 收敛到含 sendNotification 的 ToolSystemApi，其余字段逐一不变。
 * ToolExecutor / ToolRegistry 及全部工具运行期仍拿到这一份完整上下文；核心面绑定的 generic 工具装配
 * 进本上下文靠 TContext 逆变无摩擦兼容。
 */
export type ToolContext = Omit<KernelToolContext, 'system' | 'codingSession'> &
  DesktopToolContextExtensions & {
    codingSession: DesktopToolCodingSessionApi
  }
