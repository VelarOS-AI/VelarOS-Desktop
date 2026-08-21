import type { ToolContractExecutionContext } from '@velaros-ai/agent/node'

import type { WebConversationBinding } from '@velaros/ipc'

/**
 * 一条网页会话的宿主侧执行绑定。
 *
 * `runInSessionScope` 是必需的而不是锦上添花：网页会话的工作区根按 sessionId 隔离，工具执行
 * 必须跑在那个作用域里，否则两个官网标签页会互相看见对方的项目根。
 */
export interface WebConversationSessionBinding<
  TContext extends ToolContractExecutionContext = ToolContractExecutionContext,
> {
  readonly toolContext: TContext
  readonly allowedToolNames: readonly string[]
  readonly abortController: AbortController
  readonly runInSessionScope: <T>(run: () => Promise<T>) => Promise<T>
}

/**
 * 网页会话的宿主端口。
 *
 * **为什么要有这一层**：`WebConversationToolService` 原先直接吃 12 个 Desktop 运行时成员
 * （contextHelper / primaryAgentProfile / config / memory×2 / knowledge / system / workspace×3 /
 * browserRuntime / dispatchSubAgent），而它们**全部只服务于同一件事**——造一条会话的
 * ToolContext。一个需要 12 个宿主运行时的东西不可能是可插拔的：它不是「写在别处的模块」，
 * 只是「写在别处的 Desktop 代码」。
 *
 * 收敛成两个动词之后，网页桥的领域部分（wire 形状映射、per-host 目录投影、租约语义）就只依赖
 * 这个端口 + 一个结构化工具注册表，换宿主实现这两格即可原样接走。
 */
export interface WebConversationSessionPort<
  TContext extends ToolContractExecutionContext = ToolContractExecutionContext,
> {
  /**
   * 宿主追加的隐藏工具名。
   *
   * 「网页会话不该看见哪些**领域**工具」是包内知识（本地 loop、后台 job），但「本机的 web
   * 类别里具体有哪些工具」是**宿主目录**的知识。让包去查宿主目录，等于为了几个名字把整份
   * 工具目录（连同它拖进来的 Electron）绑进领域层——探针也会因此起不来。
   */
  readonly hostHiddenToolNames: readonly string[]

  /**
   * 影响工具面的配置指纹；变了就重建绑定。
   *
   * 由宿主计算而不是包内计算：哪些配置会改变工具面是**宿主的知识**（Desktop 是禁用工具集 +
   * 权限确认档 + 空间），包里猜一份必然与宿主的真实配置面漂移。
   */
  fingerprint(workspaceSpace: WebConversationBinding['workspaceSpace']): string

  /** 造一条会话的执行绑定。`hiddenToolNames` 是网页 host 投影要求隐藏的工具。 */
  build(input: {
    readonly sessionId: string
    readonly workspaceSpace: WebConversationBinding['workspaceSpace']
    readonly hiddenToolNames: readonly string[]
  }): WebConversationSessionBinding<TContext>
}
