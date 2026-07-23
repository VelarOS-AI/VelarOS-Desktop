import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '../../../../../packages/core/src/constants/workspaceSpaces'
import type { MemoryRecallItem } from '../../../../../packages/memory/src/memory-tree/Types'
import {
  resolveChatSuggestionMemoryScope,
  selectEligibleSuggestionMemories,
} from '../../../../../apps/desktop/src/main/chat/ChatSuggestions'

function memory(scopeId: string, claimId: string): MemoryRecallItem {
  return {
    id: claimId,
    claimId,
    conceptId: `concept:${claimId}`,
    conceptType: 'project',
    predicate: 'fact_about',
    title: claimId,
    summary: `${claimId} summary`,
    value: claimId,
    scopeType: scopeId === 'global' ? 'global' : 'workspace',
    scopeId,
    confidence: 0.9,
    salience: 0.8,
    activation: 0.8,
    updatedAt: 1,
    snapshotVersion: 1,
    retrievalReason: 'scope',
    evidenceIds: [],
    path: [],
  }
}

void describe('chat suggestion memory scope', () => {
  void test('does not fall back from a browser start page to the system memory pool', () => {
    assert.equal(resolveChatSuggestionMemoryScope({ space: WorkspaceSpaceKind.Browser }), null)
    assert.equal(
      resolveChatSuggestionMemoryScope({
        space: WorkspaceSpaceKind.Browser,
        browserSiteUrl: 'not a url',
      }),
      null
    )
  })

  void test('uses the exact browser origin or project root when the entity is known', () => {
    assert.equal(
      resolveChatSuggestionMemoryScope({
        space: WorkspaceSpaceKind.Browser,
        browserSiteUrl: 'https://example.com/tasks/1',
      }),
      'site:https://example.com'
    )
    assert.equal(
      resolveChatSuggestionMemoryScope({
        space: WorkspaceSpaceKind.Project,
        workspaceRoot: '/repo/velaros',
      }),
      'project:/repo/velaros'
    )
  })

  void test('keeps only claims owned by the exact suggestion scope', () => {
    const expectedScope = 'project:/repo/velaros'
    const eligible = selectEligibleSuggestionMemories(
      [
        memory('global', 'global-claim'),
        memory('project:/repo/other', 'other-claim'),
        memory(expectedScope, 'matching-claim'),
      ],
      expectedScope
    )

    assert.deepEqual(
      eligible.map((item) => item.claimId),
      ['matching-claim']
    )
  })
})
