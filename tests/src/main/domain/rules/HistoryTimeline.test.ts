import assert from 'node:assert/strict'
import { test } from 'node:test'

import { branchTimelineKey, ChatSessionStorageVersion } from '@velaros/ipc'

import { parseSessionSaveInput } from '@main/domain/rules/HistoryTimeline'

void test('the save boundary preserves opaque messages and rejects timestamps JSON cannot retain', () => {
  for (const timestamp of [0, -1, 1.5, 1_700_000_000_000, Number.NaN, Infinity, -Infinity]) {
    const input = {
      version: ChatSessionStorageVersion,
      session: { activeBranchId: 'main' },
      timeline: {
        key: branchTimelineKey('main'),
        messages: [
          {
            id: 'message',
            role: 'assistant',
            timestamp,
            blocks: [{ type: 'future-block', value: 'opaque' }],
            productMetadata: { preserved: true },
          },
        ],
        messagePaging: null,
      },
      workerThreads: [],
      payloads: {},
    }
    if (!Number.isFinite(timestamp)) {
      assert.throws(() => parseSessionSaveInput('session', input), { code: 'VALIDATION' })
      continue
    }
    const parsed = parseSessionSaveInput('session', input)
    assert.deepEqual(parsed.timeline.messages, input.timeline.messages)
    assert.deepEqual(parseSessionSaveInput('session', JSON.parse(JSON.stringify(input))), parsed)
  }
})
