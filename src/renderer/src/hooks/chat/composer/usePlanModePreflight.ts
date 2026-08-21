import type { AppLocale, UserActionCard, UserActionCardResult } from '@velaros-ai/agent/protocol'

import { useMemoizedFn } from '@hooks/generic'
import { detectPlanModePromptHint } from '@utils/chat/planModePromptIntent.utils'

interface ResolvePlanModeInput {
  input: string
  planMode: boolean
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
  resolvePlanModeBeforeSend: (input: ResolvePlanModeInput) => Promise<boolean>
}

/**
 * 计划意图 → 计划模式。
 *
 * 2026-08-06 拆轴：读写的是**执行模式轴**的 `planMode` 布尔，不再往 `promptFeatures` 数组里
 * 追加一个 id——顺手消掉「意图检测把一个执行模式塞进能力数组」这条歧义路径。
 */
function resolvePlanModeForPrompt({
  enabled,
  input,
  planMode,
}: ResolvePlanModeInput & { enabled: boolean }): boolean {
  if (!enabled || planMode) return planMode

  return detectPlanModePromptHint(input)
}

/**
 * 计划意图发送前解析器。
 *
 * 名称暂时保留以避免扩大 composer 接线改动；它不再阻塞发送，也不会展示 5 秒确认卡。
 * 手动 plan toggle 仍由传入的 planMode 保留，目标模式 preflight 是独立链路。
 */
export function usePlanModePreflight(
  options: UsePlanModePreflightOptions
): UsePlanModePreflightResult {
  const enabled = options.enabled ?? true
  const resolvePlanModeBeforeSend = useMemoizedFn(
    async (input: ResolvePlanModeInput): Promise<boolean> =>
      resolvePlanModeForPrompt({ ...input, enabled })
  )

  return {
    planModePreflightCard: null,
    isPlanModePreflightPending: false,
    resolvePlanModePreflightCard: () => undefined,
    resolvePlanModeBeforeSend,
  }
}
