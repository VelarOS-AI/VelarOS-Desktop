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
  onStep?: (turn: number) => void
  requestAdditionalSteps?: (usedSteps: number, maxSteps: number) => number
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
  'context window',
  'forbidden',
  'insufficient_quota',
  'invalid api key',
  'invalid_api_key',
  'model_not_available',
  'model_not_found',
  'maximum context',
  'no allowed providers',
  'no providers are available',
  'rate limit',
  'too many requests',
  'too many tokens',
  'unauthorized',
]

class WorkerQueryRunner {
  private readonly log = logRuntime.tag('WorkerQueryRunner')

  constructor(
    private readonly agentRunner: AgentRunner,
    private readonly modelRouter: TeamModelRouter
  ) {}

  public async run(args: TeamWorkerQueryRunArgs): Promise<TeamWorkerQueryResult> {
    const startedAt = Date.now()
    this.log.info('team worker query start', {
      workerType: args.workerType,
      routeCategory: args.routeCategory,
    })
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
        onStep: args.onStep,
        requestAdditionalSteps: args.requestAdditionalSteps,
      })
      this.modelRouter.markSuccess(firstRoute.runtimeOverride.provider)
      this.log.info('team worker query end', {
        workerType: args.workerType,
        status: 'completed',
        durationMs: Date.now() - startedAt,
      })
      return {
        rawText,
        trace: firstRoute.trace,
      }
    } catch (error) {
      const firstError = AppError.from(error)
      const safeToReplay = this.isPreExecutionFailure(firstError)
      if (!safeToReplay) {
        // 一旦不能确认错误发生在工具触达之前，就放弃路线兜底：从原指令重跑会让
        // 已写过磁盘的非幂等工具被重复触发。
        this.log.warn('执行单元查询在执行中失败，跳过路线兜底以避免重复触发非幂等工具副作用', {
          workerType: args.workerType,
          routeCategory: args.routeCategory,
          code: firstError.code,
        })
        this.modelRouter.markFailure(firstRoute.runtimeOverride.provider, firstError.message)
        this.log.warn('team worker query end', {
          workerType: args.workerType,
          status: 'error',
          code: firstError.code,
          durationMs: Date.now() - startedAt,
        })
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
            onStep: args.onStep,
            requestAdditionalSteps: args.requestAdditionalSteps,
          })
          this.modelRouter.markSuccess(relaxedRoute.runtimeOverride.provider)
          this.log.info('team worker query end', {
            workerType: args.workerType,
            status: 'completed',
            durationMs: Date.now() - startedAt,
          })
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
        this.log.warn('team worker query end', {
          workerType: args.workerType,
          status: 'error',
          code: firstError.code,
          durationMs: Date.now() - startedAt,
        })
        throw error
      }

      try {
        const rawText = await this.agentRunner.query(args.instruction, args.workerContext, {
          roleId: args.workerRoleId,
          maxSteps: args.maxSteps,
          runtimeOverride: retryRoute.runtimeOverride,
          events: args.events,
          streamTextDeltas: true,
          onStep: args.onStep,
          requestAdditionalSteps: args.requestAdditionalSteps,
        })
        this.modelRouter.markSuccess(retryRoute.runtimeOverride.provider)
        this.log.info('team worker query end', {
          workerType: args.workerType,
          status: 'completed',
          durationMs: Date.now() - startedAt,
        })
        return {
          rawText,
          trace: retryRoute.trace,
        }
      } catch (retryError) {
        const appError = AppError.from(retryError)
        this.log.warn('team worker query end', {
          workerType: args.workerType,
          status: 'error',
          code: appError.code,
          durationMs: Date.now() - startedAt,
        })
        throw retryError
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
      JSON.stringify(toNullable(left.runtimeOverride.modelRequestOptions)) ===
        JSON.stringify(toNullable(right.runtimeOverride.modelRequestOptions))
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
