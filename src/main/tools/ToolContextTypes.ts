// Desktop 工具宿主的记忆、浏览器、项目与原生能力类型。

import type { ToolSchedulingApi } from '@mods/scheduled-tasks/main/tools/SchedulingContextTypes'
import type { ToolSystemApi } from '@mods/system/main/context/SystemContextTypes'
import type { KernelToolContext, ToolCodingSessionApi } from '@velaros-ai/agent'
import type { ChatPromptFeatureId } from '@velaros-ai/agent/protocol'
import type { ToolComputerApi } from '@velaros-ai/computer/tools'
import type { MemoryApi } from '@velaros-ai/memory'
import type { OfficeHostApi } from '@velaros-ai/office/contracts'
import type { ProjectReadFileResult, ProjectSandboxPort } from '@velaros-ai/project'
import type { ProjectToolApi } from '@velaros-ai/project/agent'

import type { FeedbackServiceApi } from '../platform/application/services/FeedbackService'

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
  ToolSkillsApi,
  WaitToolBackgroundJobsInput,
} from '@velaros-ai/agent'
export type {
  ProjectAuthorizationDecision,
  ProjectMutationAuthorizationInput,
  ProjectMutationAuthorizationScope,
  ProjectSandboxChildInput,
  ProjectSandboxMode as ToolProjectSandboxMode,
} from '@velaros-ai/project'

type ToolProjectSandboxApi = ProjectSandboxPort

// ── 扩展面域 API re-export ───────────────────────────────────────────────────
export type { ToolComputerApi } from '@velaros-ai/computer/tools'
export type ToolMemoryApi = MemoryApi
export type { BrowserPageState, ToolBrowserApi, ToolBrowserRuntimeApi } from './ToolBrowserTypes'
export type { ToolSchedulingApi } from '@mods/scheduled-tasks/main/tools/SchedulingContextTypes'
export type { ToolSystemApi } from '@mods/system/main/context/SystemContextTypes'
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
} from '@velaros-ai/agent/protocol'

export interface DesktopToolProjectApi extends ProjectToolApi {
  readFile: (
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ) => Promise<ProjectReadFileResult>
  readFiles: (
    paths: string[],
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ) => Promise<ProjectReadFileResult[]>
}

export type DesktopToolCodingSessionApi = ToolCodingSessionApi

/**
 * Desktop 宿主专属扩展面。
 *
 * 宿主注入记忆、浏览器、项目与原生能力，工具按声明取得上下文切片。
 *
 * **本接口的每个域槽位都是受权限约束的能力，不是白拿的字段**：工具运行期拿到的是
 * `ToolContextProjection` 按其声明（权限 + 注册类别）投影出的收窄版本，未授予的槽位访问即抛
 * `PERMISSION`。**新增槽位必须同步登记进 `ToolCapabilitySlotNames`**，否则它默认对所有工具敞开，
 * 等于给整套权限声明再开一个后门。
 */
interface DesktopToolContextExtensions {
  /** Project 能力由 Desktop 组装根注入，不属于 Kernel 核心上下文。 */
  project: DesktopToolProjectApi
  /** Project 沙箱同样由能力宿主注入，Kernel 不拥有其生命周期。 */
  workspaceSandbox?: ToolProjectSandboxApi
  /** 当前产品作用域是否已绑定项目根。 */
  hasProjectRoot: () => boolean
  /** 当前产品作用域是否有可用的 Browser site runtime。 */
  isBrowserModeActive: () => boolean
  /** Prompt feature 的服务端可用性门；owner Mod 未激活时必须拒绝写入会话。 */
  promptFeatures: {
    isAvailable: (feature: ChatPromptFeatureId) => boolean
  }
  /** 记忆 API。 */
  memory: ToolMemoryApi
  /** 官方问题反馈 API；轻量测试/裁剪运行时未接入时为空。 */
  feedback?: FeedbackServiceApi
  /** 浏览器 API。 */
  browser: ToolBrowserApi
  /** Office 只通过这组窄宿主端口组合 Project 与 System 能力。 */
  office: OfficeHostApi
  /** 定时任务管理 API；后台/测试上下文未注入 scheduler 时为空。 */
  scheduling?: ToolSchedulingApi
  /** 桌面控制（Computer Use）API。 */
  computer: ToolComputerApi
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
