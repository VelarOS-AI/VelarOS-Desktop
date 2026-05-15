import { type TeamModelRouter } from '@velaros/agent-runtime'

import { AppError } from '@shared/error'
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

class WorkerQueryRunner {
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
}

export { WorkerQueryRunner }
export type { TeamWorkerQueryResult }
export { WorkerQueryRunner as TeamWorkerQueryRunner }
