import { test, expect } from 'bun:test'
import type { ConversationView } from '@velaros-ai/ui/conversation'
import { reviewsByReply } from '@/runtime/conversation/reviewsByReply'

test('后台卡片只挂到所属输入的末条回答，运行中引导不切断回合', () => {
  const messages: ConversationView['messages'] = [
    { id: 'first', role: 'user', conversationKind: 'turn-input', blocks: [], timestamp: 1 },
    { id: 'partial', role: 'assistant', blocks: [], timestamp: 2 },
    { id: 'steer', role: 'user', conversationKind: 'run-guidance', blocks: [], timestamp: 3 },
    { id: 'reply', role: 'assistant', blocks: [], timestamp: 4 },
    { id: 'second', role: 'user', conversationKind: 'turn-input', blocks: [], timestamp: 5 },
    { id: 'next', role: 'assistant', blocks: [], timestamp: 6 },
  ]
  const rows = reviewsByReply({ sessionId: 's', messages }, [
    {
      inputId: 'first',
      items: [
        { id: 'm', kind: 'memory', scope: 'user', statement: '早上汇报' },
        { id: 'a', kind: 'skill', saved: false, name: '操作', detail: '步骤' },
      ],
    },
    {
      inputId: 'absent',
      items: [{ id: 'b', kind: 'skill', saved: false, name: '操作', detail: '其他回复' }],
    },
  ])
  expect([...rows.keys()]).toEqual(['reply'])
  expect(rows.get('reply')?.sessionId).toBe('s')
  expect(rows.get('reply')?.items.map((item) => item.id)).toEqual(['m', 'a'])
})
