import { generateText, Output as AiOutput } from 'ai'

import {
  buildGuidanceRelayPrompt,
  filterValidGuidanceRelays,
  GuidanceRelayPlanSchema,
  parseGuidanceRelayPlan,
  resolveMainAgentGuidanceMessage,
  type GuidanceRelayPlan,
  type SubAgentGuidanceRelayWorkerSnapshot,
} from '@velaros/agent-runtime'
import { TimerScope } from '@velaros/core/utils/TimerScope'
import { AgentModelResolver } from '@velaros/model-runtime'

import { AppError } from '@velaros/core/error'

import type { ConfigService } from '../config/Service'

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
  private readonly modelResolver = new AgentModelResolver()

  constructor(private readonly configService: ConfigService) {}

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
      const relays = filterValidGuidanceRelays(plan, input.workers)
      const normalizedPlan: GuidanceRelayPlan = {
        ...plan,
        relays,
      }

      return {
        plan: normalizedPlan,
        relays,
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
    const runtime = await this.modelResolver.resolve(chatConfig, systemConfig)
    const result = await generateText({
      model: runtime.provider(runtime.model, runtime.modelRequestOptions),
      system: [
        'You are the coordinating main agent in a multi-threaded desktop coding assistant.',
        'The user appended non-blocking guidance while sub-agents are still running.',
        'Interpret the guidance, then produce relay messages for only the relevant active sub-agents.',
        'Never copy the user guidance verbatim into relay messages.',
        'Return structured JSON only.',
      ].join('\n'),
      messages: [
        {
          role: 'user',
          content: buildGuidanceRelayPrompt({
            userGuidance: input.userGuidance,
            workers: input.workers,
          }),
        },
      ],
      output: AiOutput.object({
        schema: GuidanceRelayPlanSchema,
        name: 'sub_agent_guidance_relay_plan',
        description:
          'Main-agent interpretation of user guidance and relay messages for active sub-agents.',
      }),
      maxRetries: AiSdkMaxRetries,
      abortSignal,
    })

    return result.output
  }
}

export { SubAgentGuidanceRelayService }
export type { PlannedSubAgentGuidanceRelay, PlanSubAgentGuidanceRelayInput }
