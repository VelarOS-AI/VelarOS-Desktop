
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { hasVisibleAssistantProviderArtifacts } from '@velaros-ai/ui/conversation'

import { createSession } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  applyWorkspacePayloadSnapshotToSession,
  buildSessionWorkspacePayloadSnapshot,
  sessionNeedsWorkspacePayloadHydration,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionWorkspacePayloads'

void describe('assistant provider artifacts', () => {
  void test('generated images stay in the session: the payload snapshot does not copy them and nothing waits for hydration', () => {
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
    // 主进程的 payload 存储不收生成文件：快照里不带它，也就不会把整份数据经 IPC 再送一遍
    const snapshot = buildSessionWorkspacePayloadSnapshot(session)
    assert.deepEqual(Object.keys(snapshot).toSorted(), [
      'assistantMessages',
      'sessionId',
      'toolResults',
      'userMessages',
    ])
    assert.equal(sessionNeedsWorkspacePayloadHydration(session), false)
    assert.equal(applyWorkspacePayloadSnapshotToSession(session, snapshot), session)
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
