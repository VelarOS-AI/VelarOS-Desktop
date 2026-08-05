/**
 * composer `@` 可引用项的**来源声明位**。
 *
 * ## 为什么是声明位而不是 filter
 * 上一版在通用 composer 装配层写死两处 `delta.sourceId === 'game.selection'`：一处把它挑出来当
 * 「评论」菜单喂进去，一处把它从正常 chips 里剔掉。game 是「默认关闭的可拆 mod」，摘掉 mod 之后
 * 这两行仍留在壳里；而想给 `@` 菜单加第二个来源，就得再回来改壳。
 *
 * 现在壳只认这张注册表：来源自己声明「我的 turn-context delta 走 mention 面，不走 chip 面」，
 * 并带上自己的表头/移除文案。壳不认识任何具体 sourceId。
 *
 * 注册在来源自己的 feature 里（如 `features/game/gameComposerMentionSource`），
 * 生命周期跟着该 mod 的启用状态走——与 `syncGameToolCardRegistrations` 同式。
 */
import type { TurnContextSourceId } from '@velaros-ai/agent/protocol'

import type { MessageKey } from '@/i18n'

export interface ComposerMentionSource {
  /** 该来源产出的 turn-context delta sourceId。 */
  sourceId: TurnContextSourceId
  /** `@` 菜单表头文案 key（如「选中实体 — 回车引用，Esc 关闭」）。 */
  headerKey: MessageKey
  /** 列表项移除按钮文案 key。 */
  removeLabelKey: MessageKey
}

const sources = new Map<TurnContextSourceId, ComposerMentionSource>()

/** 注册一个来源；返回注销函数（mod 停用时调用）。 */
export function registerComposerMentionSource(source: ComposerMentionSource): () => void {
  sources.set(source.sourceId, source)
  return () => {
    if (sources.get(source.sourceId) === source) sources.delete(source.sourceId)
  }
}

/** 该 delta 是否声明走 mention 面（据此从 chips 面剔除）。 */
export function isComposerMentionSourceId(sourceId: string): boolean {
  return sources.has(sourceId as TurnContextSourceId)
}

/** 读取某来源的声明；未注册返回 null。 */
export function readComposerMentionSource(sourceId: string): Nullable<ComposerMentionSource> {
  return sources.get(sourceId as TurnContextSourceId) ?? null
}
