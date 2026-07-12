import { describe, expect, test } from 'bun:test'

import type { TurnContextDelta } from '../../../packages/core/src/types/turnContext'
import { groupComposerTurnContextChips } from '../../../src/renderer/src/components/chat/composer/composerTurnContextChipGroups'

function delta(
  id: string,
  label: string,
  summaryText: string,
  sourceId: TurnContextDelta['sourceId'] = 'browser.manual-activity'
): TurnContextDelta {
  return {
    id,
    sourceId,
    seq: Number(id.split('#').at(-1) ?? 0),
    occurredAt: 1,
    label,
    summaryText,
  }
}

describe('composer turn-context chip groups', () => {
  test('collapses repeated labels from the same source in first-seen order', () => {
    const input = [
      delta('browser.manual-activity#1', '输入', '输入 1'),
      delta('browser.manual-activity#2', '导航', '导航 1'),
      delta('browser.manual-activity#3', '输入', '输入 2'),
      delta('browser.manual-activity#4', '输入', '输入 3'),
    ]

    const groups = groupComposerTurnContextChips(input)

    expect(groups.map((group) => group.label)).toEqual(['输入 ×3', '导航'])
    expect(groups[0]?.deltas.map((item) => item.id)).toEqual([
      'browser.manual-activity#1',
      'browser.manual-activity#3',
      'browser.manual-activity#4',
    ])
    expect(groups[0]?.title).toBe('输入 1\n输入 2\n输入 3')
    expect(input.map((item) => item.label)).toEqual(['输入', '导航', '输入', '输入'])
  })

  test('does not merge equal labels emitted by different context sources', () => {
    const groups = groupComposerTurnContextChips([
      delta('browser.manual-activity#1', '操作', '浏览器操作'),
      delta('task.lifecycle#1', '操作', '任务操作', 'task.lifecycle'),
    ])

    expect(groups).toHaveLength(2)
    expect(groups.map((group) => group.label)).toEqual(['操作', '操作'])
  })
})
