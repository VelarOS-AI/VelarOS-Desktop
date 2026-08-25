
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createSession } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { hasVisibleAssistantProviderArtifacts } from '@velaros-ai/ui/conversation'
import {
  applyWorkspacePayloadSnapshotToSession,
  buildSessionWorkspacePayloadSnapshot,
  sessionNeedsWorkspacePayloadHydration,
} from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionWorkspacePayloads'
import { applyNoticeToSession } from '../../../../../../src/renderer/src/hooks/chat/state/stream/chatStreamToolState'

void describe('assistant provider artifacts', () => {
  void test('mirrors generated images into the payload sidecar and hydrates externalized records', () => {
    const session = applyNoticeToSession(createSession({ id: 'provider-artifacts' }), {
      type: 'notice',
      kind: 'assistant-generated-file',
      payload: {
        id: 'generated-1',
        mediaType: 'image/png',
        data: 'AQIDBA==',
        size: 4,
        filename: 'generated.png',
      },
    })
    const snapshot = buildSessionWorkspacePayloadSnapshot(session)
    const externalized = {
      ...session,
      messages: session.messages.map((message) => ({
        ...message,
        blocks: message.blocks.map((block) =>
          block.type === 'assistant-generated-file'
            ? { ...block, data: undefined, storedExternally: true }
            : block
        ),
      })),
    }
    const storedBlock = externalized.messages[0]?.blocks[0]

    assert.equal(storedBlock?.type, 'assistant-generated-file')
    if (storedBlock?.type !== 'assistant-generated-file') return
    assert.equal(storedBlock.data, undefined)
    assert.equal(storedBlock.storedExternally, true)
    assert.equal(snapshot.generatedFiles?.['generated-1']?.data, 'AQIDBA==')
    assert.equal(sessionNeedsWorkspacePayloadHydration(externalized), true)

    const hydrated = applyWorkspacePayloadSnapshotToSession(externalized, snapshot)
    const hydratedBlock = hydrated.messages[0]?.blocks[0]
    assert.equal(hydratedBlock?.type, 'assistant-generated-file')
    if (hydratedBlock?.type !== 'assistant-generated-file') return
    assert.equal(hydratedBlock.data, 'AQIDBA==')
    assert.equal(hydratedBlock.storedExternally, undefined)
  })

  void test('deduplicates replayed generated files and URL sources', () => {
    const base = createSession({ id: 'provider-artifact-dedupe' })
    const withImage = applyNoticeToSession(base, {
      type: 'notice',
      kind: 'assistant-generated-file',
      payload: { id: 'image-1', mediaType: 'image/webp', data: 'AQID', size: 3 },
    })
    const replayedImage = applyNoticeToSession(withImage, {
      type: 'notice',
      kind: 'assistant-generated-file',
      payload: { id: 'image-1', mediaType: 'image/webp', data: 'AQID', size: 3 },
    })
    const withSource = applyNoticeToSession(replayedImage, {
      type: 'notice',
      kind: 'assistant-source',
      payload: {
        id: 'source-1',
        sourceType: 'url',
        url: 'https://example.com/report',
        title: 'Report',
      },
    })
    const replayedSource = applyNoticeToSession(withSource, {
      type: 'notice',
      kind: 'assistant-source',
      payload: {
        id: 'source-2',
        sourceType: 'url',
        url: 'https://example.com/report',
        title: 'Duplicate report',
      },
    })

    assert.equal(replayedImage, withImage)
    assert.equal(replayedSource, withSource)
    assert.equal(
      withSource.messages
        .flatMap((message) => message.blocks)
        .filter(
          (block) => block.type === 'assistant-generated-file' || block.type === 'assistant-source'
        ).length,
      2
    )
  })

  void test('keeps non-blocking custom cards in the conversation transcript', () => {
    const session = applyNoticeToSession(createSession({ id: 'inline-action-card' }), {
      type: 'notice',
      kind: 'user-action-card',
      payload: {
        id: 'action-card-1',
        title: '确认',
        description: '继续吗？',
        tone: 'warning',
        icon: 'warning',
        blocking: false,
        actions: [{ kind: 'acknowledge', label: '批准' }],
        createdAt: 1,
      },
    })

    assert.equal(session.runtime.conversationCards.length, 0)
    assert.equal(
      session.messages.some((message) =>
        message.blocks.some(
          (block) => block.type === 'user-action-card' && block.card.id === 'action-card-1'
        )
      ),
      true
    )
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
          storedInWorkspace: true,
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
