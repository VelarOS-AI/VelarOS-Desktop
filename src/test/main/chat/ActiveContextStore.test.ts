import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ActiveContextStore } from '../../../main/storage/chat/ActiveContextStore'

const globalWithLog = globalThis as unknown as {
  Log?: {
    tag: () => {
      error: () => void
      warn: () => void
      info: () => void
    }
  }
}

globalWithLog.Log ??= {
  tag: () => ({
    error: () => undefined,
    warn: () => undefined,
    info: () => undefined,
  }),
}
process.env.NODE_ENV = 'development'

test('ActiveContextStore suggests completing finished plans without mutating artifacts', async () => {
  const store = new ActiveContextStore()
  const sessionId = `active-context-governance-${Date.now()}-complete`
  const now = Date.now() + 1_000

  try {
    await store.upsert(sessionId, {
      id: 'active-plan',
      kind: 'plan',
      status: 'active',
      title: 'Complete Context OS plan',
      content: [
        '1. [completed] Build retrieval index',
        '2. [completed] Add debug diagnostics',
      ].join('\n'),
    })

    const report = await store.assessGovernance(sessionId, { now })
    const artifacts = await store.listActive(sessionId, { status: 'active' })

    assert.equal(report.suggestions[0]?.action, 'suggest-complete')
    assert.equal(report.suggestions[0]?.artifactId, 'active-plan')
    assert.equal(artifacts[0]?.status, 'active')
  } finally {
    await store.deleteSession(sessionId)
  }
})

test('ActiveContextStore suggests archiving old duplicates and completed artifacts', async () => {
  const store = new ActiveContextStore()
  const sessionId = `active-context-governance-${Date.now()}-archive`

  try {
    await store.upsert(sessionId, {
      id: 'decision-old',
      kind: 'decision',
      status: 'active',
      title: 'Use Context OS',
      content: 'Old duplicate decision.',
    })
    await store.upsert(sessionId, {
      id: 'decision-new',
      kind: 'decision',
      status: 'active',
      title: 'Use Context OS',
      content: 'Newer duplicate decision.',
    })
    await store.upsert(sessionId, {
      id: 'completed-plan',
      kind: 'plan',
      status: 'completed',
      title: 'Finished work',
      content: 'Finished.',
    })

    const report = await store.assessGovernance(sessionId, {
      now: Date.now() + 10_000,
      completedArchiveAfterMs: 1,
    })

    assert.equal(
      report.suggestions.some(
        (suggestion) =>
          suggestion.artifactId === 'decision-old' &&
          suggestion.action === 'suggest-archive'
      ),
      true
    )
    assert.equal(
      report.suggestions.some(
        (suggestion) =>
          suggestion.artifactId === 'completed-plan' &&
          suggestion.action === 'suggest-archive'
      ),
      true
    )
  } finally {
    await store.deleteSession(sessionId)
  }
})

test('ActiveContextStore applies and suppresses governance decisions', async () => {
  const store = new ActiveContextStore()
  const sessionId = `active-context-governance-${Date.now()}-decisions`

  try {
    await store.upsert(sessionId, {
      id: 'finished-plan',
      kind: 'plan',
      status: 'active',
      title: 'Finished plan',
      content: '1. [completed] Ship Context OS governance',
    })
    await store.upsert(sessionId, {
      id: 'old-decision',
      kind: 'decision',
      status: 'active',
      title: 'Duplicate decision',
      content: 'Old.',
    })
    await store.upsert(sessionId, {
      id: 'new-decision',
      kind: 'decision',
      status: 'active',
      title: 'Duplicate decision',
      content: 'New.',
    })

    const initialReport = await store.assessGovernance(sessionId, { now: Date.now() + 1_000 })
    const completeSuggestion = initialReport.suggestions.find(
      (suggestion) => suggestion.artifactId === 'finished-plan'
    )
    const archiveSuggestion = initialReport.suggestions.find(
      (suggestion) => suggestion.artifactId === 'old-decision'
    )

    assert.ok(completeSuggestion)
    assert.ok(archiveSuggestion)

    const completedResult = await store.applyGovernanceDecision(sessionId, {
      suggestionId: completeSuggestion.id,
      artifactId: completeSuggestion.artifactId,
      action: completeSuggestion.action,
      decision: 'accept',
    })
    assert.equal(completedResult.artifact?.status, 'completed')

    const rejectedResult = await store.applyGovernanceDecision(sessionId, {
      suggestionId: archiveSuggestion.id,
      artifactId: archiveSuggestion.artifactId,
      action: archiveSuggestion.action,
      decision: 'reject',
    })
    assert.equal(
      rejectedResult.report.suggestions.some(
        (suggestion) => suggestion.id === archiveSuggestion.id
      ),
      false
    )

    const allArtifacts = await store.listActive(sessionId, { status: 'all' })
    assert.equal(
      allArtifacts.find((artifact) => artifact.id === 'finished-plan')?.status,
      'completed'
    )
    assert.equal(
      allArtifacts.find((artifact) => artifact.id === 'old-decision')?.status,
      'active'
    )
  } finally {
    await store.deleteSession(sessionId)
  }
})
