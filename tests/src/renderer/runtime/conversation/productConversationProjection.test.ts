import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { isContentBlock } from '@velaros/ipc/protocol'

import {
  conversationMessageRunChanges,
  projectProductConversationMessagesForUi,
} from '../../../../../src/renderer/src/runtime/conversation/projectProductConversationForUi'

void describe('Desktop product conversation projection', () => {
  void test('saved thinking blocks display their original text when a legacy translation exists', () => {
    const block = {
      type: 'thinking' as const,
      text: 'Original',
      streamId: 'thinking-stream',
      translatedText: '旧译文',
      translatedLocale: 'zh-CN',
      translationVisible: true,
    }
    assert.ok(isContentBlock(block))
    const [message] = projectProductConversationMessagesForUi([
      { id: 'assistant', role: 'assistant', timestamp: 1, blocks: [block] },
    ])
    assert.deepEqual(message?.blocks, [
      { type: 'thinking', text: 'Original', streamId: 'thinking-stream' },
    ])
  })

  void test('peer input preserves its actual source without exposing organization metadata', () => {
    type Message = Parameters<typeof projectProductConversationMessagesForUi>[0][number]
    const source: Message = {
      id: 'peer-input',
      role: 'user',
      conversationKind: 'turn-input',
      timestamp: 1,
      peerOrigin: {
        sessionId: 'leader-session',
        title: 'Delivery Lead',
      },
      blocks: [{ type: 'text', text: 'Implement the assigned task.' }],
    }
    const projected = projectProductConversationMessagesForUi([source])[0]!
    assert.equal(projected.conversationKind, 'turn-input')
    assert.deepEqual(projected.peerOrigin, { sessionId: 'leader-session', title: 'Delivery Lead' })
    assert.deepEqual(projected.blocks, source.blocks)
    const parent = projectProductConversationMessagesForUi([
      {
        ...source,
        id: 'parent-reply',
        peerOrigin: {
          relation: 'parent',
          sessionId: 'parent-session',
          title: 'Parent',
        },
      },
    ])[0]!
    assert.deepEqual(parent.peerOrigin, {
      relation: 'parent',
      sessionId: 'parent-session',
      title: 'Parent',
    })
  })

  void test('hiding saved widgets preserves the source and the run-change association', () => {
    const source: Parameters<typeof projectProductConversationMessagesForUi>[0][number] = {
      id: 'widget',
      role: 'assistant',
      timestamp: 1,
      blocks: [
        { type: 'text', text: 'Chart' },
        { type: 'widget', id: 'chart', title: 'Chart', height: 240, code: '<p>Chart</p>' },
      ],
      runChanges: { capturedAt: 1, projects: [] },
    }
    const [visible] = projectProductConversationMessagesForUi([source], true)
    const [hidden] = projectProductConversationMessagesForUi([source], false)
    assert.deepEqual(hidden!.blocks, [source.blocks[0]!])
    assert.equal(conversationMessageRunChanges(hidden!), source.runChanges!)
    assert.equal(projectProductConversationMessagesForUi([source], false)[0], hidden!)
    assert.equal(projectProductConversationMessagesForUi([source], true)[0], visible!)
    assert.deepEqual(visible!.blocks, source.blocks)
  })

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
void test('unchanged worker threads reuse projections while changed threads invalidate them', async () => {
  const { projectConversationWorkerThreadForUi } = await import(
    '../../../../../src/renderer/src/runtime/conversation/projectProductConversationForUi'
  )
  type Thread = Parameters<typeof projectConversationWorkerThreadForUi>[0]
  let visits = 0
  const messages: Thread['messages'] = [
    { id: 'saved', role: 'assistant', timestamp: 1, blocks: [{ type: 'text', text: 'saved' }] },
  ]
  const thread = {
    threadId: 'worker',
    messages: new Proxy(messages, {
      get(target, key, receiver) {
        if (key === '0') visits += 1
        return Reflect.get(target, key, receiver)
      },
    }),
  } as Thread
  const first = projectConversationWorkerThreadForUi(thread)
  visits = 0
  for (let index = 0; index < 100; index += 1)
    assert.equal(projectConversationWorkerThreadForUi(thread), first)
  assert.equal(visits, 0, 'unchanged threads must not traverse history again')
  const changed = projectConversationWorkerThreadForUi({
    ...thread,
    status: 'completed',
    output: 'done',
  })
  assert.notEqual(changed, first)
  assert.equal(changed.status, 'completed')
  assert.equal(changed.output, 'done')
  assert.equal(changed.messages[0], first.messages[0])
  const appended = projectConversationWorkerThreadForUi({
    ...thread,
    messages: [...messages, { ...messages[0], id: 'new' }],
  })
  assert.equal(appended.messages.length, 2)
  assert.equal(first.messages.length, 1)
})
