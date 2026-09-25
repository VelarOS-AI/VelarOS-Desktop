// 用途：旧运行时留下的方案审批卡（`proposal:review` 的动作卡）读入时换成回看用的交互卡：
// 标题、说明与完整方案的路径都还在，当时没作答的按失效显示，工具调用照常投影。
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { replaceRetiredConversationBlocks } from '../../../../src/shared/conversation/RetiredConversationBlocks'
import { projectProductConversationMessageForUi } from '../../../../src/renderer/src/runtime/conversation/projectProductConversationForUi'

void describe('historical proposal review cards', () => {
  const stored = {
    id: 'msg-proposal-history',
    role: 'assistant' as const,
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
        resolution: { actionKind: 'acknowledge', approved: true, settledAt: 1_700_000_000_500 },
      },
      { type: 'flagged-task', suggestion: { id: 'flag-1', title: '已退役的建议任务' } },
    ],
  }

  void test('read in as an answered confirmation that keeps the proposal text and path', () => {
    const message = replaceRetiredConversationBlocks(stored)
    assert.deepEqual(
      message.blocks.map((block) => (block as { type: string }).type),
      ['tool-call', 'interaction']
    )
    const projected = projectProductConversationMessageForUi(
      message as Parameters<typeof projectProductConversationMessageForUi>[0]
    )
    const [toolBlock, card] = projected.blocks
    assert.equal(toolBlock?.type === 'tool-call' ? toolBlock.toolName : null, 'proposal:review')
    assert.equal(card?.type, 'interaction')
    if (card?.type !== 'interaction') return
    assert.equal(card.kind, 'confirm')
    assert.equal(card.status, 'answered')
    assert.deepEqual(card.answer, { approved: true })
    assert.equal(
      card.message,
      '统一认证改造方案\n收敛到单一会话来源，分两阶段迁移。\n查看完整方案：/workspace/.velaros/artifacts/markdown/auth-proposal.md'
    )
  })

  void test('messages without retired blocks come back as the same object', () => {
    const plain = { ...stored, blocks: [stored.blocks[0]] }
    assert.equal(replaceRetiredConversationBlocks(plain), plain)
  })
})
