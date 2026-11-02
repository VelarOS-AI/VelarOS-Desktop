import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { projectProductConversationMessagesForUi } from '../../../../../src/renderer/src/runtime/conversation/projectProductConversationForUi'

void describe('Desktop product conversation projection', () => {
  void test('reuses the projection of a message that did not change', () => {
    type ProjectedSource = Parameters<typeof projectProductConversationMessagesForUi>[0][number]
    const question = {
      id: 'user-1',
      role: 'user',
      blocks: [{ type: 'text', text: 'hi' }],
      timestamp: 1,
    } as ProjectedSource
    const answer = {
      id: 'assistant-1',
      role: 'assistant',
      blocks: [{ type: 'text', text: 'hel' }],
      timestamp: 2,
    } as ProjectedSource
    const [firstQuestion, firstAnswer] = projectProductConversationMessagesForUi([question, answer])

    // 下一个 token：只有回答换了新对象，问题原样不动。
    const nextAnswer = { ...answer, blocks: [{ type: 'text', text: 'hello' }] } as ProjectedSource
    const [secondQuestion, secondAnswer] = projectProductConversationMessagesForUi([
      question,
      nextAnswer,
    ])

    assert.equal(
      secondQuestion,
      firstQuestion,
      'the unchanged message keeps its projection, so its bubble can skip rendering'
    )
    assert.notEqual(secondAnswer, firstAnswer)
    assert.deepEqual(secondAnswer?.blocks, [{ type: 'text', text: 'hello' }])
  })
})

void test('streaming text reuses settled execution cards but updates changed cards', () => {
  type Message = Parameters<typeof projectProductConversationMessagesForUi>[0][number]
  const card: Extract<Message['blocks'][number], { type: 'script-execution' }> = {
    type: 'script-execution',
    id: 'exec',
    turnId: 'turn',
    kind: 'execute',
    status: 'running',
    source: '// work\noutput(1)',
    sourceTruncated: false,
    calls: [],
    startedAt: 1,
    error: null,
    durationMs: null,
  }
  const message: Message = {
    id: 'answer',
    role: 'assistant',
    timestamp: 1,
    blocks: [card, { type: 'text', text: 'a' }],
  }
  const first = projectProductConversationMessagesForUi([message])[0]
  const second = projectProductConversationMessagesForUi([
    { ...message, blocks: [card, { type: 'text', text: 'ab' }] },
  ])[0]
  assert.equal(first.blocks[0], second.blocks[0])
  assert.notEqual(first.blocks[1], second.blocks[1])
  const third = projectProductConversationMessagesForUi([
    {
      ...message,
      blocks: [
        { ...card, status: 'succeeded', durationMs: 100 },
        { type: 'text', text: 'ab' },
      ],
    },
  ])[0]
  assert.notEqual(third.blocks[0], first.blocks[0])
  assert.equal(third.blocks[0].type === 'script-execution' && third.blocks[0].status, 'succeeded')
})
