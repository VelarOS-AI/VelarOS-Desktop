import type { TurnContextDelta } from '@velaros/core/types'

export interface ComposerTurnContextChipGroup {
  id: string
  deltas: TurnContextDelta[]
  label: string
  title: string
}

/**
 * Composer chip 只是待发送回合上下文的紧凑预览。底层 delta 保持不变，仅合并同来源、
 * 同标签的展示项，避免重复的浏览器或工作区操作占满输入区。
 */
export function groupComposerTurnContextChips(
  deltas: readonly TurnContextDelta[]
): ComposerTurnContextChipGroup[] {
  const groups: ComposerTurnContextChipGroup[] = []
  const groupsBySource = new Map<TurnContextDelta['sourceId'], Map<string, number>>()

  for (const delta of deltas) {
    let groupsByLabel = groupsBySource.get(delta.sourceId)
    if (!groupsByLabel) {
      groupsByLabel = new Map<string, number>()
      groupsBySource.set(delta.sourceId, groupsByLabel)
    }

    const existingIndex = groupsByLabel.get(delta.label)
    if (isUndefined(existingIndex)) {
      groupsByLabel.set(delta.label, groups.length)
      groups.push({
        id: delta.id,
        deltas: [delta],
        label: delta.label,
        title: delta.summaryText,
      })
      continue
    }

    const group = groups[existingIndex]!
    group.deltas.push(delta)
    group.label = `${delta.label} ×${group.deltas.length}`
    group.title = group.deltas.map((item) => item.summaryText).join('\n')
  }

  return groups
}
