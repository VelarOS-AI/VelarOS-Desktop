import { expect, test } from 'bun:test'

import {
  getSavedMemoryFromMessageBlocks,
  resolveChatMessageMemoryActionSnapshot,
} from '../../src/renderer/src/hooks/chat/messages/chatMessageMemoryAction.pure.ts'

const savedMemoryBlock = {
  type: 'memory-save-card',
  jobId: 'job-1',
  trigger: 'manual',
  savedAt: 100,
  memory: {
    id: 'memory-1',
    kind: 'fact',
    title: 'Saved Q&A',
    summary: 'Summary',
    source: 'chat',
    tags: [],
    updatedAt: 101,
  },
}

test('existing memory card locks the chat message memory action as saved', () => {
  const existingSavedMemory = getSavedMemoryFromMessageBlocks([
    { type: 'text', text: 'Answer' },
    savedMemoryBlock,
  ])

  expect(existingSavedMemory).toEqual({
    id: 'memory-1',
    title: 'Saved Q&A',
  })

  expect(
    resolveChatMessageMemoryActionSnapshot({
      existingSavedMemory,
      localSavedMemory: null,
      localStatus: 'idle',
    })
  ).toEqual({
    canActivate: false,
    isPending: false,
    savedMemory: {
      id: 'memory-1',
      title: 'Saved Q&A',
    },
    status: 'saved',
  })
})
