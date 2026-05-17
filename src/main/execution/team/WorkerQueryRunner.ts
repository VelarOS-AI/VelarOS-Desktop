import { type TeamModelRouter } from '@velaros/agent-runtime'

import { AppError } from '@shared/error'
import { logRuntime } from '@shared/logger'
import type {
  AgentRoleId,
  PlanTaskNode,
  SystemConfig,
  TeamModelRouteCategory,
  TeamModelSelectionTrace,
} from '@shared/types'

import type { AgentRunner } from '../../agent/AgentRunner'
import type { ToolContextBuilder } from '../../agent/context/ToolContext'
import type { ConfigService } from '../../config/Service'
import type { ExecutionEventBus } from '../Events'

interface TeamWorkerQueryRunArgs {
  instruction: string
  workerRoleId: AgentRoleId
  workerType: PlanTaskNode['workerType']
  routeCategory: TeamModelRouteCategory
  maxSteps: number
  chatConfig: ConfigService['chatConfig']
  systemConfig: SystemConfig
  workerContext: ReturnType<ToolContextBuilder['buildToolContext']>
  events: ExecutionEventBus
}

interface TeamWorkerQueryResult {
  rawText: string
  trace: TeamModelSelectionTrace
}

/**
 * route / 鉴权 / 配额 / 上下文超限类错误几乎都发生在模型连接建立或首个流块返回之前，
 * 此时 worker 还没有触达任何工具，重试是安全的；其他错误（例如工具中途失败、流断在
 * tool-call 之后）则可能已经在工作区里产生了非幂等副作用，禁止从原始 instruction 重跑。
 */
const PreExecutionFailureKeywords = [
  'authentication',
  'billing',
  'context length',
  'context_length_exceeded',
  'forbidden',
  'insufficient_quota',
  'invalid api key',
  'invalid_api_key',
  'model_not_available',
  'model_not_found',
  'no allowed providers',
  'no providers are available',
  'rate limit',
  'too many requests',
  'unauthorized',
]

class WorkerQueryRunner {
  private readonly log = logRuntime.tag('WorkerQueryRunner')

  constructor(
    private readonly agentRunner: AgentRunner,
    private readonly modelRouter: TeamModelRouter
  ) {}

  async run(args: TeamWorkerQueryRunArgs): Promise<TeamWorkerQueryResult> {
    const firstRoute = this.modelRouter.resolve(
      args.workerType,
      args.routeCategory,
      args.chatConfig,
      args.systemConfig
    )

    try {
      const rawText = await this.agentRunner.query(args.instruction, args.workerContext, {
        roleId: args.workerRoleId,
        maxSteps: args.maxSteps,
        runtimeOverride: firstRoute.runtimeOverride,
        events: args.events,
        streamTextDeltas: true,
      })
      this.modelRouter.markSuccess(firstRoute.runtimeOverride.provider)
      return {
        rawText,
        trace: firstRoute.trace,
      }
    } catch (error) {
      const firstError = AppError.from(error)
      const safeToReplay = this.isPreExecutionFailure(firstError)
      if (!safeToReplay) {
        // 一旦不能确认错误发生在工具触达之前，就放弃 route fallback：从原 instruction 重跑会让
        // apply_patch / shell 等已写过磁盘的非幂等工具被重复触发。
        this.log.warn(
          'worker query failed mid-execution; skipping route fallback to avoid duplicating non-idempotent tool side effects',
          {
            workerType: args.workerType,
            routeCategory: args.routeCategory,
            error: firstError.message,
          }
        )
        this.modelRouter.markFailure(firstRoute.runtimeOverride.provider, firstError.message)
        throw error
      }

      const relaxedRoute = this.modelRouter.createRelaxedOpenRouterRoute(
        firstRoute,
        firstError.message
      )
      if (relaxedRoute) {
        try {
          const rawText = await this.agentRunner.query(args.instruction, args.workerContext, {
            roleId: args.workerRoleId,
            maxSteps: args.maxSteps,
            runtimeOverride: relaxedRoute.runtimeOverride,
            events: args.events,
            streamTextDeltas: true,
          })
          this.modelRouter.markSuccess(relaxedRoute.runtimeOverride.provider)
          return {
            rawText,
            trace: relaxedRoute.trace,
          }
        } catch (relaxedError) {
          this.modelRouter.markFailure(
            relaxedRoute.runtimeOverride.provider,
            AppError.getMessage(relaxedError)
          )
        }
      }

      if (!relaxedRoute) {
        this.modelRouter.markFailure(firstRoute.runtimeOverride.provider, firstError.message)
      }
      const retryRoute = this.modelRouter.resolve(
        args.workerType,
        args.routeCategory,
        args.chatConfig,
        args.systemConfig
      )
      const canRetry = !this.areRoutesEquivalent(retryRoute, firstRoute)

      if (!canRetry) {
        throw error
      }

      const rawText = await this.agentRunner.query(args.instruction, args.workerContext, {
        roleId: args.workerRoleId,
        maxSteps: args.maxSteps,
        runtimeOverride: retryRoute.runtimeOverride,
        events: args.events,
        streamTextDeltas: true,
      })
      this.modelRouter.markSuccess(retryRoute.runtimeOverride.provider)
      return {
        rawText,
        trace: retryRoute.trace,
      }
    }
  }

  private areRoutesEquivalent(
    left: ReturnType<TeamModelRouter['resolve']>,
    right: ReturnType<TeamModelRouter['resolve']>
  ): boolean {
    return (
      left.runtimeOverride.provider === right.runtimeOverride.provider &&
      left.runtimeOverride.model === right.runtimeOverride.model &&
      JSON.stringify(left.runtimeOverride.modelRequestOptions ?? null) ===
        JSON.stringify(right.runtimeOverride.modelRequestOptions ?? null)
    )
  }

  private isPreExecutionFailure(error: AppError): boolean {
    if (error.code === 'NETWORK' || error.code === 'TIMEOUT') {
      return true
    }
    const message = error.message.toLowerCase()
    return PreExecutionFailureKeywords.some((keyword) => message.includes(keyword))
  }
}

export { WorkerQueryRunner }
export type { TeamWorkerQueryResult }
export { WorkerQueryRunner as TeamWorkerQueryRunner }
