import { getSharedProviderModels } from '@velaros/core/constants/modelCatalog'
import { getTeamModelCapabilityProfile } from '@velaros/core/constants/teamModelScores'
import type { ChatProviderId } from '@velaros/core/types'

import { isEmpty } from '../utils/array.js'
import { isBlank } from '../utils/string.js'

/**
 * 内联补全（编辑器 Tab 补全）自动挑“更快型号”的判据。
 *
 * 主聊天模型常是重推理型号（Opus / thinking / R1 等），跑内联补全明显偏慢偏贵。
 * 当用户把补全模型留空（auto）时，我们在“同一服务商、同一密钥”下，按能力表里的
 * `speed` 分（0~1，已内建 mini/flash 加速、thinking/reason 减速的启发式）挑一个显著更快、
 * 且编码质量不至于太差的型号。挑不出更快的就返回 undefined，表示沿用当前/主模型。
 */

/** 只有比当前模型快至少这么多，才值得替换，避免在两个“差不多快”的型号间反复横跳。 */
const InlineCompletionSpeedMargin = 0.06
/** 候选模型的最低编码能力，滤掉纯玩具/纯对话小模型。 */
const InlineCompletionMinCoding = 0.32

/** openrouter 等目录里的元条目（auto / free），不作为具体补全型号候选。 */
function isMetaModelId(modelId: string): boolean {
  const normalized = modelId.trim().toLowerCase()
  return isBlank(normalized) || normalized.includes('auto') || normalized.endsWith('/free')
}

function inlineCompletionSpeed(provider: ChatProviderId, modelId: string): number {
  return getTeamModelCapabilityProfile(provider, modelId).speed
}

/**
 * 在给定服务商目录里挑一个比 `currentModel` 明显更快的补全型号。
 *
 * @returns 更快型号的 id；若目录为空、或没有显著更快的候选，则返回 undefined（沿用现有模型）。
 */
export function pickFastInlineCompletionModel(
  provider: ChatProviderId,
  currentModel?: string
): string | undefined {
  const candidates = getSharedProviderModels(provider).filter((id) => !isMetaModelId(id))
  if (isEmpty(candidates)) return undefined

  const currentSpeed =
    currentModel && !isBlank(currentModel.trim()) ? inlineCompletionSpeed(provider, currentModel) : 0

  let best: { id: string; speed: number; score: number } | undefined
  for (const id of candidates) {
    const profile = getTeamModelCapabilityProfile(provider, id)
    if (profile.coding < InlineCompletionMinCoding) continue

    // 主打速度，但用一点点编码分打破“同速”平手，倾向补全质量更好的快模型。
    const score = profile.speed * 0.82 + profile.coding * 0.18
    if (!best || score > best.score) best = { id, speed: profile.speed, score }
  }

  if (!best) return undefined
  if (best.speed <= currentSpeed + InlineCompletionSpeedMargin) return undefined

  return best.id
}
