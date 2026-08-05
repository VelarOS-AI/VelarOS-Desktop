/**
 * 游戏空间对 composer `@` 面的**来源声明**。
 *
 * 「选中一个实体 → 在输入框按 `@` 引用它」是 game mod 自己的能力，所以声明写在这里，
 * 生命周期跟着 bundled game mod 的启用状态走——与 {@link syncGameToolCardRegistrations} 同式。
 * 通用 composer 装配层因此不再持有任何 `game.selection` 特判：摘掉 mod，壳里一行都不剩。
 */
import { useEffect } from 'react'

import type { SystemModOverview } from '@velaros/ipc'

import {
  type ComposerMentionSource,
  registerComposerMentionSource,
} from '@features/chat/composer/composerMentionSourceRegistry'

import { isGameModActive } from './gameModActivation'

const GameSelectionMentionSource: ComposerMentionSource = {
  sourceId: 'game.selection',
  headerKey: 'chat.composerGameSelectionMentionHeader',
  removeLabelKey: 'chat.composerGameSelectionMentionRemove',
}

/** 只在 bundled game mod 启用期间声明 `@` 来源。 */
export function useGameComposerMentionSourceRegistration(
  overview: SystemModOverview | null | undefined
): void {
  const active = isGameModActive(overview)
  useEffect(() => {
    if (!active) return
    return registerComposerMentionSource(GameSelectionMentionSource)
  }, [active])
}
