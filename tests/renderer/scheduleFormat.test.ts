import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ScheduledTaskProposal } from '@velaros/core/types'

import { proposalToScheduleDraft } from '../../src/renderer/src/features/tasks/models/scheduleFormat'

const baseProposal: ScheduledTaskProposal = {
  id: 'proposal-1',
  name: 'Daily task',
  prompt: 'Run the task',
  scheduleText: null,
  rrule: null,
  timezone: null,
  space: null,
  workspaceRoot: null,
  browserUrl: null,
  provider: null,
  model: null,
  reasoningLevel: null,
  promptFeatures: null,
  goalMode: null,
  createdAt: 1_000,
}

test('proposalToScheduleDraft uses schedule text when nullable rrule is absent', () => {
  const seeded = proposalToScheduleDraft({
    ...baseProposal,
    scheduleText: '  every weekday at 9 AM  ',
    rrule: null,
  })

  assert.equal(seeded.draft.kind, 'rrule')
  assert.equal(seeded.initialNlInput, 'every weekday at 9 AM')
})

test('proposalToScheduleDraft falls back to default draft when nullable schedule fields are absent', () => {
  const seeded = proposalToScheduleDraft(baseProposal)

  assert.equal(seeded.draft.kind, 'daily')
  assert.equal(seeded.initialNlInput, '')
})
