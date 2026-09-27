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
