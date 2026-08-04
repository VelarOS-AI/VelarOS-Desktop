import type {
  AppLocale,
  ChatPromptFeatureId,
  UserActionCard,
  UserActionCardResult,
} from '@velaros-ai/agent/protocol'

import { useMemoizedFn } from '@hooks/generic'
import {
  detectPlanModePromptHint,
  detectProposalModePromptHint,
} from '@utils/chat/planModePromptIntent.utils'

const PlanModeFeatureId: ChatPromptFeatureId = 'plan'
const ProposalModeFeatureId: ChatPromptFeatureId = 'proposal'

interface ResolvePromptFeaturesInput {
  input: string
  promptFeatures: ChatPromptFeatureId[]
}

interface UsePlanModePreflightOptions {
  enabled?: boolean
  locale: AppLocale
  scopeKey?: LooseOptional<string>
}

interface UsePlanModePreflightResult {
  /** 兼容现有 composer wiring；计划意图现在不再创建预确认卡。 */
  planModePreflightCard: Nullable<UserActionCard>
  isPlanModePreflightPending: boolean
  resolvePlanModePreflightCard: (result: UserActionCardResult) => void
  resolvePromptFeaturesBeforeSend: (
    input: ResolvePromptFeaturesInput
  ) => Promise<ChatPromptFeatureId[]>
}

function resolvePlanModePromptFeatures({
  enabled,
  input,
  promptFeatures,
}: ResolvePromptFeaturesInput & { enabled: boolean }): ChatPromptFeatureId[] {
  if (enabled && detectProposalModePromptHint(input)) return [
      ...new Set([
        ...promptFeatures.filter((feature) => feature !== PlanModeFeatureId),
        ProposalModeFeatureId,
      ]),
    ]

  if (
    !enabled ||
    promptFeatures.includes(ProposalModeFeatureId) ||
    promptFeatures.includes(PlanModeFeatureId) ||
    !detectPlanModePromptHint(input)
  )
    return promptFeatures

  return [...new Set([...promptFeatures, PlanModeFeatureId])]
}

/**
 * 计划意图发送前解析器。
 *
 * 名称暂时保留以避免扩大 composer 接线改动；它不再阻塞发送，也不会展示 5 秒确认卡。
 * 手动 plan toggle 仍由传入的 promptFeatures 保留，目标模式 preflight 是独立链路。
 */
export function usePlanModePreflight(
  options: UsePlanModePreflightOptions
): UsePlanModePreflightResult {
  const enabled = options.enabled ?? true
  const resolvePromptFeaturesBeforeSend = useMemoizedFn(
    async (input: ResolvePromptFeaturesInput): Promise<ChatPromptFeatureId[]> =>
      resolvePlanModePromptFeatures({ ...input, enabled })
  )

  return {
    planModePreflightCard: null,
    isPlanModePreflightPending: false,
    resolvePlanModePreflightCard: () => undefined,
    resolvePromptFeaturesBeforeSend,
  }
}

export { resolvePlanModePromptFeatures }
