import type { ModelMessage } from 'ai'
import { z } from 'zod'

import type { SubAgentGuidanceRelayWorkerSnapshot } from './SubAgentGuidanceRelayRegistry'

const GuidanceRelayTargetSchema = z.object({
  threadId: z.string().min(1),
  message: z.string().min(1),
})

const GuidanceRelayPlanSchema = z
  .object({
    understanding: z.string().min(1),
    relays: z.array(GuidanceRelayTargetSchema).default([]),
    notifyMainAgent: z.boolean().optional(),
  })
  .passthrough()

type GuidanceRelayPlan = z.infer<typeof GuidanceRelayPlanSchema>

interface BuildGuidanceRelayPromptInput {
  userGuidance: string
  workers: readonly SubAgentGuidanceRelayWorkerSnapshot[]
}

function extractGuidanceUserText(message: ModelMessage): Nullable<string> {
  if (message.role !== 'user') return null

  if (isString(message.content)) {
    const normalized = message.content.trim()
    return normalized.isBlank ? null : normalized
  }

  if (!isArray(message.content) || message.content.isEmpty) return null

  const parts = message.content
    .map((part) => {
      if (!part || !isObject(part)) return ''
      const record = part as { type?: unknown; text?: unknown }
      return record.type === 'text' && isString(record.text) ? record.text.trim() : ''
    })
    .filter(Boolean)

  if (parts.isEmpty) return null
  return parts.join('\n')
}

function buildGuidanceRelayPrompt(input: BuildGuidanceRelayPromptInput): string {
  const workerLines = input.workers.map((worker, index) => {
    const description = worker.description?.trim()
    return [
      `${index + 1}. threadId=${worker.threadId}`,
      `   agent=${worker.agentName}`,
      `   type=${worker.subagentType}`,
      `   title=${worker.title}`,
      optionalWhenLazy(description, () => `   description=${description}`),
      `   task=${worker.prompt.trim().truncate(600)}`,
    ]
      .filter(Boolean)
      .join('\n')
  })

  return [
    'The user appended follow-up guidance while parallel sub-agents are still running.',
    'Act as the coordinating main agent: interpret the intent first, then decide which sub-agents (if any) should receive relayed guidance.',
    'Rules:',
    '- Do NOT copy the user text verbatim into relay messages.',
    '- Rewrite each relay in your own words so the target sub-agent can act immediately.',
    '- Only target sub-agents whose current task is clearly related to the guidance.',
    '- If the guidance is only for the main agent, return an empty relays array.',
    '- understanding must summarize what the user wants in plain language.',
    '',
    'Active sub-agents:',
    workerLines.join('\n\n'),
    '',
    'User guidance:',
    input.userGuidance.trim(),
  ].join('\n')
}

function parseGuidanceRelayPlan(raw: unknown): GuidanceRelayPlan {
  return GuidanceRelayPlanSchema.parse(raw)
}

function resolveMainAgentGuidanceMessage(plan: GuidanceRelayPlan): Nullable<string> {
  const understanding = plan.understanding.trim()
  if (understanding.isBlank) return null

  if (plan.relays.length > 0 && plan.notifyMainAgent === false) return null

  if (plan.relays.isEmpty) {
    return `[主控补充] ${understanding}`
  }

  return `[主控补充] ${understanding}\n\n（已向 ${plan.relays.length} 个子任务 relay 引导，子 Agent 会按主控理解继续执行。）`
}

function filterValidGuidanceRelays(
  plan: GuidanceRelayPlan,
  workers: readonly SubAgentGuidanceRelayWorkerSnapshot[]
): GuidanceRelayPlan['relays'] {
  const activeThreadIds = new Set(workers.map((worker) => worker.threadId))
  return plan.relays.filter(
    (relay) => activeThreadIds.has(relay.threadId) && !relay.message.trim().isBlank
  )
}

export {
  buildGuidanceRelayPrompt,
  extractGuidanceUserText,
  filterValidGuidanceRelays,
  GuidanceRelayPlanSchema,
  parseGuidanceRelayPlan,
  resolveMainAgentGuidanceMessage,
}
export type { GuidanceRelayPlan }
