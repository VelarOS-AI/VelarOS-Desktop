import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { shouldExpandWorkerThreadInline } from '@/components/chat/conversation/worker-threads/workerThreadPresentation.pure'

void describe('worker thread detail placement', () => {
  void test('expands below the card only when the conversation is already a side pane', () => {
    assert.equal(shouldExpandWorkerThreadInline('side'), true)
    assert.equal(shouldExpandWorkerThreadInline('default'), false)
    assert.equal(shouldExpandWorkerThreadInline(), false)
  })
})
