import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { MemoryRecallItem } from '@velaros/memory'

import {
  MinimumNewSessionSuggestionMemoryCount,
  normalizeChatSuggestionDrafts,
  selectEligibleSuggestionMemories,
} from './ChatSuggestions'

function createMemory(
  claimId: string,
  confidence = 0.8,
  summary = `summary:${claimId}`
): MemoryRecallItem {
  return {
    id: claimId,
    claimId,
    conceptId: `concept:${claimId}`,
    conceptType: 'task',
    predicate: 'task_state',
    title: `title:${claimId}`,
    summary,
    value: summary,
    scopeType: 'global',
    scopeId: 'global',
    confidence,
    salience: 0.8,
    activation: 0.8,
    updatedAt: 1,
    snapshotVersion: 1,
    retrievalReason: 'mainline',
    evidenceIds: [],
    path: [],
  }
}

void describe('chat suggestions', () => {
  void it('only counts distinct stable memories toward the new-session threshold', () => {
    const eligible = selectEligibleSuggestionMemories([
      ...Array.from({ length: MinimumNewSessionSuggestionMemoryCount }, (_, index) =>
        createMemory(`claim-${index}`)
      ),
      createMemory('claim-0'),
      createMemory('low-confidence', 0.2),
      { ...createMemory('empty', 0.9, ''), title: '' },
    ])

    assert.equal(eligible.length, MinimumNewSessionSuggestionMemoryCount)
  })

  void it('sorts by confidence, removes duplicates, and caps next-turn suggestions', () => {
    const suggestions = normalizeChatSuggestionDrafts('next-turn', {
      suggestions: [
        { title: 'B', prompt: 'Run tests', reason: 'Useful', confidence: 0.7 },
        { title: 'A', prompt: 'Review diff', reason: 'Likely', confidence: 0.95 },
        { title: 'duplicate', prompt: 'review diff', reason: 'Same', confidence: 0.8 },
        { title: 'C', prompt: 'Commit changes', reason: 'Next', confidence: 0.6 },
        { title: 'D', prompt: 'Open PR', reason: 'Later', confidence: 0.5 },
      ],
    })

    assert.deepEqual(
      suggestions.map((item) => item.prompt),
      ['Review diff', 'Run tests', 'Commit changes']
    )
  })
})
