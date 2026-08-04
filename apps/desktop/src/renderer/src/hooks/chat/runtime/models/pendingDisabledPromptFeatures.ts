import type { ChatPromptFeatureId } from '@velaros-ai/agent/protocol'

/**
 * 宿主自动关停 prompt feature 的会话级待办账本(模块单例)。
 *
 * 场景:proposal_review 批准后工具结果带 disabledPromptFeatures=['proposal'],要求
 * 「下次对话自动退出方案模式」。活跃会话走 window 事件桥即时清 composer 草稿;但桥按
 * 当前会话过滤——批准落在**非活跃会话**(后台跑完回放)时事件被丢,草稿仍带 proposal,
 * 用户切回说"执行吧"会仍陷在方案模式里(编辑工具全被门禁拦)。
 *
 * 这里记一份按 sessionId 的待关停集,composer surface 在会话切换/挂载时消费并从草稿
 * 剥除。一次性语义:消费即删,用户随后手动重新开启不会被再次剥除。
 * 刻意不持久化:composer 草稿本身也是内存态,重启后草稿归零,feature 自然是关的。
 */
const pendingBySession = new Map<string, Set<ChatPromptFeatureId>>()

/** 记录会话待关停的 features(与 window 事件派发同点调用,活跃/后台会话都会落账)。 */
export function recordPendingDisabledPromptFeatures(
  sessionId: string,
  features: readonly ChatPromptFeatureId[]
): void {
  if (!sessionId || features.length === 0) return
  const existing = pendingBySession.get(sessionId) ?? new Set<ChatPromptFeatureId>()
  for (const feature of features) existing.add(feature)
  pendingBySession.set(sessionId, existing)
}

/** 消费并清空会话的待关停集(一次性:调用后再次消费返回空)。 */
export function consumePendingDisabledPromptFeatures(sessionId: string): ChatPromptFeatureId[] {
  const existing = pendingBySession.get(sessionId)
  if (!existing || existing.size === 0) return []
  pendingBySession.delete(sessionId)
  return [...existing]
}
