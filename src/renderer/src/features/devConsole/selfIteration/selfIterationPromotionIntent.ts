/**
 * Marker for identifying promotion intent lines in chat messages.
 * Used by extractSelfIterationPromotionIntent for parsing
 * and by stripSelfIterationPromotionIntentFromText for removal.
 */
const SELF_ITERATION_PROMOTION_MARKER = 'SELF_ITERATION_PROMOTION_INTENT:'
const log = Log.tag('self-iteration-promotion-intent')

export interface SelfIterationPromotionIntent {
  ready: boolean
  reason: string
  requiresHostRestart: boolean
  restartReason: Nullable<string>
}

export const SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION = [
  'Promotion intent：',
  `- 只有当隔离分支已经验证通过、可以合入控制端时，才在最终回复末尾单独输出一行：${SELF_ITERATION_PROMOTION_MARKER} {"ready":true,"reason":"简短原因","requiresHostRestart":false}`,
  '- 如果改动涉及主进程、preload、shared 类型、启动配置或需要冷启动才能生效的能力，将 requiresHostRestart 设为 true，并可附带 restartReason。',
  `- 如果还需要继续迭代，不要输出 ${SELF_ITERATION_PROMOTION_MARKER}；继续说明下一步分身分支工作。`,
].join('\n')

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null
}

/** 从助手正文中移除 promotion intent 行，避免在聊天气泡里展示内部协议。 */
export function stripSelfIterationPromotionIntentFromText(text: string): string {
  const lines = text.split(/\r?\n/)
  const kept = lines.filter((line) => !line.trim().startsWith(SELF_ITERATION_PROMOTION_MARKER))
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').replace(/(?:\r?\n)+$/g, '')
}

export function extractSelfIterationPromotionIntent(
  text: string
): Nullable<SelfIterationPromotionIntent> {
  const line = text
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(SELF_ITERATION_PROMOTION_MARKER))

  if (!line) {
    return null
  }

  const rawJson = line.slice(SELF_ITERATION_PROMOTION_MARKER.length).trim()
  if (!rawJson) {
    return null
  }

  try {
    const parsed: unknown = JSON.parse(rawJson)
    if (!isRecord(parsed) || parsed.ready !== true) {
      return null
    }

    const reason = typeof parsed.reason === 'string' ? parsed.reason.trim() : ''
    const restartReason = typeof parsed.restartReason === 'string' ? parsed.restartReason.trim() : ''
    return {
      ready: true,
      reason: reason || '模型在分身验证后请求提升分支。',
      requiresHostRestart: parsed.requiresHostRestart === true,
      restartReason: restartReason || null,
    }
  } catch (error) {
    log.debug('解析 self-iteration promotion intent 失败，忽略该标记', {
      error: String(error),
    })
    return null
  }
}

export { SELF_ITERATION_PROMOTION_MARKER }
