import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { MediaGenerationBlock } from '@velaros/ipc/protocol'

import { hasVisibleAssistantProviderArtifacts } from '@velaros-ai/ui/conversation'

import { createSession } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { serializeSessionForDiskSnapshot } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { restoreChatSessionSnapshot } from '../../fixtures/chatSessionSnapshot'
import { withSettledActivities } from '../../../../../src/renderer/src/hooks/chat/state/stream/chatStreamConversationMessages'
import { applyNoticeToSession } from '../../../../../src/renderer/src/hooks/chat/state/stream/chatStreamConversationState'
import { projectProductConversationMessageForUi } from '../../../../../src/renderer/src/runtime/conversation/projectProductConversationForUi'

void describe('assistant provider artifacts', () => {
  void test('generated images remain in the timeline without a second payload copy', () => {
    const base = createSession({ id: 'provider-artifacts' })
    const session = {
      ...base,
      messages: [
        {
          id: 'assistant-1',
          role: 'assistant' as const,
          timestamp: 1,
          blocks: [
            {
              type: 'assistant-generated-file' as const,
              id: 'generated-1',
              mediaType: 'image/png',
              data: 'AQIDBA==',
              size: 4,
              filename: 'generated.png',
            },
          ],
        },
      ],
    }
    const snapshot = serializeSessionForDiskSnapshot(session)
    assert.deepEqual(snapshot.payloads, {})
    assert.deepEqual(snapshot.timeline.messages[0]!.blocks, session.messages[0]!.blocks)
    assert.equal(Object.hasOwn(snapshot.session, 'messages'), false)
    assert.equal(JSON.stringify(snapshot).split('AQIDBA==').length - 1, 1)
  })

  void test('renders only hydrated images and safe HTTP sources', () => {
    assert.equal(
      hasVisibleAssistantProviderArtifacts([
        {
          type: 'assistant-generated-file',
          id: 'image-visible',
          mediaType: 'image/png',
          data: 'AQID',
          size: 3,
        },
      ]),
      true
    )
    assert.equal(
      hasVisibleAssistantProviderArtifacts([
        {
          type: 'assistant-source',
          id: 'source-visible',
          sourceType: 'url',
          url: 'https://example.com/report',
        },
      ]),
      true
    )
    assert.equal(
      hasVisibleAssistantProviderArtifacts([
        {
          type: 'assistant-generated-file',
          id: 'image-not-hydrated',
          mediaType: 'image/png',
          size: 3,
        },
        {
          type: 'assistant-source',
          id: 'source-unsafe',
          sourceType: 'url',
          url: 'javascript:alert(1)',
        },
      ]),
      false
    )
  })
})

void test('工具读图保留在原回合，重复通知和重启恢复后都只显示一次', () => {
  const block = {
    type: 'media-generation',
    origin: 'tool',
    kind: 'image',
    status: 'ready',
    id: '00000000-0000-4000-8000-000000000001',
    src: 'velaros-media://generated/0123456789abcdef0123456789abcdef/00000000-0000-4000-8000-000000000001.png',
  } as const
  const notice = {
    type: 'notice',
    kind: 'conversation-media',
    payload: { runId: 'view', block },
  } as const
  const live = applyNoticeToSession(createSession({ id: 'viewed-images' }), notice)
  const snapshot = serializeSessionForDiskSnapshot(applyNoticeToSession(live, notice))
  assert.deepEqual(snapshot.payloads, {})
  const restored = restoreChatSessionSnapshot(snapshot)
  assert.equal(restored.messages.length, 1)
  assert.equal(restored.messages[0]!.id, live.messages[0]!.id)
  assert.deepEqual(projectProductConversationMessageForUi(restored.messages[0]!).blocks, [block])
})

void test('媒体完成替换原占位，快照只保存本地媒体引用', () => {
  const session = createSession({ id: 'media-generation' })
  const apply = (previous: typeof session, block: MediaGenerationBlock): typeof session =>
    applyNoticeToSession(previous, {
      type: 'notice',
      kind: 'conversation-media',
      payload: { runId: 'run-media', block },
    })
  const pending = {
    type: 'media-generation',
    id: 'media',
    kind: 'video',
    status: 'generating',
  } as const
  const running = apply(session, pending)
  const message = running.messages[0]!
  assert.equal(message.blocks[0], pending)
  assert.deepEqual(withSettledActivities(message).blocks, [{ ...pending, status: 'cancelled' }])
  const completed = {
    ...pending,
    status: 'ready',
    src: 'velaros-media://generated/0123456789abcdef0123456789abcdef/00000000-0000-0000-0000-000000000000.mp4',
  } as const
  const finished = apply(running, completed)
  const result = finished.messages[0]!
  assert.equal(result.id, message.id)
  assert.deepEqual(projectProductConversationMessageForUi(result).blocks, [completed])
  const snapshot = serializeSessionForDiskSnapshot(finished)
  assert.deepEqual(snapshot.timeline.messages[0]!.blocks, [completed])
  assert.deepEqual(snapshot.payloads, {})
})

void test('图片乱序完成时逐张排到未完成占位左侧，快照保留完成顺序', () => {
  let session = createSession({ id: 'image-completion-order' })
  const prompts = [1, 2, 3].map(
    (number): MediaGenerationBlock => ({
      type: 'media-generation',
      id: `00000000-0000-0000-0000-00000000000${number}`,
      kind: 'image',
      status: 'generating',
    })
  )
  const apply = (block: MediaGenerationBlock): void => {
    session = applyNoticeToSession(session, {
      type: 'notice',
      kind: 'conversation-media',
      payload: { runId: 'images', block },
    })
  }
  for (const pending of prompts) apply(pending)
  const [first, second, third] = prompts
  const ready = (block: MediaGenerationBlock): MediaGenerationBlock => ({
    ...block,
    status: 'ready',
    src: `velaros-media://generated/0123456789abcdef0123456789abcdef/${block.id}.png`,
  })
  apply(ready(third!))
  assert.deepEqual(session.messages[0]!.blocks, [ready(third!), first, second])
  apply(ready(second!))
  apply(ready(first!))
  apply(ready(third!))
  const snapshot = serializeSessionForDiskSnapshot(session)
  assert.deepEqual(snapshot.timeline.messages[0]!.blocks, [
    ready(third!),
    ready(second!),
    ready(first!),
  ])
})
