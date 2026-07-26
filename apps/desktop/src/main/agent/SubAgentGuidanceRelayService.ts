import {
  buildGuidanceRelayPrompt,
  type GuidanceRelayPlan,
  GuidanceRelayPlanSchema,
  normalizeGuidanceRelayPlan,
  parseGuidanceRelayPlan,
  resolveMainAgentGuidanceMessage,
  type SubAgentGuidanceRelayWorkerSnapshot,
} from '@velaros-ai/agent-runtime'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import { type AgentModelResolver, ModelRequestService } from '@velaros-ai/model-runtime'

import type { ConfigService } from '../config/Service'
import { resolveAuxiliaryModelRuntime } from '../model/AuxiliaryModelRuntime'

const AiSdkMaxRetries = 0
const GuidanceRelayTimeoutMs = 15_000

interface PlanSubAgentGuidanceRelayInput {
  userGuidance: string
  workers: readonly SubAgentGuidanceRelayWorkerSnapshot[]
  abortSignal?: AbortSignal
}

interface PlannedSubAgentGuidanceRelay {
  plan: GuidanceRelayPlan
  relays: GuidanceRelayPlan['relays']
  mainAgentMessage: Nullable<string>
}

/**
 * 主 Agent 侧引导 relay 规划器：理解用户追加引导，并生成面向子 Agent 的改写 relay。
 */
class SubAgentGuidanceRelayService {
  private readonly log = Log.tag('SubAgentGuidanceRelayService')

  constructor(
    private readonly configService: ConfigService,
    private readonly modelResolver: AgentModelResolver,
    private readonly modelRequestService: ModelRequestService = new ModelRequestService()
  ) {}

  public async planRelay(
    input: PlanSubAgentGuidanceRelayInput
  ): Promise<PlannedSubAgentGuidanceRelay> {
    const timers = new TimerScope({ name: 'SubAgentGuidanceRelayService.planRelay' })

    try {
      const rawPlan = await timers.withTimeout(
        GuidanceRelayTimeoutMs,
        async (abortSignal) => this.generateRelayPlan(input, abortSignal),
        {
          label: 'sub-agent.guidance-relay',
          timeoutMessage: '引导 relay 规划超时。',
          signal: input.abortSignal,
        }
      )
      const plan = parseGuidanceRelayPlan(rawPlan)
      const normalizedPlan = normalizeGuidanceRelayPlan(plan, input.workers)

      return {
        plan: normalizedPlan,
        relays: normalizedPlan.relays,
        mainAgentMessage: resolveMainAgentGuidanceMessage(normalizedPlan),
      }
    } catch (error) {
      this.log.warn('sub-agent guidance relay planning failed; falling back to main-agent queue', {
        error: AppError.getMessage(error),
        workerCount: input.workers.length,
      })
      throw error
    } finally {
      timers.dispose()
    }
  }

  private async generateRelayPlan(
    input: PlanSubAgentGuidanceRelayInput,
    abortSignal: AbortSignal
  ): Promise<unknown> {
    const chatConfig = this.configService.chatConfig
    const systemConfig = this.configService.systemConfig
    const runtime = await resolveAuxiliaryModelRuntime({
      taskId: 'subAgentGuidanceRelay',
      chatConfig,
      systemConfig,
      modelResolver: this.modelResolver,
      providerCollection: this.configService.modelProviders,
    })
    return this.modelRequestService.planSubAgentGuidanceRelay<unknown>({
      model: runtime.provider(runtime.model, runtime.modelRequestOptions),
      modelRequestOptions: runtime.modelRequestOptions,
      prompt: buildGuidanceRelayPrompt({
        userGuidance: input.userGuidance,
        workers: input.workers,
      }),
      schema: GuidanceRelayPlanSchema,
      schemaName: 'sub_agent_guidance_relay_plan',
      schemaDescription:
        'Main-agent interpretation of user guidance and relay messages for active sub-agents.',
      maxRetries: AiSdkMaxRetries,
      abortSignal,
    })
  }
}

export { SubAgentGuidanceRelayService }
export type { PlannedSubAgentGuidanceRelay, PlanSubAgentGuidanceRelayInput }
