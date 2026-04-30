import { AppError } from '../../shared/error'
import type { ToolContext, VelaTool } from '../tools/ToolTypes'
import type { ToolRegistry } from '../tools/ToolRegistry'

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
    const output = await prepared.tool.execute(args, prepared.toolContext)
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
    input.toolContext.codingSession.recordToolCallResult?.(
      input.toolName,
      input.args,
      input.output
    )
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
