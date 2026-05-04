import { AppError } from '../../shared/error'
import type { ToolCategoryId } from '../../shared/types'
import type { ToolContext, VelaTool } from '../tools/ToolTypes'
import type { ToolRegistry } from '../tools/ToolRegistry'
import { ToolCategoryDefinitions } from '../tools/ToolCatalog'

type AnyVelaTool = VelaTool<any>

interface ToolExecutionRequest {
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  baseContext: ToolContext
  abortSignal: AbortSignal
}

interface ToolExecutionPrepared {
  tool: AnyVelaTool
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

class ToolExecutionPolicy {
  private readonly sessionApprovalToolCategories = new Set<ToolCategoryId>(['office'])

  constructor(private readonly toolRegistry: ToolRegistry) {}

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

  recordSuccess(input: ToolExecutionSuccessInput): void {
    input.toolContext.codingSession.recordToolResult(input.toolName, input.output)
    input.toolContext.codingSession.recordToolCallResult?.(input.toolName, input.args, input.output)
  }

  shouldAbortSiblings(input: ToolExecutionFailureInput): boolean {
    return !input.isConcurrencySafe || this.isTerminalExecutionError(input.error)
  }

  isTerminalExecutionError(error: AppError): boolean {
    return error.code === 'EXECUTION_ABORTED' || error.code === 'EXECUTION_DENIED'
  }

  resolveConcurrencySafe(toolName: string, input: Record<string, unknown>): boolean {
    const definition = this.toolRegistry.get(toolName)
    if (!definition?.isConcurrencySafe) {
      return false
    }

    try {
      return definition.isConcurrencySafe(input)
    } catch {
      return false
    }
  }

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
      const categoryLabel = ToolCategoryDefinitions[categoryId]?.label ?? categoryId
      throw new AppError('PERMISSION', `${categoryLabel}工具需要用户批准后才能在当前会话中使用。`)
    }

    const categoryLabel = ToolCategoryDefinitions[categoryId]?.label ?? categoryId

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
