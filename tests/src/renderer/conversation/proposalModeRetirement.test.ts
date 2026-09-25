// 用途：方案模式（proposal）2026-08-05 降级为技能后的防回潮断言：模式没了，但
// `proposal:get` / `proposal:review` 两个工具和它们的审批卡是资产。历史会话里已经存在的方案卡
// 必须照常投影进渲染契约（工具名、卡片动作、文档产物一个不丢）。
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ProductConversationMessage } from '../../../../src/shared/conversation/ProductConversation'
import {
  projectProductConversationMessageForUi,
  restoreConversationMessageForProduct,
} from '../../../../src/renderer/src/runtime/conversation/projectProductConversationForUi'

void describe('historical proposal review cards still render', () => {
  const historicalMessage: ProductConversationMessage = {
    id: 'msg-proposal-history',
    role: 'assistant',
    timestamp: 1_700_000_000_000,
    blocks: [
      {
        type: 'tool-call',
        toolCallId: 'call-1',
        toolName: 'proposal:review',
        categoryId: 'planning',
        args: { title: '统一认证改造方案' },
        result: { approved: true, proposalStatus: 'complete' },
        isRunning: false,
      },
      {
        type: 'user-action-card',
        card: {
          id: 'proposal-review:1:1700000000000',
          title: '统一认证改造方案',
          description: '收敛到单一会话来源，分两阶段迁移。',
          tone: 'info',
          icon: 'plan',
          blocking: true,
          artifact: {
            path: '/workspace/.velaros/artifacts/markdown/auth-proposal.md',
            label: '查看完整方案',
          },
          actions: [
            { kind: 'acknowledge', label: '批准方案', icon: 'confirm', disableAfterClick: true },
            { kind: 'reject', label: '退回修改', icon: 'reject', disableAfterClick: true },
          ],
          createdAt: 1_700_000_000_000,
        },
      },
    ],
  }

  void test('projects the proposal tool call and its approval card intact', () => {
    const projected = projectProductConversationMessageForUi(historicalMessage)
    const [toolBlock, cardBlock] = projected.blocks

    assert.equal(toolBlock?.type, 'tool-call')
    assert.equal(toolBlock?.type === 'tool-call' ? toolBlock.toolName : null, 'proposal:review')

    assert.equal(cardBlock?.type, 'user-action-card')
    if (cardBlock?.type !== 'user-action-card') return
    assert.equal(cardBlock.card.id, 'proposal-review:1:1700000000000')
    assert.equal(cardBlock.card.icon, 'plan')
    assert.deepEqual(
      cardBlock.card.actions.map((action) => action.kind),
      ['acknowledge', 'reject']
    )
    assert.equal(
      cardBlock.card.artifact?.path,
      '/workspace/.velaros/artifacts/markdown/auth-proposal.md'
    )
  })

  void test('round-trips back to the host model without losing the card', () => {
    const restored = restoreConversationMessageForProduct(
      projectProductConversationMessageForUi(historicalMessage)
    )
    const cardBlock = restored.blocks.find((block) => block.type === 'user-action-card')

    assert.ok(cardBlock)
    assert.equal(
      cardBlock.type === 'user-action-card' ? cardBlock.card.title : null,
      '统一认证改造方案'
    )
  })
})
