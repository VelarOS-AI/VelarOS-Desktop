
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createSession } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { hasVisibleAssistantProviderArtifacts } from '@velaros-ai/ui/conversation'
import {
  applyWorkspacePayloadSnapshotToSession,
  buildSessionWorkspacePayloadSnapshot,
  sessionNeedsWorkspacePayloadHydration,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionWorkspacePayloads'

void describe('assistant provider artifacts', () => {
  void test('mirrors generated images into the payload sidecar and hydrates externalized records', () => {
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
