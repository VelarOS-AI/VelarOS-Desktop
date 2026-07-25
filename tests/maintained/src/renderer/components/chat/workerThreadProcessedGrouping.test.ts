import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { isWorkerThreadGroupProcessed } from '../../../../../../apps/desktop/src/renderer/src/components/chat/conversation/worker-threads/workerThreadPresentation.pure'

void describe('worker thread processed grouping', () => {
  void test('keeps the whole group visible until every sub-agent reaches a terminal state', () => {
    assert.equal(
      isWorkerThreadGroupProcessed([
        { status: 'completed' },
        { status: 'running' },
        { status: 'failed' },
      ]),
      false
    )
  })

  void test('collapses the group once all sub-agents are completed, failed, or aborted', () => {
    assert.equal(
      isWorkerThreadGroupProcessed([
        { status: 'completed' },
        { status: 'failed' },
        { status: 'aborted' },
      ]),
      true
    )
    assert.equal(isWorkerThreadGroupProcessed([]), false)
  })
})
