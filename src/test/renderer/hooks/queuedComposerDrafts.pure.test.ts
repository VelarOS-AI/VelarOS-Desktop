/**
 * @test-meta
 * title: Queued composer draft scope state
 * summary: Renderer hook helpers keep queued draft transient status isolated per workspace context.
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  getQueuedComposerDraftScopeValue,
  setQueuedComposerDraftScopeValue,
} from '../../../renderer/src/hooks/chat/composer/useQueuedComposerDrafts'

test('queued draft transient status is isolated by workspace scope', () => {
  let statuses: Record<string, string> = {}

  statuses = setQueuedComposerDraftScopeValue(statuses, 'session-1:workspace:alpha', 'draft-alpha')
  statuses = setQueuedComposerDraftScopeValue(statuses, 'session-1:workspace:beta', 'draft-beta')

  assert.equal(
    getQueuedComposerDraftScopeValue(statuses, 'session-1:workspace:alpha'),
    'draft-alpha'
  )
  assert.equal(
    getQueuedComposerDraftScopeValue(statuses, 'session-1:workspace:beta'),
    'draft-beta'
  )
  assert.equal(getQueuedComposerDraftScopeValue(statuses, 'session-1:workspace:gamma'), null)

  statuses = setQueuedComposerDraftScopeValue(statuses, 'session-1:workspace:alpha', null)

  assert.equal(getQueuedComposerDraftScopeValue(statuses, 'session-1:workspace:alpha'), null)
  assert.equal(
    getQueuedComposerDraftScopeValue(statuses, 'session-1:workspace:beta'),
    'draft-beta'
  )
})
