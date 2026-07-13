import { describe, expect, test } from 'bun:test'

import type { TurnContextDelta } from '@velaros/core/types'

import { groupTurnContextChips } from '../src/utils/chat/turnContextChipGroups.utils'

function createDelta(
  id: string,
  label: string,
  sourceId: TurnContextDelta['sourceId'] = 'workspace.filesystem-touches'
): TurnContextDelta {
  const seq = Number(id.split('#').at(-1) ?? 1)
  return {
    id,
    sourceId,
    seq,
    occurredAt: seq,
    label,
    summaryText: `summary ${seq}`,
  }
}

describe('groupTurnContextChips', () => {
  test('把稳定的同来源标签合并为一枚 chip', () => {
    const groups = groupTurnContextChips([
      createDelta('workspace.filesystem-touches#1', '文件变化'),
      createDelta('workspace.filesystem-touches#2', '文件变化'),
    ])

    expect(groups).toHaveLength(1)
    expect(groups[0]?.label).toBe('文件变化 ×2')
    expect(groups[0]?.deltas).toHaveLength(2)
  })

  test('兼容旧格式数量标签，不重复显示两个乘数或拆成多枚 chip', () => {
    const groups = groupTurnContextChips([
      createDelta('workspace.filesystem-touches#1', '文件变化 ×1'),
      createDelta('workspace.filesystem-touches#2', '文件变化 ×1'),
      createDelta('workspace.filesystem-touches#3', '文件变化 ×2'),
    ])

    expect(groups).toHaveLength(1)
    expect(groups[0]?.label).toBe('文件变化 ×3')
    expect(groups[0]?.title).toBe('summary 1\nsummary 2\nsummary 3')
  })

  test('不同来源的相同标签保持分开', () => {
    const groups = groupTurnContextChips([
      createDelta('workspace.filesystem-touches#1', '文件变化'),
      createDelta('browser.manual-activity#1', '文件变化', 'browser.manual-activity'),
    ])

    expect(groups).toHaveLength(2)
  })
})
