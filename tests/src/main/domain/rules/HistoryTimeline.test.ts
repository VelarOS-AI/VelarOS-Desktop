import assert from 'node:assert/strict'
import { test } from 'node:test'

import { normalizeMessages } from '@main/domain/rules/HistoryTimeline'

void test('normalized message envelopes survive a JSON storage round trip', () => {
  for (const timestamp of [0, -1, 1.5, 1_700_000_000_000, Number.NaN, Infinity, -Infinity]) {
    const normalized = normalizeMessages([
      {
        id: 'message',
        role: 'assistant',
        timestamp,
        blocks: [],
        productMetadata: { preserved: true },
      },
    ])
    const restored = normalizeMessages(JSON.parse(JSON.stringify(normalized)))
    assert.deepEqual(
      restored,
      normalized,
      `timestamp ${timestamp} cannot change the saved message set`
    )
  }
})
