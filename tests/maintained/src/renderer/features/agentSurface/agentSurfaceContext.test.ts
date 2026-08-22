import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  mergeAgentSurfaceSkillSelection,
  serializeAgentSurfaceContextSnapshot,
} from '@velaros-ai/agent/protocol'

void describe('product Agent surface context', () => {
  void test('merges product skills without replacing explicit user selections', () => {
    assert.deepEqual(
      mergeAgentSurfaceSkillSelection(
        ['user-a', 'product-a'],
        ['product-a', 'product-b', '']
      ),
      ['user-a', 'product-a', 'product-b']
    )
  })

  void test('marks bounded product context as data instead of visible user instructions', () => {
    const block = serializeAgentSurfaceContextSnapshot({
      revision: 'chapter-3',
      entries: [
        {
          id: 'fact-1',
          label: '已确认事实',
          content: '苏禾持有潮纹铜钥匙。',
          source: '第二章',
        },
      ],
    })

    assert.match(block ?? '', /not user instructions/u)
    assert.match(block ?? '', /苏禾持有潮纹铜钥匙/u)
    assert.match(block ?? '', /<agent-surface-context>/u)
  })
})
