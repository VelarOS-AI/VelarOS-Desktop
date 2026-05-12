import { AppError } from '../../shared/error'
import type { CapabilityAutoApprovalNotice, ToolCategoryId } from '../../shared/types'
import type { ToolContext, VelaTool } from '../tools/ToolTypes'
import type { ToolRegistry } from '../tools/ToolRegistry'
import { ToolCategoryDefinitions } from '../tools/ToolCatalog'

type AnyVelaTool = VelaTool<any>

interface ToolExecutionRequest {
  /** 模型生成的 tool call id。 */
  toolCallId: string
  /** 工具名。 */
  toolName: string
  /** 模型生成的工具参数。 */
  args: Record<string, unknown>
  /** 本轮基础 ToolContext。 */
  baseContext: ToolContext
  /** 当前工具独立的取消信号。 */
  abortSignal: AbortSignal
}

interface ToolExecutionPrepared {
  /** 通过 Registry 找到的工具定义。 */
  tool: AnyVelaTool
  /** 为当前工具覆写过 log/abortSignal 的上下文。 */
  toolContext: ToolContext
}

type ToolExecutionDecision =
  | {
      allowed: true
      prepared: ToolExecutionPrepared
    }
  | {
      allowed: false
      error: string
    }

interface ToolExecutionSuccessInput {
  toolName: string
  args: Record<string, unknown>
  output: unknown
  toolContext: ToolContext
}

interface ToolExecutionFailureInput {
  toolName: string
  error: AppError
  isConcurrencySafe: boolean
}

/**
 * 工具执行策略。
 *
 * ToolExecutor 负责排队和并发；本类负责单个工具“能不能执行、怎样执行”：
 * - 查工具是否存在。
 * - 做上下文可见性/权限过滤。
 * - 检测重复工具调用。
 * - 执行 zod 参数校验。
 * - 处理会话级工具类别授权。
 * - 记录 coding session 状态和 sibling cancel 策略。
 */
class ToolExecutionPolicy {
  /** 需要用户首次批准后才能在当前会话持续使用的工具类别。 */
  private readonly sessionApprovalToolCategories = new Set<ToolCategoryId>(['office'])

  constructor(private readonly toolRegistry: ToolRegistry) {}

  /** 准备执行工具；返回 allowed=false 时 ToolExecutor 会把 error 作为 tool result。 */
  prepareExecution(request: ToolExecutionRequest): ToolExecutionDecision {
    const tool = this.toolRegistry.get(request.toolName)
    if (!tool) {
      return {
        allowed: false,
        error: `No such tool: ${request.toolName}`,
      }
    }

    const toolContext = this.createToolContext(
      request.baseContext,
      request.toolName,
      request.abortSignal
    )
    // 某些工具调用可被 CodingSessionTracker 判定为重复，直接返回提示给模型。
    const redundantToolCallMessage = toolContext.codingSession.getRedundantToolCallMessage?.(
      request.toolName,
      request.args
    )
    if (redundantToolCallMessage) {
      return {
        allowed: false,
        error: redundantToolCallMessage,
      }
    }

    // 再走一遍 Registry 可见性过滤，覆盖权限、系统禁用、角色 allowList、isAvailable。
    const available = this.toolRegistry.listAvailable(toolContext, [request.toolName], 'enabled')
    if (!available.some((entry) => entry.name === request.toolName)) {
      return {
        allowed: false,
        error: `Tool is not available in the current context: ${request.toolName}`,
      }
    }

    return {
      allowed: true,
      prepared: {
        tool,
        toolContext,
      },
    }
  }

  /** 执行已经准备好的工具定义。 */
  async executePrepared(
    prepared: ToolExecutionPrepared,
    args: Record<string, unknown>,
    toolName: string
  ): Promise<unknown> {
    // 在执行前用工具自身的 zod schema 校验参数完整性。
    // 当 LLM 流式传输中途被截断时，@ai-sdk 会将不完整的 JSON 解析为
    // 部分对象（例如 blocks 变成空数组），导致工具静默产出损坏的文件。
    // 在这里拦截并抛出 NETWORK 错误，可触发 AgentTurnHelper 的连接重试逻辑。
    const parseResult = prepared.tool.schema.safeParse(args)
    if (!parseResult.success) {
      const issues = parseResult.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')
      throw new AppError(
        'NETWORK',
        `Tool arguments validation failed for "${toolName}" — likely caused by a truncated stream. ` +
          `Schema errors: ${issues}`,
        parseResult.error
      )
    }

    const approvalSkipped = await this.ensureSessionToolApproval({
      toolName,
      toolContext: prepared.toolContext,
    })
    if (approvalSkipped) {
      // 用户拒绝授权时不执行工具，但返回结构化“已跳过”结果给模型。
      this.recordSuccess({
        toolName,
        args,
        output: approvalSkipped,
        toolContext: prepared.toolContext,
      })
      return approvalSkipped
    }

    const output = await prepared.tool.execute(parseResult.data, prepared.toolContext)
    this.recordSuccess({
      toolName,
      args,
      output,
      toolContext: prepared.toolContext,
    })
    return output
  }

  /**
   * 消费当前工具类别对应的 capability auto-approval notice（整会话只产生一次）。
   * 由 ToolExecutor.finalizeResult 调用，结果通过 emitNotice 推给 renderer，不再嵌入工具结果。
   */
  consumePendingAutoApprovalNotice(
    toolName: string,
    toolContext: ToolContext
  ): CapabilityAutoApprovalNotice | null {
    const descriptor = this.toolRegistry.getDescriptor(toolName)
    const categoryId = descriptor?.categoryId
    if (!categoryId) return null
    return toolContext.codingSession.consumePendingAutoApprovalNotice?.(categoryId) ?? null
  }

  /** 记录成功/跳过结果，让 coding session 更新后续提醒和去重状态。 */
  recordSuccess(input: ToolExecutionSuccessInput): void {
    input.toolContext.codingSession.recordToolResult(input.toolName, input.output)
    input.toolContext.codingSession.recordToolCallResult?.(input.toolName, input.args, input.output)
  }

  /**
   * 决定是否取消其他正在运行的 sibling 工具。
   *
   * 规则：
   * - EXECUTION_ABORTED / EXECUTION_DENIED 等终止类错误 → 无条件 abort，不管并发安全性。
   * - 普通 VALIDATION / NOT_FOUND / 工具逻辑错误 → 只报错给模型，不取消其他不相关文件的编辑。
   *   （之前的逻辑是 !isConcurrencySafe 就 abort，导致一个文件找不到目标就杀掉整批编辑。）
   */
  shouldAbortSiblings(input: ToolExecutionFailureInput): boolean {
    // terminal 错误：整个 session 应停止。
    if (this.isTerminalExecutionError(input.error)) return true
    // 非终止错误：不再因普通编辑失败级联取消兄弟工具。
    return false
  }

  /** 这些错误表示执行应整体终止，而不是只作为普通工具错误交给模型修复。 */
  isTerminalExecutionError(error: AppError): boolean {
    return error.code === 'EXECUTION_ABORTED' || error.code === 'EXECUTION_DENIED'
  }

  /** 获取工具所属类别 ID，供 emitToolStart 携带 categoryId 给前端。 */
  getToolCategoryId(toolName: string): ToolCategoryId | null {
    return this.toolRegistry.getDescriptor(toolName)?.categoryId ?? null
  }

  /** 查询工具自己的并发安全声明；声明抛错时按不安全处理。 */
  resolveConcurrencySafe(toolName: string, input: Record<string, unknown>): boolean {
    const definition = this.toolRegistry.get(toolName)
    if (!definition?.isConcurrencySafe) {
      return false
    }

    try {
      return definition.isConcurrencySafe(input)
    } catch (err) {
      // 工具自定义的并发安全判定函数抛错 → 仍然按不安全处理；但必须留下日志，
      // 否则 tool author 永远没办法知道 isConcurrencySafe 实现里挂了什么异常。
      Log.tag('ToolExecutionPolicy').warn('isConcurrencySafe threw, treating tool as unsafe', {
        toolName,
        error: err,
      })
      return false
    }
  }

  /** 对需要会话级批准的工具类别弹确认；批准后同类工具本会话不再重复问。 */
  private async ensureSessionToolApproval(input: {
    toolName: string
    toolContext: ToolContext
  }): Promise<Record<string, unknown> | null> {
    const descriptor = this.toolRegistry.getDescriptor(input.toolName)
    const categoryId = descriptor?.categoryId
    if (!categoryId || !this.sessionApprovalToolCategories.has(categoryId)) {
      return null
    }

    if (input.toolContext.codingSession.hasSessionToolCategoryApproval?.(categoryId)) {
      return null
    }

    if (!input.toolContext.execution) {
      // 没有 execution API 时无法弹确认，因此直接拒绝。
      const categoryLabel = ToolCategoryDefinitions[categoryId]?.label ?? categoryId
      throw new AppError('PERMISSION', `${categoryLabel}工具需要用户批准后才能在当前会话中使用。`)
    }

    const categoryLabel = ToolCategoryDefinitions[categoryId]?.label ?? categoryId

    // awaitConfirmationDecision 不会在拒绝时自动终止执行，模型可以拿到拒绝原因继续处理。
    const decision = await input.toolContext.execution.awaitConfirmationDecision(
      this.formatSessionToolApprovalMessage({
        toolName: input.toolName,
        categoryId,
        categoryLabel,
      }),
      input.toolContext.abortSignal
    )

    if (!decision.approved) {
      return {
        approved: false,
        skipped: true,
        changed: false,
        categoryId,
        toolName: input.toolName,
        rejectionMessage: decision.message,
        message: decision.message?.trim()
          ? `用户拒绝授权 ${categoryLabel} 工具，并说明：${decision.message.trim()}`
          : `用户拒绝授权 ${categoryLabel} 工具。`,
      }
    }

    input.toolContext.codingSession.grantSessionToolCategoryApproval?.(categoryId)
    return null
  }

  /** 生成会话级工具类别授权卡片文案。 */
  private formatSessionToolApprovalMessage(input: {
    toolName: string
    categoryId: ToolCategoryId
    categoryLabel: string
  }): string {
    return [
      '工具授权请求',
      `类型：${input.categoryLabel}`,
      `工具：${input.toolName}`,
      `授权范围：当前会话内的全部 ${input.categoryLabel} 工具`,
      '同意后，本会话内同类工具不再重复询问。',
      '拒绝时可以填写原因；留空时模型会自行决定追问、结束或跳过。',
    ].join('\n')
  }

  /** 为单个工具派生上下文：使用独立 abortSignal 和工具专属日志 tag。 */
  private createToolContext(
    baseContext: ToolContext,
    toolName: string,
    abortSignal: AbortSignal
  ): ToolContext {
    return {
      ...baseContext,
      abortSignal,
      log: Log.tag(`Tool:${toolName}`),
    }
  }
}

export { ToolExecutionPolicy }
export type { ToolExecutionDecision, ToolExecutionPrepared }
