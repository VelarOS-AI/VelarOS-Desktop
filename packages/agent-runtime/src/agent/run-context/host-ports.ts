// 域：提示词 / 轮次上下文装配（prompt-context-assembly）的**宿主边界端口**
// （宪章 §12.2 窄端口注入，仿 agent/runner/host-ports 模板）。
//
// 运行上下文装配本体 host 无关，只认端口不认实现：流经的工具上下文、代码会话读取子面、
// 知识召回上下文构建、编码信号强度判定、工作区授权根服务。Desktop 在装配处
// （execution/Runtime.ts）注入具体实现——其 ToolContext / ToolContextBuilder /
// KnowledgeContext（@velaros/memory）/ WorkspaceRootService 等**结构上满足**这些端口，
// 方法逆变吸收更宽的具体面。这样 kernel 不把 Desktop 具体服务、也不把 @velaros/memory
// 拖进内核（记忆经端口接入，kernel 对 @velaros/memory 零 import）。
import type { KnowledgeSearchResult, ToolCategoryId } from '@velaros/core/types'

import type { CodingContextSignals } from '../CodingContext'
import type {
  PromptStateCodingSession,
  PromptStateExecutionApi,
  PromptStateToolContext,
} from '../PromptState'

/**
 * 运行上下文读取的代码会话子面。
 *
 * 叠在提示词构建器约束的 {@link PromptStateCodingSession} 之上，补齐轮次载荷所需的
 * active 工具类别读取。Desktop 真实 `ToolCodingSessionApi`（更宽）结构上满足。
 */
export interface RunContextCodingSession extends PromptStateCodingSession {
  getActiveToolCategories(): ToolCategoryId[]
}

/**
 * 运行上下文装配流经的工具上下文端口。
 *
 * 结构上是 Desktop `ToolContext` 的**装配实际读取/透传子集**，叠在提示词构建器的
 * {@link PromptStateToolContext} 约束之上（`execution` 由非空交互会话端口 `interaction`
 * 派生，故此处放宽为交互面 + 补齐轮次载荷读取的 `listTools` / `hasWorkspaceRoot`）。
 * Desktop 真实 ToolContext（更宽）结构上满足。
 */
export type RunContextToolContext = Omit<
  PromptStateToolContext,
  'codingSession' | 'execution'
> & {
  codingSession: RunContextCodingSession
  interaction: PromptStateExecutionApi
  dispatchSubAgent?: LooseOptional<unknown>
  hasWorkspaceRoot(): boolean
  listTools(): ReadonlyArray<{ name: string }>
}

/**
 * 知识召回上下文构建端口。
 *
 * 记忆产品域（@velaros/memory 的 `KnowledgeContext`）注入具体实现；kernel 侧只认端口，
 * 保持「kernel 对 @velaros/memory 零 import」不变量（宪章 §7）。
 */
export interface RunContextKnowledgeHelper {
  buildKnowledgeRecallContext(results: KnowledgeSearchResult[]): Nullable<string>
  buildCodeRecallContext(results: KnowledgeSearchResult[]): Nullable<string>
}

/**
 * 编码信号强度判定端口。
 *
 * Desktop `ToolContextBuilder`（40 字段 DI）继续留在桌面胶水层构建工具上下文，
 * 只经此端口向运行上下文透出「信号是否足够强」的判定。
 */
export interface RunContextCodingSignalHelper {
  hasStrongCodingSignals(signals: Nullable<CodingContextSignals>): boolean
}

/**
 * 工作区授权所需的根服务端口。
 *
 * Desktop `WorkspaceRootService` 结构上满足；`getExecutionRootPath` 为可选——某些宿主
 * （scratch 执行根不在注册表内）不提供时，执行根解析降级为 null。
 */
export interface WorkspaceAuthorizationRootService {
  resolveWorkspaceRootPath(sessionId: string, path: string): string
  resolveWorkspaceAuthorizationRootPath(sessionId: string, path?: string): string
  getActiveRootPath(sessionId: string): Nullable<string>
  findProjectRootForPath(sessionId: string, path: string): Nullable<string>
  getExecutionRootPath?: (sessionId?: string) => string
}
